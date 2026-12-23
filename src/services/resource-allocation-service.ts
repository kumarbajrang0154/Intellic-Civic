import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { addAuditLog } from '@/lib/audit-store';
import { assignFieldWorkerToComplaint } from '@/lib/complaints-store';
import { isValidGisCoordinate } from '@/lib/gis-heatmap';
import prisma from '@/lib/prisma';
import { getMlServiceUrl } from '@/services/ai-intelligence-service';
import { calculateHaversineDistanceMeters } from '@/services/duplicate-service';
import { extractWardLabel } from '@/services/transparency-service';

export const ALLOCATION_ALLOWED_ROLES = [
  'SUPER_ADMIN',
  'ADMIN',
  'DEPARTMENT_HEAD',
  'DEPARTMENT_OFFICER',
] as const;

export const TS_ALLOCATION_MODEL_VERSION = 'ts-balanced-greedy-v1.0';
const ROAD_CIRCUITY_FACTOR = 1.32;
const AVG_URBAN_SPEED_KMPH = 22.0;
const GROUPING_RADIUS_METERS = 650.0;

const OPEN_LOAD_STATUSES = [
  'SUBMITTED',
  'AI_PROCESSING',
  'PENDING_DEPT_REVIEW',
  'ASSIGNED',
  'IN_PROGRESS',
] as const;

const UNASSIGNED_QUEUE_STATUSES = [
  'SUBMITTED',
  'AI_PROCESSING',
  'PENDING_DEPT_REVIEW',
  'ASSIGNED',
] as const;

const PRIORITY_WEIGHTS: Record<string, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

const BASE_SERVICE_HOURS: Record<string, number> = {
  CRITICAL: 3.0,
  HIGH: 2.4,
  MEDIUM: 1.8,
  LOW: 1.2,
};

export const generateAllocationPlanSchema = z.object({
  departmentId: z.string().trim().min(1).max(128).optional(),
  maxTasksPerWorker: z.coerce.number().int().min(1).max(25).default(6),
  maxTasks: z.coerce.number().int().min(1).max(100).default(40),
});

export const applyAllocationPlanSchema = z.object({
  planId: z.string().trim().min(1).max(128),
  discard: z.boolean().optional(),
  selectedComplaintIds: z.array(z.string().trim().min(1).max(128)).max(100).optional(),
});

export interface AllocationActorContext {
  id: string;
  name: string;
  role: string;
  departmentId?: string | null;
  municipalityId?: string | null;
}

export interface AllocationWorkerInput {
  id: string;
  name: string;
  role: string;
  departmentId: string | null;
  isAvailable: boolean;
  currentOpenLoad: number;
  lastLatitude: number | null;
  lastLongitude: number | null;
  skills: string[];
}

export interface AllocationTaskInput {
  id: string;
  ticketId: string;
  title: string;
  priority: string;
  departmentId: string | null;
  categoryName: string | null;
  ward: string | null;
  latitude: number | null;
  longitude: number | null;
}

const planMetricsSchema = z.object({
  assignedCount: z.number().int().nonnegative(),
  unassignedCount: z.number().int().nonnegative(),
  spread: z.number().int().nonnegative(),
  peakLoad: z.number().int().nonnegative(),
  totalDistanceKm: z.number().nonnegative(),
  estCompletionHours: z.number().nonnegative(),
  totalWorkHours: z.number().nonnegative(),
  criticalAssignedPct: z.number(),
  nearbyGroupingPct: z.number(),
  maxTasksPerWorker: z.number().int().positive(),
});

const recommendationSchema = z.object({
  complaintId: z.string(),
  ticketId: z.string(),
  title: z.string(),
  priority: z.string(),
  priorityWeight: z.number().int(),
  categoryName: z.string().nullable().optional(),
  departmentId: z.string().nullable().optional(),
  ward: z.string().nullable().optional(),
  workerId: z.string(),
  workerName: z.string(),
  workerRole: z.string(),
  currentLoad: z.number().int().nonnegative(),
  projectedLoad: z.number().int().nonnegative(),
  distanceKm: z.number().nullable(),
  estimatedHours: z.number(),
  clusterGroupId: z.string().nullable(),
  reasons: z.array(z.string()),
  applied: z.boolean().default(false),
  appliedAt: z.string().nullable().optional(),
});

const pythonOptimizeResponseSchema = z.object({
  ok: z.boolean(),
  modelVersion: z.string(),
  solverBackend: z.string(),
  solverStatus: z.string(),
  feasible: z.boolean(),
  workerCount: z.number().int().nonnegative(),
  taskCount: z.number().int().nonnegative(),
  assignedCount: z.number().int().nonnegative(),
  unassignedCount: z.number().int().nonnegative(),
  maxTasksPerWorker: z.number().int().positive(),
  baselineMetrics: planMetricsSchema,
  optimizedMetrics: planMetricsSchema,
  recommendations: z.array(recommendationSchema),
  workerSummary: z.array(
    z.object({
      workerId: z.string(),
      workerName: z.string(),
      role: z.string(),
      departmentId: z.string().nullable().optional(),
      isAvailable: z.boolean(),
      existingLoad: z.number().int().nonnegative(),
      addedTasks: z.number().int().nonnegative(),
      projectedLoad: z.number().int().nonnegative(),
      capacity: z.number().int().positive(),
      utilizationPct: z.number(),
    }),
  ),
  unassignedTasks: z.array(
    z.object({
      complaintId: z.string(),
      ticketId: z.string(),
      priority: z.string(),
      categoryName: z.string().nullable().optional(),
      reason: z.string(),
    }),
  ),
  constraintsSummary: z.object({
    departmentStrict: z.boolean(),
    availabilityStrict: z.boolean(),
    capacityPerWorker: z.number().int().positive(),
    nearbyGroupingRadiusM: z.number(),
    liveTrafficData: z.boolean(),
  }),
  inferenceMs: z.number().int().nonnegative(),
});

export type AllocationOptimizeResult = z.infer<typeof pythonOptimizeResponseSchema>;
export type AllocationRecommendation = z.infer<typeof recommendationSchema>;

function estRoadKm(
  lat1: number | null,
  lng1: number | null,
  lat2: number | null,
  lng2: number | null,
): number | null {
  if (!isValidGisCoordinate(lat1, lng1) || !isValidGisCoordinate(lat2, lng2)) return null;
  const straightM = calculateHaversineDistanceMeters(lat1!, lng1!, lat2!, lng2!);
  return Math.round((straightM / 1000) * ROAD_CIRCUITY_FACTOR * 100) / 100;
}

function workerEligible(w: AllocationWorkerInput, t: AllocationTaskInput): boolean {
  if (!w.isAvailable) return false;
  if (t.departmentId && w.departmentId && t.departmentId !== w.departmentId) return false;
  if (t.departmentId && !w.departmentId) return false;
  return true;
}

function computeNearbyGroupMap(tasks: AllocationTaskInput[]): Map<number, string> {
  const n = tasks.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (let i = 0; i < n; i++) {
    const a = tasks[i];
    if (!isValidGisCoordinate(a.latitude, a.longitude)) continue;
    for (let j = i + 1; j < n; j++) {
      const b = tasks[j];
      if (!isValidGisCoordinate(b.latitude, b.longitude)) continue;
      if (a.departmentId && b.departmentId && a.departmentId !== b.departmentId) continue;
      if (calculateHaversineDistanceMeters(a.latitude!, a.longitude!, b.latitude!, b.longitude!) <= GROUPING_RADIUS_METERS) {
        const ra = find(i);
        const rb = find(j);
        if (ra !== rb) parent[rb] = ra;
      }
    }
  }
  const comps = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    comps.set(r, [...(comps.get(r) ?? []), i]);
  }
  const groupMap = new Map<number, string>();
  let gIdx = 1;
  for (const members of comps.values()) {
    if (members.length >= 2) {
      const gid = `GRP-${String(gIdx++).padStart(2, '0')}`;
      members.forEach((m) => groupMap.set(m, gid));
    }
  }
  return groupMap;
}

function evaluateMetricsTs(
  workers: AllocationWorkerInput[],
  tasks: AllocationTaskInput[],
  assignments: Map<number, number>,
  maxTasksPerWorker: number,
  groupMap: Map<number, string>,
) {
  const loads = workers.map((w) => Math.max(0, w.currentOpenLoad));
  const hours = workers.map((w) => Math.max(0, w.currentOpenLoad) * 1.6);
  let totalDistKm = 0;
  let totalWorkHours = 0;
  let critTotal = 0;
  let critAssigned = 0;

  tasks.forEach((t) => {
    if ((t.priority || 'MEDIUM').toUpperCase() === 'CRITICAL') critTotal += 1;
  });

  assignments.forEach((wIdx, tIdx) => {
    const w = workers[wIdx];
    const t = tasks[tIdx];
    loads[wIdx] += 1;
    const dKm = estRoadKm(w.lastLatitude, w.lastLongitude, t.latitude, t.longitude);
    const effKm = dKm ?? 2.0;
    const prio = (t.priority || 'MEDIUM').toUpperCase();
    const h = (BASE_SERVICE_HOURS[prio] ?? 1.8) + effKm / AVG_URBAN_SPEED_KMPH;
    totalDistKm += effKm;
    totalWorkHours += h;
    hours[wIdx] += h;
    if (prio === 'CRITICAL') critAssigned += 1;
  });

  const spread = loads.length > 0 ? Math.max(...loads) - Math.min(...loads) : 0;
  const groupMembers = new Map<string, number[]>();
  groupMap.forEach((gid, idx) => {
    groupMembers.set(gid, [...(groupMembers.get(gid) ?? []), idx]);
  });
  let totalPairs = 0;
  let groupedPairs = 0;
  groupMembers.forEach((members) => {
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const a = assignments.get(members[i]);
        const b = assignments.get(members[j]);
        if (a !== undefined && b !== undefined) {
          totalPairs += 1;
          if (a === b) groupedPairs += 1;
        }
      }
    }
  });

  return {
    assignedCount: assignments.size,
    unassignedCount: tasks.length - assignments.size,
    spread,
    peakLoad: loads.length > 0 ? Math.max(...loads) : 0,
    totalDistanceKm: Math.round(totalDistKm * 100) / 100,
    estCompletionHours: hours.length > 0 ? Math.round(Math.max(...hours) * 100) / 100 : 0,
    totalWorkHours: Math.round(totalWorkHours * 100) / 100,
    criticalAssignedPct: critTotal > 0 ? Math.round((critAssigned / critTotal) * 1000) / 10 : 100,
    nearbyGroupingPct: totalPairs > 0 ? Math.round((groupedPairs / totalPairs) * 1000) / 10 : 100,
    maxTasksPerWorker,
  };
}

/**
 * Pure TypeScript fallback balancing priority, capacity, workload, proximity, and nearby grouping.
 */
export function runTsAllocationFallback(
  workers: AllocationWorkerInput[],
  tasks: AllocationTaskInput[],
  maxTasksPerWorker = 6,
): AllocationOptimizeResult {
  const started = Date.now();
  const cap = Math.max(1, Math.min(25, Math.trunc(maxTasksPerWorker)));
  const groupMap = computeNearbyGroupMap(tasks);

  // FIFO Baseline
  const baseLoads = workers.map((w) => Math.max(0, w.currentOpenLoad));
  const baselineAssign = new Map<number, number>();
  let cursor = 0;
  if (workers.length > 0) {
    tasks.forEach((task, tIdx) => {
      for (let offset = 0; offset < workers.length; offset++) {
        const wIdx = (cursor + offset) % workers.length;
        if (workerEligible(workers[wIdx], task) && baseLoads[wIdx] < cap) {
          baselineAssign.set(tIdx, wIdx);
          baseLoads[wIdx] += 1;
          cursor = (wIdx + 1) % workers.length;
          break;
        }
      }
    });
  }

  // Priority-first balanced greedy with group affinity
  const optLoads = workers.map((w) => Math.max(0, w.currentOpenLoad));
  const optAssign = new Map<number, number>();
  const groupWorker = new Map<string, number>();

  const taskOrder = tasks
    .map((t, idx) => ({ idx, weight: PRIORITY_WEIGHTS[(t.priority || 'MEDIUM').toUpperCase()] ?? 2 }))
    .sort((a, b) => b.weight - a.weight || a.idx - b.idx);

  for (const { idx: tIdx } of taskOrder) {
    const task = tasks[tIdx];
    const gid = groupMap.get(tIdx);
    let bestW: number | null = null;
    let bestCost = Number.POSITIVE_INFINITY;

    for (let wIdx = 0; wIdx < workers.length; wIdx++) {
      const worker = workers[wIdx];
      if (!workerEligible(worker, task) || optLoads[wIdx] >= cap) continue;
      const dKm = estRoadKm(worker.lastLatitude, worker.lastLongitude, task.latitude, task.longitude) ?? 2.5;
      const groupBonus = gid && groupWorker.get(gid) === wIdx ? -140 : 0;
      const cost = optLoads[wIdx] * 320 + Math.min(dKm, 25) * 32 + groupBonus;
      if (cost < bestCost) {
        bestCost = cost;
        bestW = wIdx;
      }
    }
    if (bestW !== null) {
      optAssign.set(tIdx, bestW);
      optLoads[bestW] += 1;
      if (gid && !groupWorker.has(gid)) groupWorker.set(gid, bestW);
    }
  }

  const recommendations: AllocationRecommendation[] = [];
  const unassignedTasks: AllocationOptimizeResult['unassignedTasks'] = [];
  const addedCounts = workers.map(() => 0);

  tasks.forEach((task, tIdx) => {
    const prio = (task.priority || 'MEDIUM').toUpperCase();
    const wIdx = optAssign.get(tIdx);
    if (wIdx !== undefined) {
      const w = workers[wIdx];
      addedCounts[wIdx] += 1;
      const dKm = estRoadKm(w.lastLatitude, w.lastLongitude, task.latitude, task.longitude);
      const effKm = dKm ?? 2.0;
      const gid = groupMap.get(tIdx) ?? null;
      const reasons = [
        `Balanced workload (${w.currentOpenLoad} -> ${w.currentOpenLoad + addedCounts[wIdx]} of ${cap} max).`,
        dKm !== null ? `Estimated ${dKm.toFixed(2)} km from worker's latest active task.` : 'No active GPS anchor for worker (neutral travel cost).',
      ];
      if (gid) reasons.push(`Part of nearby task cluster ${gid} (≤650m).`);
      recommendations.push({
        complaintId: task.id,
        ticketId: task.ticketId,
        title: task.title,
        priority: prio,
        priorityWeight: PRIORITY_WEIGHTS[prio] ?? 2,
        categoryName: task.categoryName,
        departmentId: task.departmentId,
        ward: task.ward,
        workerId: w.id,
        workerName: w.name,
        workerRole: w.role,
        currentLoad: w.currentOpenLoad,
        projectedLoad: w.currentOpenLoad + addedCounts[wIdx],
        distanceKm: dKm,
        estimatedHours: Math.round(((BASE_SERVICE_HOURS[prio] ?? 1.8) + effKm / AVG_URBAN_SPEED_KMPH) * 100) / 100,
        clusterGroupId: gid,
        reasons,
        applied: false,
        appliedAt: null,
      });
    } else {
      unassignedTasks.push({
        complaintId: task.id,
        ticketId: task.ticketId,
        priority: prio,
        categoryName: task.categoryName,
        reason: 'No available same-department worker with remaining capacity.',
      });
    }
  });

  recommendations.sort((a, b) => b.priorityWeight - a.priorityWeight || a.workerName.localeCompare(b.workerName));

  return {
    ok: true,
    modelVersion: TS_ALLOCATION_MODEL_VERSION,
    solverBackend: 'ts-balanced-greedy',
    solverStatus: unassignedTasks.length === 0 ? 'FEASIBLE' : 'PARTIAL',
    feasible: unassignedTasks.length === 0,
    workerCount: workers.length,
    taskCount: tasks.length,
    assignedCount: recommendations.length,
    unassignedCount: unassignedTasks.length,
    maxTasksPerWorker: cap,
    baselineMetrics: evaluateMetricsTs(workers, tasks, baselineAssign, cap, groupMap),
    optimizedMetrics: evaluateMetricsTs(workers, tasks, optAssign, cap, groupMap),
    recommendations,
    workerSummary: workers.map((w, i) => ({
      workerId: w.id,
      workerName: w.name,
      role: w.role,
      departmentId: w.departmentId,
      isAvailable: w.isAvailable,
      existingLoad: w.currentOpenLoad,
      addedTasks: addedCounts[i],
      projectedLoad: w.currentOpenLoad + addedCounts[i],
      capacity: cap,
      utilizationPct: Math.round(((w.currentOpenLoad + addedCounts[i]) / cap) * 1000) / 10,
    })),
    unassignedTasks,
    constraintsSummary: {
      departmentStrict: true,
      availabilityStrict: true,
      capacityPerWorker: cap,
      nearbyGroupingRadiusM: GROUPING_RADIUS_METERS,
      liveTrafficData: false,
    },
    inferenceMs: Math.max(1, Date.now() - started),
  };
}

export function resolveAllocationScope(actor: AllocationActorContext, requestedDeptId?: string) {
  if (!ALLOCATION_ALLOWED_ROLES.includes(actor.role as (typeof ALLOCATION_ALLOWED_ROLES)[number])) {
    return {
      ok: false as const,
      error: 'Forbidden: Only authorized Admin, Department Head, or Officer staff may access resource allocation.',
    };
  }
  const municipalityId = actor.role === 'SUPER_ADMIN' ? undefined : actor.municipalityId ?? undefined;
  const departmentId =
    actor.role === 'DEPARTMENT_HEAD' || actor.role === 'DEPARTMENT_OFFICER'
      ? actor.departmentId ?? undefined
      : requestedDeptId || undefined;
  const officerWorkerFilter = actor.role === 'DEPARTMENT_OFFICER' ? actor.id : undefined;
  return { ok: true as const, municipalityId, departmentId, officerWorkerFilter };
}

async function callPythonAllocationOptimize(
  workers: AllocationWorkerInput[],
  tasks: AllocationTaskInput[],
  maxTasksPerWorker: number,
): Promise<AllocationOptimizeResult | null> {
  const baseUrl = getMlServiceUrl();
  if (!baseUrl) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const secret = process.env.ML_SERVICE_SECRET?.trim();
    if (secret) headers.Authorization = `Bearer ${secret}`;

    const res = await fetch(`${baseUrl}/api/v1/allocation/optimize`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({ workers, tasks, maxTasksPerWorker }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const parsed = pythonOptimizeResponseSchema.safeParse(json);
    if (!parsed.success || !parsed.data.ok) return null;
    return parsed.data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function serializePlan(row: any) {
  return {
    id: row.id,
    planKey: row.planKey,
    municipalityId: row.municipalityId,
    departmentId: row.departmentId,
    solverBackend: row.solverBackend,
    modelVersion: row.modelVersion,
    status: row.status,
    feasible: row.feasible,
    workerCount: row.workerCount,
    taskCount: row.taskCount,
    assignedCount: row.assignedCount,
    unassignedCount: row.unassignedCount,
    maxTasksPerWorker: row.maxTasksPerWorker,
    baselineSpread: row.baselineSpread,
    optimizedSpread: row.optimizedSpread,
    baselineTotalDistKm: row.baselineTotalDistKm,
    optimizedTotalDistKm: row.optimizedTotalDistKm,
    baselineEstHours: row.baselineEstHours,
    optimizedEstHours: row.optimizedEstHours,
    recommendations: Array.isArray(row.recommendationsJson) ? row.recommendationsJson : [],
    workerSummary: Array.isArray(row.workerSummaryJson) ? row.workerSummaryJson : [],
    unassignedTasks: Array.isArray(row.unassignedTasksJson) ? row.unassignedTasksJson : [],
    constraintsSummary: row.constraintsJson ?? null,
    inferenceMs: row.inferenceMs ?? null,
    approvedByUserId: row.approvedByUserId ?? null,
    approvedAt: row.approvedAt ? new Date(row.approvedAt).toISOString() : null,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

export async function getAllocationWorkspaceState(
  actor: AllocationActorContext,
  requestedDeptId?: string,
) {
  const scope = resolveAllocationScope(actor, requestedDeptId);
  if (!scope.ok) return { ok: false as const, statusCode: 403, error: scope.error };

  const taskWhere: Prisma.ComplaintWhereInput = {
    assignedFieldWorkerId: null,
    status: { in: [...UNASSIGNED_QUEUE_STATUSES] },
    ...(scope.municipalityId ? { municipalityId: scope.municipalityId } : {}),
    ...(scope.departmentId ? { departmentId: scope.departmentId } : {}),
  };
  const workerWhere: Prisma.UserWhereInput = {
    role: 'FIELD_WORKER',
    deletedAt: null,
    ...(scope.municipalityId ? { municipalityId: scope.municipalityId } : {}),
    ...(scope.departmentId ? { departmentId: scope.departmentId } : {}),
    ...(scope.officerWorkerFilter ? { assignedOfficerId: scope.officerWorkerFilter } : {}),
  };

  const [unassignedCount, workerCount, plans, departments] = await Promise.all([
    prisma.complaint.count({ where: taskWhere }),
    prisma.user.count({ where: { ...workerWhere, isAuthorized: true, isSuspended: false } }),
    prisma.resourceAllocationPlan.findMany({
      where: {
        ...(scope.municipalityId ? { municipalityId: scope.municipalityId } : {}),
        ...(scope.departmentId ? { departmentId: scope.departmentId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 8,
    }),
    actor.role === 'ADMIN' || actor.role === 'SUPER_ADMIN'
      ? prisma.department.findMany({
          where: {
            isSuspended: false,
            ...(scope.municipalityId ? { municipalityId: scope.municipalityId } : {}),
          },
          select: { id: true, name: true },
          orderBy: { name: 'asc' },
        })
      : Promise.resolve([]),
  ]);

  return {
    ok: true as const,
    scope: {
      departmentLocked: actor.role === 'DEPARTMENT_HEAD' || actor.role === 'DEPARTMENT_OFFICER',
      officerWorkerScoped: Boolean(scope.officerWorkerFilter),
      departmentId: scope.departmentId ?? null,
    },
    poolSummary: { unassignedCount, activeWorkerCount: workerCount },
    departments,
    latestPlan: plans[0] ? serializePlan(plans[0]) : null,
    recentPlans: plans.map((p) => ({
      id: p.id,
      planKey: p.planKey,
      status: p.status,
      solverBackend: p.solverBackend,
      assignedCount: p.assignedCount,
      unassignedCount: p.unassignedCount,
      optimizedSpread: p.optimizedSpread,
      baselineSpread: p.baselineSpread,
      createdAt: p.createdAt.toISOString(),
    })),
  };
}

export async function generateResourceAllocationPlan(
  actor: AllocationActorContext,
  input: z.infer<typeof generateAllocationPlanSchema>,
) {
  const scope = resolveAllocationScope(actor, input.departmentId);
  if (!scope.ok) return { ok: false as const, statusCode: 403, error: scope.error };

  const [workersRows, tasksRows] = await Promise.all([
    prisma.user.findMany({
      where: {
        role: 'FIELD_WORKER',
        deletedAt: null,
        isAuthorized: true,
        ...(scope.municipalityId ? { municipalityId: scope.municipalityId } : {}),
        ...(scope.departmentId ? { departmentId: scope.departmentId } : {}),
        ...(scope.officerWorkerFilter ? { assignedOfficerId: scope.officerWorkerFilter } : {}),
      },
      select: {
        id: true,
        name: true,
        role: true,
        departmentId: true,
        isSuspended: true,
      },
      take: 100,
    }),
    prisma.complaint.findMany({
      where: {
        assignedFieldWorkerId: null,
        status: { in: [...UNASSIGNED_QUEUE_STATUSES] },
        ...(scope.municipalityId ? { municipalityId: scope.municipalityId } : {}),
        ...(scope.departmentId ? { departmentId: scope.departmentId } : {}),
      },
      orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
      take: input.maxTasks,
      select: {
        id: true,
        ticketId: true,
        title: true,
        titleEn: true,
        priority: true,
        departmentId: true,
        category: { select: { name: true } },
        municipality: { select: { name: true, city: true, state: true } },
        location: { select: { latitude: true, longitude: true, address: true, ward: true } },
      },
    }),
  ]);

  const workerIds = workersRows.map((w) => w.id);
  const openAssignedTasks =
    workerIds.length > 0
      ? await prisma.complaint.findMany({
          where: {
            assignedFieldWorkerId: { in: workerIds },
            status: { in: [...OPEN_LOAD_STATUSES] },
          },
          orderBy: { updatedAt: 'desc' },
          take: 1000,
          select: {
            assignedFieldWorkerId: true,
            location: { select: { latitude: true, longitude: true } },
          },
        })
      : [];

  const loadMap = new Map<string, number>();
  const lastLocMap = new Map<string, { lat: number; lng: number }>();
  for (const row of openAssignedTasks) {
    if (!row.assignedFieldWorkerId) continue;
    loadMap.set(row.assignedFieldWorkerId, (loadMap.get(row.assignedFieldWorkerId) ?? 0) + 1);
    if (
      !lastLocMap.has(row.assignedFieldWorkerId) &&
      isValidGisCoordinate(row.location?.latitude, row.location?.longitude)
    ) {
      lastLocMap.set(row.assignedFieldWorkerId, {
        lat: row.location!.latitude,
        lng: row.location!.longitude,
      });
    }
  }

  const workersPayload: AllocationWorkerInput[] = workersRows.map((w) => ({
    id: w.id,
    name: w.name,
    role: w.role || 'FIELD_WORKER',
    departmentId: w.departmentId,
    isAvailable: !w.isSuspended,
    currentOpenLoad: loadMap.get(w.id) ?? 0,
    lastLatitude: lastLocMap.get(w.id)?.lat ?? null,
    lastLongitude: lastLocMap.get(w.id)?.lng ?? null,
    skills: [],
  }));

  const tasksPayload: AllocationTaskInput[] = tasksRows.map((t) => ({
    id: t.id,
    ticketId: t.ticketId,
    title: t.titleEn || t.title,
    priority: t.priority || 'MEDIUM',
    departmentId: t.departmentId,
    categoryName: t.category?.name ?? null,
    ward: t.location?.ward?.trim() || extractWardLabel(t.location?.address, t.municipality),
    latitude: t.location?.latitude ?? null,
    longitude: t.location?.longitude ?? null,
  }));

  const pythonOut = await callPythonAllocationOptimize(
    workersPayload,
    tasksPayload,
    input.maxTasksPerWorker,
  );
  const opt = pythonOut ?? runTsAllocationFallback(workersPayload, tasksPayload, input.maxTasksPerWorker);

  const planKey = `alloc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const persisted = await prisma.resourceAllocationPlan.create({
    data: {
      planKey,
      municipalityId: scope.municipalityId ?? null,
      departmentId: scope.departmentId ?? null,
      solverBackend: opt.solverBackend.slice(0, 48),
      modelVersion: opt.modelVersion.slice(0, 64),
      status: 'PROPOSED',
      feasible: opt.feasible,
      workerCount: opt.workerCount,
      taskCount: opt.taskCount,
      assignedCount: opt.assignedCount,
      unassignedCount: opt.unassignedCount,
      maxTasksPerWorker: opt.maxTasksPerWorker,
      baselineSpread: opt.baselineMetrics.spread,
      optimizedSpread: opt.optimizedMetrics.spread,
      baselineTotalDistKm: opt.baselineMetrics.totalDistanceKm,
      optimizedTotalDistKm: opt.optimizedMetrics.totalDistanceKm,
      baselineEstHours: opt.baselineMetrics.estCompletionHours,
      optimizedEstHours: opt.optimizedMetrics.estCompletionHours,
      recommendationsJson: opt.recommendations as unknown as Prisma.InputJsonValue,
      workerSummaryJson: opt.workerSummary as unknown as Prisma.InputJsonValue,
      unassignedTasksJson: opt.unassignedTasks as unknown as Prisma.InputJsonValue,
      constraintsJson: opt.constraintsSummary as unknown as Prisma.InputJsonValue,
      inferenceMs: opt.inferenceMs,
      createdByUserId: actor.id,
    },
  });

  await addAuditLog({
    actorId: actor.id,
    actorName: actor.name,
    action: 'RESOURCE_ALLOCATION_PLAN_GENERATED',
    entityType: 'ResourceAllocationPlan',
    targetId: persisted.id,
    targetName: planKey,
    metadata: {
      solverBackend: opt.solverBackend,
      solverStatus: opt.solverStatus,
      assignedCount: opt.assignedCount,
      unassignedCount: opt.unassignedCount,
      baselineSpread: opt.baselineMetrics.spread,
      optimizedSpread: opt.optimizedMetrics.spread,
    },
  }).catch(() => {});

  return {
    ok: true as const,
    plan: serializePlan(persisted),
    baselineMetrics: opt.baselineMetrics,
    optimizedMetrics: opt.optimizedMetrics,
  };
}

export async function applyAllocationPlanDecision(
  actor: AllocationActorContext,
  input: z.infer<typeof applyAllocationPlanSchema>,
) {
  const scope = resolveAllocationScope(actor);
  if (!scope.ok) return { ok: false as const, statusCode: 403, error: scope.error };

  const plan = await prisma.resourceAllocationPlan.findUnique({ where: { id: input.planId } });
  if (!plan) return { ok: false as const, statusCode: 404, error: 'Allocation plan not found.' };

  if (scope.municipalityId && plan.municipalityId && scope.municipalityId !== plan.municipalityId) {
    return { ok: false as const, statusCode: 403, error: 'Forbidden: Cross-municipality plan access denied.' };
  }
  if (scope.departmentId && plan.departmentId && scope.departmentId !== plan.departmentId) {
    return { ok: false as const, statusCode: 403, error: 'Forbidden: Plan belongs to another department.' };
  }

  if (input.discard) {
    const updated = await prisma.resourceAllocationPlan.update({
      where: { id: plan.id },
      data: { status: 'DISCARDED', approvedByUserId: actor.id, approvedAt: new Date() },
    });
    return { ok: true as const, plan: serializePlan(updated), appliedNow: 0, failures: [] };
  }

  const recs = Array.isArray(plan.recommendationsJson)
    ? ([...(plan.recommendationsJson as unknown as AllocationRecommendation[])])
    : [];
  const selectedSet =
    Array.isArray(input.selectedComplaintIds) && input.selectedComplaintIds.length > 0
      ? new Set(input.selectedComplaintIds)
      : null;

  let appliedNow = 0;
  const failures: Array<{ complaintId: string; ticketId: string; error: string }> = [];

  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i];
    if (rec.applied) continue;
    if (selectedSet && !selectedSet.has(rec.complaintId)) continue;

    const assignRes = await assignFieldWorkerToComplaint(
      rec.complaintId,
      rec.workerId,
      rec.workerName,
      actor.id,
      actor.role,
    );
    if (assignRes.ok) {
      recs[i] = { ...rec, applied: true, appliedAt: new Date().toISOString() };
      appliedNow += 1;
    } else {
      failures.push({
        complaintId: rec.complaintId,
        ticketId: rec.ticketId,
        error: assignRes.message,
      });
    }
  }

  const totalApplied = recs.filter((r) => r.applied).length;
  const nextStatus =
    recs.length > 0 && totalApplied === recs.length
      ? 'APPLIED'
      : totalApplied > 0
      ? 'PARTIALLY_APPLIED'
      : plan.status;

  const updated = await prisma.resourceAllocationPlan.update({
    where: { id: plan.id },
    data: {
      status: nextStatus,
      recommendationsJson: recs as unknown as Prisma.InputJsonValue,
      approvedByUserId: actor.id,
      approvedAt: new Date(),
    },
  });

  await addAuditLog({
    actorId: actor.id,
    actorName: actor.name,
    action: 'RESOURCE_ALLOCATION_APPLIED',
    entityType: 'ResourceAllocationPlan',
    targetId: plan.id,
    targetName: plan.planKey,
    metadata: { appliedNow, totalApplied, failureCount: failures.length, status: nextStatus },
  }).catch(() => {});

  return {
    ok: true as const,
    plan: serializePlan(updated),
    appliedNow,
    failures,
  };
}

import { z } from 'zod';
import { PriorityLevel } from '@prisma/client';
import prisma from '@/lib/prisma';
import {
  escapeCsvCell,
  resolveReportDateRange,
} from '@/services/department-report-service';
import { DEFAULT_SLA_HOURS } from '@/services/sla-service';
import { extractWardLabel } from '@/services/transparency-service';

export const GOVERNANCE_ALLOWED_ROLES = [
  'SUPER_ADMIN',
  'ADMIN',
  'DEPARTMENT_HEAD',
] as const;

export const GOVERNANCE_MODEL_VERSION = 'm9-explainable-governance-v1.0';
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const RESOLVED_STATUSES = new Set(['RESOLVED', 'CLOSED']);
const PENDING_STATUSES = new Set([
  'SUBMITTED',
  'AI_PROCESSING',
  'PENDING_DEPT_REVIEW',
  'ASSIGNED',
]);
const IN_PROGRESS_STATUSES = new Set(['IN_PROGRESS']);

const COMPLEXITY_WEIGHTS: Record<string, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

const BASE_INDEX_WEIGHTS = {
  resolutionRate: 25,
  slaCompliance: 25,
  reopenQuality: 20,
  citizenSatisfaction: 20,
  turnaroundEfficiency: 10,
} as const;

export const POPULATION_DATA_DISCLAIMER =
  'Population-normalized rates (per 10,000 residents) are not computed because no ward or municipality population column exists in the PostgreSQL schema. Compare raw complaint volumes alongside ward size, density, workload per active worker, and severity mix.';

function isValidCalendarDate(dateStr: string): boolean {
  if (!ISO_DATE_RE.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export const governanceQuerySchema = z
  .object({
    from: z
      .string()
      .trim()
      .refine(isValidCalendarDate, 'from must be a valid YYYY-MM-DD calendar date')
      .optional(),
    to: z
      .string()
      .trim()
      .refine(isValidCalendarDate, 'to must be a valid YYYY-MM-DD calendar date')
      .optional(),
    departmentId: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/, 'Invalid department identifier')
      .optional(),
    ward: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[A-Za-z0-9\s._-]+$/, 'Invalid ward filter')
      .optional(),
    format: z.enum(['json', 'csv']).optional().default('json'),
    view: z.enum(['departments', 'wards']).optional().default('departments'),
  })
  .refine(
    (data) => {
      if (data.from && data.to) {
        return data.from <= data.to;
      }
      return true;
    },
    { message: 'from date must not be after to date', path: ['from'] },
  );

export type GovernanceQueryInput = z.infer<typeof governanceQuerySchema>;

export interface GovernanceActor {
  id: string;
  name?: string | null;
  role: string;
  departmentId?: string | null;
  municipalityId?: string | null;
}

export interface GovernanceDepartmentSource {
  id: string;
  name: string;
  isSuspended?: boolean;
  activeWorkerCount?: number;
}

export interface GovernanceComplaintSource {
  id: string;
  status: string;
  priority: string | null;
  departmentId: string | null;
  department?: { id: string; name: string; isSuspended?: boolean } | null;
  municipality?: { name?: string | null; city?: string | null; state?: string | null } | null;
  location?: { address?: string | null; ward?: string | null } | null;
  createdAt: Date | string;
  resolvedAt?: Date | string | null;
  closedAt?: Date | string | null;
  escalatedAt?: Date | string | null;
  reopenCount?: number | null;
  feedback?: { rating: number } | null;
}

export type GovernanceDataQuality = 'SUFFICIENT' | 'LIMITED' | 'LOW_DATA' | 'NO_DATA';
export type GovernanceTier =
  | 'EXEMPLARY'
  | 'STRONG'
  | 'NEEDS_ATTENTION'
  | 'CRITICAL'
  | 'INSUFFICIENT_DATA';

export interface GovernanceIndexComponent {
  key: keyof typeof BASE_INDEX_WEIGHTS;
  label: string;
  rawValue: number | null;
  rawUnit: string;
  baseWeight: number;
  effectiveWeight: number;
  contributionPoints: number;
  included: boolean;
  formula: string;
}

export interface GovernanceMetricsBlock {
  totalComplaints: number;
  resolvedCount: number;
  pendingCount: number;
  inProgressCount: number;
  otherCount: number;
  duplicateCount: number;
  eligibleForResolutionCount: number;
  resolutionRatePct: number;
  avgResolutionHours: number | null;
  medianResolutionHours: number | null;
  p90ResolutionHours: number | null;
  timedResolvedCount: number;
  slaEvaluatedCount: number;
  slaCompliantCount: number;
  slaBreachedCount: number;
  slaEscalatedCount: number;
  slaCompliancePct: number | null;
  reopenedCount: number;
  totalReopenEvents: number;
  reopenRatePct: number;
  feedbackCount: number;
  satisfactionResponseRatePct: number | null;
  citizenSatisfactionAvg: number | null;
  complexityWeightedLoad: number;
  avgComplexityWeight: number | null;
  highCriticalCount: number;
  highCriticalSharePct: number;
  activeWorkerCount: number | null;
  complaintsPerActiveWorker: number | null;
  governanceIndex: number | null;
  governanceTier: GovernanceTier;
  dataQuality: GovernanceDataQuality;
  satisfactionExcluded: boolean;
  turnaroundExcluded: boolean;
  indexComponents: GovernanceIndexComponent[];
  fairnessNotes: string[];
}

export interface DepartmentGovernanceRow extends GovernanceMetricsBlock {
  departmentId: string;
  departmentName: string;
  isSuspended: boolean;
  highRiskWardCount: number;
  activeHotspotCount: number;
}

export interface WardGovernanceRow extends GovernanceMetricsBlock {
  ward: string;
  highRiskCategoryCount: number;
  activeHotspotCount: number;
}

export interface GovernanceTrendPoint {
  bucket: string;
  created: number;
  resolved: number;
  slaBreached: number;
}

export interface GovernanceMetricDefinition {
  key: string;
  label: string;
  formula: string;
  unit: string;
  caveat: string;
}

export interface GovernanceIntelligenceReport {
  generatedAt: string;
  modelVersion: string;
  mode: 'staff' | 'public';
  range: {
    from: string;
    to: string;
  };
  filters: {
    departmentId: string | null;
    ward: string | null;
  };
  departmentLocked: boolean;
  slaHoursUsed: Record<PriorityLevel, number>;
  availableDepartments: Array<{ id: string; name: string }>;
  availableWards: string[];
  populationDisclaimer: string;
  summary: GovernanceMetricsBlock;
  byDepartment: DepartmentGovernanceRow[];
  byWard: WardGovernanceRow[];
  trend: GovernanceTrendPoint[];
  phase2Context: {
    highRiskSnapshots: number;
    activeHotspots: number;
    latestRiskRunKey: string | null;
    latestHotspotRunKey: string | null;
  };
  metricDefinitions: GovernanceMetricDefinition[];
  globalFairnessNotes: string[];
}

export const GOVERNANCE_METRIC_DEFINITIONS: GovernanceMetricDefinition[] = [
  {
    key: 'resolutionRatePct',
    label: 'Resolution Rate',
    formula: 'resolvedCount / (resolvedCount + pendingCount + inProgressCount) × 100',
    unit: '%',
    caveat: 'Excludes rejected and duplicate filings so intake noise does not unfairly penalize active resolution throughput.',
  },
  {
    key: 'avgResolutionHours',
    label: 'Avg & Median Resolution Time',
    formula: 'mean / median / P90 of (resolvedAt or closedAt − createdAt) in hours for RESOLVED/CLOSED complaints',
    unit: 'hours',
    caveat: 'Prefer Median over Mean when comparing departments, because a few legacy multi-month tickets skew averages upward.',
  },
  {
    key: 'slaCompliancePct',
    label: 'SLA Compliance Rate',
    formula: '(slaEvaluatedCount − slaBreachedCount) / slaEvaluatedCount × 100',
    unit: '%',
    caveat: 'A ticket breaches SLA if escalatedAt is set, resolution duration exceeds its active SlaRule target hours, or an open ticket has exceeded target hours as of calculation time.',
  },
  {
    key: 'reopenRatePct',
    label: 'Reopen Rate',
    formula: 'reopenedCount / totalComplaints × 100',
    unit: '%',
    caveat: 'Tracks unique complaints reopened at least once (reopenCount > 0). Using totalComplaints bounds the metric cleanly to 0–100%.',
  },
  {
    key: 'citizenSatisfactionAvg',
    label: 'Citizen Satisfaction',
    formula: 'mean(Feedback.rating) across citizen feedback submissions (1–5 scale)',
    unit: 'stars (1–5)',
    caveat: 'Reported as N/A when zero feedback submissions exist — ratings are never fabricated or imputed. Low response rates may reflect selection bias.',
  },
  {
    key: 'complexityWeightedLoad',
    label: 'Complexity-Weighted Load',
    formula: 'sum(CRITICAL=4, HIGH=3, MEDIUM=2, LOW=1) across complaints',
    unit: 'weight pts',
    caveat: 'Departments or wards handling more CRITICAL/HIGH safety hazards carry higher operational complexity per ticket.',
  },
  {
    key: 'governanceIndex',
    label: 'Explainable Governance Index',
    formula: 'Resolution (25) + SLA (25) + Reopen Quality (20) + Satisfaction (20) + Turnaround vs Target SLA (10), rescaled proportionally across available components',
    unit: '0–100 pts',
    caveat: 'Weights are dynamically re-normalized when citizen feedback or timed resolutions are absent so missing data is neither rewarded nor penalized. Read alongside fairness notes.',
  },
];

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return round2(sorted[0]);
  const rank = (p / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  const frac = rank - low;
  return round2(sorted[low] + frac * (sorted[high] - sorted[low]));
}

function normalizeSlaHours(
  rules?: ReadonlyArray<{ priority: string; resolutionHours: number; isActive?: boolean }>,
): Record<PriorityLevel, number> {
  const merged: Record<PriorityLevel, number> = { ...DEFAULT_SLA_HOURS };
  if (!rules) return merged;
  for (const r of rules) {
    if (r.isActive === false) continue;
    const p = r.priority.toUpperCase() as PriorityLevel;
    if (p in merged && Number.isFinite(r.resolutionHours) && r.resolutionHours > 0) {
      merged[p] = r.resolutionHours;
    }
  }
  return merged;
}

function isSyntheticTestDepartment(name?: string | null): boolean {
  return Boolean(name && /^Dept Z \d+/.test(name.trim()));
}

function resolveWardLabel(complaint: GovernanceComplaintSource): string {
  const explicitWard = complaint.location?.ward?.trim();
  if (explicitWard) {
    const normalized = extractWardLabel(explicitWard, complaint.municipality);
    if (normalized && normalized !== 'Unspecified') return normalized;
  }
  return extractWardLabel(complaint.location?.address, complaint.municipality);
}

interface MutableGovBucket {
  totalComplaints: number;
  resolvedCount: number;
  pendingCount: number;
  inProgressCount: number;
  otherCount: number;
  duplicateCount: number;
  resolutionHours: number[];
  slaEvaluatedCount: number;
  slaBreachedCount: number;
  slaEscalatedCount: number;
  slaTargetHoursSum: number;
  slaTargetHoursCount: number;
  reopenedCount: number;
  totalReopenEvents: number;
  ratingSum: number;
  feedbackCount: number;
  complexityWeightedLoad: number;
  highCriticalCount: number;
}

function createMutableBucket(): MutableGovBucket {
  return {
    totalComplaints: 0,
    resolvedCount: 0,
    pendingCount: 0,
    inProgressCount: 0,
    otherCount: 0,
    duplicateCount: 0,
    resolutionHours: [],
    slaEvaluatedCount: 0,
    slaBreachedCount: 0,
    slaEscalatedCount: 0,
    slaTargetHoursSum: 0,
    slaTargetHoursCount: 0,
    reopenedCount: 0,
    totalReopenEvents: 0,
    ratingSum: 0,
    feedbackCount: 0,
    complexityWeightedLoad: 0,
    highCriticalCount: 0,
  };
}

function finalizeBucket(
  b: MutableGovBucket,
  activeWorkerCount: number | null,
  options: { avgComplexityAll?: number | null } = {},
): GovernanceMetricsBlock {
  const eligibleForResolutionCount = b.resolvedCount + b.pendingCount + b.inProgressCount;
  const resolutionRatePct =
    eligibleForResolutionCount > 0
      ? round1((b.resolvedCount / eligibleForResolutionCount) * 100)
      : 0;

  const sortedHours = [...b.resolutionHours].sort((a, c) => a - c);
  const timedResolvedCount = sortedHours.length;
  const avgResolutionHours =
    timedResolvedCount > 0
      ? round2(sortedHours.reduce((sum, h) => sum + h, 0) / timedResolvedCount)
      : null;
  const medianResolutionHours = percentile(sortedHours, 50);
  const p90ResolutionHours = percentile(sortedHours, 90);

  const slaCompliantCount = Math.max(0, b.slaEvaluatedCount - b.slaBreachedCount);
  const slaCompliancePct =
    b.slaEvaluatedCount > 0
      ? round1((slaCompliantCount / b.slaEvaluatedCount) * 100)
      : null;

  const reopenRatePct =
    b.totalComplaints > 0 ? round1((b.reopenedCount / b.totalComplaints) * 100) : 0;

  const citizenSatisfactionAvg =
    b.feedbackCount > 0 ? round2(b.ratingSum / b.feedbackCount) : null;
  const satisfactionResponseRatePct =
    b.resolvedCount > 0
      ? round1(Math.min(100, (b.feedbackCount / b.resolvedCount) * 100))
      : null;

  const avgComplexityWeight =
    b.totalComplaints > 0 ? round2(b.complexityWeightedLoad / b.totalComplaints) : null;
  const highCriticalSharePct =
    b.totalComplaints > 0 ? round1((b.highCriticalCount / b.totalComplaints) * 100) : 0;

  const complaintsPerActiveWorker =
    activeWorkerCount !== null && activeWorkerCount > 0
      ? round2(b.totalComplaints / activeWorkerCount)
      : null;

  const dataQuality: GovernanceDataQuality =
    b.totalComplaints === 0
      ? 'NO_DATA'
      : b.totalComplaints < 3
        ? 'LOW_DATA'
        : b.totalComplaints < 10
          ? 'LIMITED'
          : 'SUFFICIENT';

  const avgTargetSlaHours =
    b.slaTargetHoursCount > 0
      ? b.slaTargetHoursSum / b.slaTargetHoursCount
      : DEFAULT_SLA_HOURS.MEDIUM;

  // Component raw fractions [0, 1]
  const resolutionIncluded = eligibleForResolutionCount > 0;
  const slaIncluded = b.slaEvaluatedCount > 0;
  const reopenIncluded = b.totalComplaints > 0;
  const satisfactionIncluded = b.feedbackCount > 0 && citizenSatisfactionAvg !== null;
  const turnaroundIncluded = timedResolvedCount > 0 && medianResolutionHours !== null;

  const rawDefs: Array<{
    key: keyof typeof BASE_INDEX_WEIGHTS;
    label: string;
    rawValue: number | null;
    rawUnit: string;
    baseWeight: number;
    ratio: number;
    included: boolean;
    formula: string;
  }> = [
    {
      key: 'resolutionRate',
      label: 'Resolution Rate',
      rawValue: resolutionIncluded ? resolutionRatePct : null,
      rawUnit: '%',
      baseWeight: BASE_INDEX_WEIGHTS.resolutionRate,
      ratio: resolutionIncluded ? Math.max(0, Math.min(1, resolutionRatePct / 100)) : 0,
      included: resolutionIncluded,
      formula: 'resolved / (resolved + pending + inProgress)',
    },
    {
      key: 'slaCompliance',
      label: 'SLA Compliance',
      rawValue: slaIncluded ? slaCompliancePct : null,
      rawUnit: '%',
      baseWeight: BASE_INDEX_WEIGHTS.slaCompliance,
      ratio:
        slaIncluded && slaCompliancePct !== null
          ? Math.max(0, Math.min(1, slaCompliancePct / 100))
          : 0,
      included: slaIncluded,
      formula: 'slaCompliant / slaEvaluated',
    },
    {
      key: 'reopenQuality',
      label: 'Low Reopen Quality',
      rawValue: reopenIncluded ? reopenRatePct : null,
      rawUnit: '% reopened',
      baseWeight: BASE_INDEX_WEIGHTS.reopenQuality,
      ratio: reopenIncluded ? Math.max(0, Math.min(1, 1 - reopenRatePct / 100)) : 0,
      included: reopenIncluded,
      formula: '1 − (reopenedCount / totalComplaints)',
    },
    {
      key: 'citizenSatisfaction',
      label: 'Citizen Satisfaction',
      rawValue: satisfactionIncluded ? citizenSatisfactionAvg : null,
      rawUnit: '/ 5',
      baseWeight: BASE_INDEX_WEIGHTS.citizenSatisfaction,
      ratio:
        satisfactionIncluded && citizenSatisfactionAvg !== null
          ? Math.max(0, Math.min(1, (citizenSatisfactionAvg - 1) / 4))
          : 0,
      included: satisfactionIncluded,
      formula: '(avgRating − 1) / 4 (omitted when 0 feedback)',
    },
    {
      key: 'turnaroundEfficiency',
      label: 'Turnaround vs SLA Target',
      rawValue: turnaroundIncluded ? medianResolutionHours : null,
      rawUnit: `hrs (target ${round1(avgTargetSlaHours)}h)`,
      baseWeight: BASE_INDEX_WEIGHTS.turnaroundEfficiency,
      ratio:
        turnaroundIncluded && medianResolutionHours !== null
          ? medianResolutionHours <= avgTargetSlaHours
            ? 1
            : Math.max(0, 1 - (medianResolutionHours - avgTargetSlaHours) / (2 * avgTargetSlaHours))
          : 0,
      included: turnaroundIncluded,
      formula: '1 if median <= target SLA; linear decay to 0 at 3× target',
    },
  ];

  const activeWeightSum = rawDefs.reduce((s, d) => s + (d.included ? d.baseWeight : 0), 0);
  let indexComponents: GovernanceIndexComponent[];
  let governanceIndex: number | null = null;

  if (b.totalComplaints === 0 || activeWeightSum <= 0) {
    indexComponents = rawDefs.map((d) => ({
      key: d.key,
      label: d.label,
      rawValue: d.rawValue,
      rawUnit: d.rawUnit,
      baseWeight: d.baseWeight,
      effectiveWeight: 0,
      contributionPoints: 0,
      included: d.included,
      formula: d.formula,
    }));
  } else {
    indexComponents = rawDefs.map((d) => {
      const effectiveWeight = d.included ? round2((d.baseWeight / activeWeightSum) * 100) : 0;
      const contributionPoints = d.included ? round2(effectiveWeight * d.ratio) : 0;
      return {
        key: d.key,
        label: d.label,
        rawValue: d.rawValue,
        rawUnit: d.rawUnit,
        baseWeight: d.baseWeight,
        effectiveWeight,
        contributionPoints,
        included: d.included,
        formula: d.formula,
      };
    });
    // Ensure displayed index equals exact sum of component contributionPoints (clamped 0..100).
    governanceIndex = Math.max(
      0,
      Math.min(
        100,
        round1(indexComponents.reduce((s, c) => s + c.contributionPoints, 0)),
      ),
    );
  }

  const governanceTier: GovernanceTier =
    governanceIndex === null
      ? 'INSUFFICIENT_DATA'
      : governanceIndex >= 80
        ? 'EXEMPLARY'
        : governanceIndex >= 65
          ? 'STRONG'
          : governanceIndex >= 50
            ? 'NEEDS_ATTENTION'
            : 'CRITICAL';

  const fairnessNotes: string[] = [];
  if (dataQuality === 'LOW_DATA') {
    fairnessNotes.push(
      `Small sample (${b.totalComplaints} complaint${b.totalComplaints === 1 ? '' : 's'}): percentages can swing sharply from a single ticket.`,
    );
  } else if (dataQuality === 'LIMITED') {
    fairnessNotes.push(
      `Limited sample (${b.totalComplaints} complaints): interpret index alongside absolute counts.`,
    );
  }
  if (!satisfactionIncluded && b.totalComplaints > 0) {
    fairnessNotes.push(
      'No citizen feedback ratings recorded; Satisfaction weight (20%) was proportionally redistributed.',
    );
  } else if (satisfactionResponseRatePct !== null && satisfactionResponseRatePct < 25 && b.resolvedCount >= 4) {
    fairnessNotes.push(
      `Low feedback response rate (${satisfactionResponseRatePct}% of resolved cases); satisfaction may not be representative.`,
    );
  }
  if (highCriticalSharePct >= 40 && b.totalComplaints >= 3) {
    fairnessNotes.push(
      `High severity mix (${highCriticalSharePct}% HIGH/CRITICAL): compare turnaround carefully against lower-severity queues.`,
    );
  } else if (
    options.avgComplexityAll &&
    avgComplexityWeight !== null &&
    avgComplexityWeight >= options.avgComplexityAll + 0.35 &&
    b.totalComplaints >= 3
  ) {
    fairnessNotes.push(
      `Above-average complaint complexity (${avgComplexityWeight} vs ${options.avgComplexityAll} overall).`,
    );
  }
  if (activeWorkerCount === 0 && b.totalComplaints > 0) {
    fairnessNotes.push('No active field workers linked to this department during snapshot.');
  } else if (complaintsPerActiveWorker !== null && complaintsPerActiveWorker >= 8) {
    fairnessNotes.push(
      `Heavy workload density (${complaintsPerActiveWorker} complaints per active worker).`,
    );
  }
  if (b.duplicateCount > 0) {
    fairnessNotes.push(
      `${b.duplicateCount} duplicate filing${b.duplicateCount === 1 ? '' : 's'} excluded from resolution-rate denominator.`,
    );
  }

  return {
    totalComplaints: b.totalComplaints,
    resolvedCount: b.resolvedCount,
    pendingCount: b.pendingCount,
    inProgressCount: b.inProgressCount,
    otherCount: b.otherCount,
    duplicateCount: b.duplicateCount,
    eligibleForResolutionCount,
    resolutionRatePct,
    avgResolutionHours,
    medianResolutionHours,
    p90ResolutionHours,
    timedResolvedCount,
    slaEvaluatedCount: b.slaEvaluatedCount,
    slaCompliantCount,
    slaBreachedCount: b.slaBreachedCount,
    slaEscalatedCount: b.slaEscalatedCount,
    slaCompliancePct,
    reopenedCount: b.reopenedCount,
    totalReopenEvents: b.totalReopenEvents,
    reopenRatePct,
    feedbackCount: b.feedbackCount,
    satisfactionResponseRatePct,
    citizenSatisfactionAvg,
    complexityWeightedLoad: b.complexityWeightedLoad,
    avgComplexityWeight,
    highCriticalCount: b.highCriticalCount,
    highCriticalSharePct,
    activeWorkerCount,
    complaintsPerActiveWorker,
    governanceIndex,
    governanceTier,
    dataQuality,
    satisfactionExcluded: !satisfactionIncluded,
    turnaroundExcluded: !turnaroundIncluded,
    indexComponents,
    fairnessNotes,
  };
}

function addComplaintToBucket(
  bucket: MutableGovBucket,
  complaint: GovernanceComplaintSource,
  slaHoursUsed: Record<PriorityLevel, number>,
  nowMs: number,
): { isResolved: boolean; isBreached: boolean; createdMs: number; completedMs: number | null } {
  const status = (complaint.status || '').toUpperCase();
  const isResolved = RESOLVED_STATUSES.has(status);
  const isPending = PENDING_STATUSES.has(status);
  const isInProgress = IN_PROGRESS_STATUSES.has(status);
  const isDuplicate = status === 'DUPLICATE';

  const createdMs = new Date(complaint.createdAt).getTime();
  const endRaw = complaint.resolvedAt || complaint.closedAt;
  const completedMs = endRaw ? new Date(endRaw).getTime() : NaN;
  const validCompletedMs = Number.isFinite(completedMs) && completedMs >= createdMs ? completedMs : null;

  const pKey = (complaint.priority || 'MEDIUM').toUpperCase() as PriorityLevel;
  const weight = COMPLEXITY_WEIGHTS[pKey] ?? COMPLEXITY_WEIGHTS.MEDIUM;
  const slaTargetHours = slaHoursUsed[pKey] ?? slaHoursUsed.MEDIUM;

  bucket.totalComplaints += 1;
  bucket.complexityWeightedLoad += weight;
  if (pKey === 'CRITICAL' || pKey === 'HIGH') {
    bucket.highCriticalCount += 1;
  }

  const reopenCnt = Math.max(0, Math.trunc(Number(complaint.reopenCount ?? 0)));
  if (reopenCnt > 0) {
    bucket.reopenedCount += 1;
    bucket.totalReopenEvents += reopenCnt;
  }

  if (complaint.feedback && Number.isFinite(complaint.feedback.rating)) {
    const clamped = Math.max(1, Math.min(5, complaint.feedback.rating));
    bucket.ratingSum += clamped;
    bucket.feedbackCount += 1;
  }

  if (isDuplicate) bucket.duplicateCount += 1;

  let isBreached = false;
  if (isResolved) {
    bucket.resolvedCount += 1;
    bucket.slaEvaluatedCount += 1;
    bucket.slaTargetHoursSum += slaTargetHours;
    bucket.slaTargetHoursCount += 1;

    if (validCompletedMs !== null) {
      const hrs = (validCompletedMs - createdMs) / (1000 * 60 * 60);
      bucket.resolutionHours.push(hrs);
      if (hrs > slaTargetHours) {
        isBreached = true;
      }
    }
    if (complaint.escalatedAt) {
      bucket.slaEscalatedCount += 1;
      isBreached = true;
    }
    if (isBreached) bucket.slaBreachedCount += 1;
  } else if (isPending || isInProgress) {
    if (isPending) bucket.pendingCount += 1;
    if (isInProgress) bucket.inProgressCount += 1;
    bucket.slaEvaluatedCount += 1;
    bucket.slaTargetHoursSum += slaTargetHours;
    bucket.slaTargetHoursCount += 1;

    const elapsedHrs = Number.isFinite(createdMs) ? Math.max(0, (nowMs - createdMs) / (1000 * 60 * 60)) : 0;
    if (complaint.escalatedAt) {
      bucket.slaEscalatedCount += 1;
      isBreached = true;
    } else if (elapsedHrs > slaTargetHours) {
      isBreached = true;
    }
    if (isBreached) bucket.slaBreachedCount += 1;
  } else {
    bucket.otherCount += 1;
  }

  return { isResolved, isBreached, createdMs, completedMs: validCompletedMs };
}

function getTrendBucketKey(ms: number, useMonthly: boolean): string {
  const dt = new Date(ms);
  if (useMonthly) {
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  // ISO week start (Monday UTC)
  const day = dt.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  const monday = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate() + diff));
  return monday.toISOString().slice(0, 10);
}

/**
 * Pure, deterministic governance analytics calculator shared by both staff and public endpoints.
 * Enforces exact additive conservation across departments, wards, and global totals.
 */
export function computeGovernanceIntelligence(
  departments: GovernanceDepartmentSource[],
  complaints: GovernanceComplaintSource[],
  options: {
    mode: 'staff' | 'public';
    from?: string;
    to?: string;
    departmentId?: string | null;
    ward?: string | null;
    departmentLocked?: boolean;
    slaRules?: ReadonlyArray<{ priority: string; resolutionHours: number; isActive?: boolean }>;
    highRiskByDept?: Record<string, number>;
    highRiskByWard?: Record<string, number>;
    hotspotsByDept?: Record<string, number>;
    hotspotsByWard?: Record<string, number>;
    phase2Context?: GovernanceIntelligenceReport['phase2Context'];
    clock?: () => Date;
  },
): GovernanceIntelligenceReport {
  const clock = options.clock || (() => new Date());
  const now = clock();
  const nowMs = now.getTime();
  const { fromIso, toIso, fromStart, toEnd } = resolveReportDateRange(
    options.from,
    options.to,
    clock,
  );
  const fromMs = fromStart.getTime();
  const toMs = toEnd.getTime();
  const spanDays = Math.max(1, Math.round((toMs - fromMs) / (24 * 60 * 60 * 1000)));
  const useMonthlyTrend = spanDays > 120;

  const slaHoursUsed = normalizeSlaHours(options.slaRules);
  const departmentFilter = options.departmentId?.trim() || null;
  const wardFilter = options.ward?.trim() || null;

  const deptCatalog = new Map<string, GovernanceDepartmentSource>();
  for (const d of departments) {
    if (options.mode === 'public' && isSyntheticTestDepartment(d.name)) continue;
    deptCatalog.set(d.id, d);
  }

  const availableWards = new Set<string>();
  const deptBuckets = new Map<string, { meta: GovernanceDepartmentSource; bucket: MutableGovBucket }>();

  for (const [id, meta] of deptCatalog.entries()) {
    if (departmentFilter && id !== departmentFilter) continue;
    deptBuckets.set(id, { meta, bucket: createMutableBucket() });
  }

  const wardBuckets = new Map<string, MutableGovBucket>();
  const globalBucket = createMutableBucket();
  const trendMap = new Map<string, GovernanceTrendPoint>();

  for (const c of complaints) {
    const createdMs = new Date(c.createdAt).getTime();
    if (!Number.isFinite(createdMs) || createdMs < fromMs || createdMs > toMs) {
      continue;
    }

    const rawDeptName = c.department?.name || deptCatalog.get(c.departmentId || '')?.name || null;
    if (options.mode === 'public' && isSyntheticTestDepartment(rawDeptName)) {
      continue;
    }

    const wardLabel = resolveWardLabel(c);
    availableWards.add(wardLabel);

    const effectiveDeptId =
      c.departmentId && (!options.mode || options.mode === 'staff' || deptCatalog.has(c.departmentId))
        ? c.departmentId
        : null;

    if (departmentFilter && effectiveDeptId !== departmentFilter) continue;
    if (wardFilter && wardLabel.toLowerCase() !== wardFilter.toLowerCase()) continue;

    const result = addComplaintToBucket(globalBucket, c, slaHoursUsed, nowMs);

    // Trend bucket
    const tKey = getTrendBucketKey(createdMs, useMonthlyTrend);
    if (!trendMap.has(tKey)) {
      trendMap.set(tKey, { bucket: tKey, created: 0, resolved: 0, slaBreached: 0 });
    }
    const tPoint = trendMap.get(tKey)!;
    tPoint.created += 1;
    if (result.isResolved) tPoint.resolved += 1;
    if (result.isBreached) tPoint.slaBreached += 1;

    // Department bucket
    if (effectiveDeptId) {
      if (!deptBuckets.has(effectiveDeptId)) {
        const meta: GovernanceDepartmentSource = deptCatalog.get(effectiveDeptId) || {
          id: effectiveDeptId,
          name: rawDeptName || effectiveDeptId,
          isSuspended: Boolean(c.department?.isSuspended),
        };
        if (options.mode === 'public' && isSyntheticTestDepartment(meta.name)) {
          // skip
        } else {
          deptBuckets.set(effectiveDeptId, { meta, bucket: createMutableBucket() });
        }
      }
      const deptEntry = deptBuckets.get(effectiveDeptId);
      if (deptEntry) {
        addComplaintToBucket(deptEntry.bucket, c, slaHoursUsed, nowMs);
      }
    } else if (options.mode === 'staff' && !departmentFilter) {
      const unassignedKey = 'unassigned';
      if (!deptBuckets.has(unassignedKey)) {
        deptBuckets.set(unassignedKey, {
          meta: { id: unassignedKey, name: 'Unassigned', isSuspended: false },
          bucket: createMutableBucket(),
        });
      }
      addComplaintToBucket(deptBuckets.get(unassignedKey)!.bucket, c, slaHoursUsed, nowMs);
    }

    // Ward bucket
    if (!wardBuckets.has(wardLabel)) {
      wardBuckets.set(wardLabel, createMutableBucket());
    }
    addComplaintToBucket(wardBuckets.get(wardLabel)!, c, slaHoursUsed, nowMs);
  }

  const totalActiveWorkers =
    options.mode === 'staff'
      ? Array.from(deptBuckets.values()).reduce(
          (s, d) => s + (typeof d.meta.activeWorkerCount === 'number' ? d.meta.activeWorkerCount : 0),
          0,
        )
      : null;

  const summary = finalizeBucket(globalBucket, totalActiveWorkers);

  const byDepartment: DepartmentGovernanceRow[] = Array.from(deptBuckets.values())
    .map(({ meta, bucket }) => {
      const workerCount =
        options.mode === 'staff' && typeof meta.activeWorkerCount === 'number'
          ? meta.activeWorkerCount
          : null;
      const metrics = finalizeBucket(bucket, workerCount, {
        avgComplexityAll: summary.avgComplexityWeight,
      });
      return {
        departmentId: meta.id,
        departmentName: meta.name,
        isSuspended: Boolean(meta.isSuspended),
        highRiskWardCount: options.highRiskByDept?.[meta.id] ?? 0,
        activeHotspotCount: options.hotspotsByDept?.[meta.id] ?? 0,
        ...metrics,
      };
    })
    .filter((d) => options.mode === 'staff' || d.totalComplaints > 0)
    .sort(
      (a, b) =>
        b.totalComplaints - a.totalComplaints ||
        (b.governanceIndex ?? -1) - (a.governanceIndex ?? -1) ||
        a.departmentName.localeCompare(b.departmentName),
    );

  const byWard: WardGovernanceRow[] = Array.from(wardBuckets.entries())
    .map(([ward, bucket]) => {
      const metrics = finalizeBucket(bucket, null, {
        avgComplexityAll: summary.avgComplexityWeight,
      });
      return {
        ward,
        highRiskCategoryCount: options.highRiskByWard?.[ward] ?? 0,
        activeHotspotCount: options.hotspotsByWard?.[ward] ?? 0,
        ...metrics,
      };
    })
    .sort(
      (a, b) =>
        b.totalComplaints - a.totalComplaints ||
        (b.governanceIndex ?? -1) - (a.governanceIndex ?? -1) ||
        a.ward.localeCompare(b.ward),
    );

  const trend = Array.from(trendMap.values()).sort((a, b) => a.bucket.localeCompare(b.bucket));

  const globalFairnessNotes: string[] = [POPULATION_DATA_DISCLAIMER];
  if (summary.satisfactionExcluded && summary.totalComplaints > 0) {
    globalFairnessNotes.push(
      'Zero citizen feedback ratings exist in this window. Governance Index excludes Satisfaction and redistributes its 20% weight proportionally across available components.',
    );
  }
  if (summary.totalComplaints > 0 && summary.totalComplaints < 10) {
    globalFairnessNotes.push(
      `Only ${summary.totalComplaints} complaint(s) fall in the selected date window. Rankings should be treated as directional only.`,
    );
  }

  return {
    generatedAt: now.toISOString(),
    modelVersion: GOVERNANCE_MODEL_VERSION,
    mode: options.mode,
    range: { from: fromIso, to: toIso },
    filters: { departmentId: departmentFilter, ward: wardFilter },
    departmentLocked: Boolean(options.departmentLocked),
    slaHoursUsed,
    availableDepartments: Array.from(deptCatalog.values())
      .map((d) => ({ id: d.id, name: d.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    availableWards: Array.from(availableWards).sort((a, b) => a.localeCompare(b)),
    populationDisclaimer: POPULATION_DATA_DISCLAIMER,
    summary,
    byDepartment,
    byWard,
    trend,
    phase2Context: options.phase2Context ?? {
      highRiskSnapshots: 0,
      activeHotspots: 0,
      latestRiskRunKey: null,
      latestHotspotRunKey: null,
    },
    metricDefinitions: GOVERNANCE_METRIC_DEFINITIONS,
    globalFairnessNotes,
  };
}

export function formatGovernanceCsv(
  report: GovernanceIntelligenceReport,
  view: 'departments' | 'wards' = 'departments',
): string {
  if (view === 'wards') {
    const headers = [
      'Ward',
      'Period From',
      'Period To',
      'Total Complaints',
      'Resolved',
      'Pending',
      'In Progress',
      'Other (Rejected/Duplicate)',
      'Resolution Rate (%)',
      'Avg Resolution (hrs)',
      'Median Resolution (hrs)',
      'P90 Resolution (hrs)',
      'SLA Compliance (%)',
      'SLA Breached',
      'Reopened Count',
      'Reopen Rate (%)',
      'Citizen Satisfaction (1-5)',
      'Feedback Count',
      'High/Critical Share (%)',
      'Complexity Weighted Load',
      'Governance Index (0-100)',
      'Tier',
      'Data Quality',
      'Fairness Notes',
    ];
    const rows = report.byWard.map((w) =>
      [
        w.ward,
        report.range.from,
        report.range.to,
        w.totalComplaints,
        w.resolvedCount,
        w.pendingCount,
        w.inProgressCount,
        w.otherCount,
        w.resolutionRatePct,
        w.avgResolutionHours ?? 'N/A',
        w.medianResolutionHours ?? 'N/A',
        w.p90ResolutionHours ?? 'N/A',
        w.slaCompliancePct ?? 'N/A',
        w.slaBreachedCount,
        w.reopenedCount,
        w.reopenRatePct,
        w.citizenSatisfactionAvg ?? 'N/A',
        w.feedbackCount,
        w.highCriticalSharePct,
        w.complexityWeightedLoad,
        w.governanceIndex ?? 'N/A',
        w.governanceTier,
        w.dataQuality,
        w.fairnessNotes.join(' | '),
      ]
        .map(escapeCsvCell)
        .join(','),
    );
    return [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
  }

  const headers = [
    'Department ID',
    'Department Name',
    'Period From',
    'Period To',
    'Total Complaints',
    'Resolved',
    'Pending',
    'In Progress',
    'Other (Rejected/Duplicate)',
    'Resolution Rate (%)',
    'Avg Resolution (hrs)',
    'Median Resolution (hrs)',
    'P90 Resolution (hrs)',
    'SLA Compliance (%)',
    'SLA Breached',
    'SLA Escalated',
    'Reopened Count',
    'Reopen Rate (%)',
    'Citizen Satisfaction (1-5)',
    'Feedback Count',
    'Active Workers',
    'Complaints Per Worker',
    'High/Critical Share (%)',
    'Complexity Weighted Load',
    'Governance Index (0-100)',
    'Tier',
    'Data Quality',
    'Fairness Notes',
  ];
  const rows = report.byDepartment.map((d) =>
    [
      d.departmentId,
      d.departmentName,
      report.range.from,
      report.range.to,
      d.totalComplaints,
      d.resolvedCount,
      d.pendingCount,
      d.inProgressCount,
      d.otherCount,
      d.resolutionRatePct,
      d.avgResolutionHours ?? 'N/A',
      d.medianResolutionHours ?? 'N/A',
      d.p90ResolutionHours ?? 'N/A',
      d.slaCompliancePct ?? 'N/A',
      d.slaBreachedCount,
      d.slaEscalatedCount,
      d.reopenedCount,
      d.reopenRatePct,
      d.citizenSatisfactionAvg ?? 'N/A',
      d.feedbackCount,
      d.activeWorkerCount ?? 'N/A',
      d.complaintsPerActiveWorker ?? 'N/A',
      d.highCriticalSharePct,
      d.complexityWeightedLoad,
      d.governanceIndex ?? 'N/A',
      d.governanceTier,
      d.dataQuality,
      d.fairnessNotes.join(' | '),
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  return [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
}

async function loadPhase2Overlay(
  db: typeof prisma,
  scope: { municipalityId?: string | null; departmentId?: string | null },
) {
  const highRiskByDept: Record<string, number> = {};
  const highRiskByWard: Record<string, number> = {};
  const hotspotsByDept: Record<string, number> = {};
  const hotspotsByWard: Record<string, number> = {};
  const phase2Context: GovernanceIntelligenceReport['phase2Context'] = {
    highRiskSnapshots: 0,
    activeHotspots: 0,
    latestRiskRunKey: null,
    latestHotspotRunKey: null,
  };

  try {
    const riskWhere = {
      ...(scope.municipalityId ? { municipalityId: scope.municipalityId } : {}),
      ...(scope.departmentId ? { departmentId: scope.departmentId } : {}),
    };
    const latestRisk = await db.civicRiskSnapshot.findFirst({
      where: riskWhere,
      orderBy: { computedAt: 'desc' },
      select: { runKey: true },
    });
    if (latestRisk?.runKey) {
      phase2Context.latestRiskRunKey = latestRisk.runKey;
      const riskRows = await db.civicRiskSnapshot.findMany({
        where: {
          runKey: latestRisk.runKey,
          riskLevel: { in: ['HIGH', 'CRITICAL'] },
          ...riskWhere,
        },
        select: { departmentId: true, ward: true },
      });
      phase2Context.highRiskSnapshots = riskRows.length;
      for (const row of riskRows) {
        if (row.departmentId) {
          highRiskByDept[row.departmentId] = (highRiskByDept[row.departmentId] ?? 0) + 1;
        }
        if (row.ward) {
          highRiskByWard[row.ward] = (highRiskByWard[row.ward] ?? 0) + 1;
        }
      }
    }
  } catch {
    // Non-fatal: governance report remains fully functional without risk snapshots.
  }

  try {
    const hotspotWhere = {
      ...(scope.municipalityId ? { municipalityId: scope.municipalityId } : {}),
      ...(scope.departmentId ? { departmentId: scope.departmentId } : {}),
    };
    const latestHotspot = await db.geoHotspotSnapshot.findFirst({
      where: hotspotWhere,
      orderBy: { computedAt: 'desc' },
      select: { runKey: true },
    });
    if (latestHotspot?.runKey) {
      phase2Context.latestHotspotRunKey = latestHotspot.runKey;
      const hotspotRows = await db.geoHotspotSnapshot.findMany({
        where: { runKey: latestHotspot.runKey, ...hotspotWhere },
        select: { departmentId: true, ward: true },
      });
      phase2Context.activeHotspots = hotspotRows.length;
      for (const row of hotspotRows) {
        if (row.departmentId) {
          hotspotsByDept[row.departmentId] = (hotspotsByDept[row.departmentId] ?? 0) + 1;
        }
        if (row.ward) {
          hotspotsByWard[row.ward] = (hotspotsByWard[row.ward] ?? 0) + 1;
        }
      }
    }
  } catch {
    // Non-fatal: governance report remains fully functional without geo snapshots.
  }

  return { highRiskByDept, highRiskByWard, hotspotsByDept, hotspotsByWard, phase2Context };
}

export async function getStaffGovernanceIntelligence(
  actor: GovernanceActor,
  query: {
    from?: string;
    to?: string;
    departmentId?: string;
    ward?: string;
  } = {},
  options: { prismaClient?: typeof prisma; clock?: () => Date } = {},
): Promise<
  | { ok: true; data: GovernanceIntelligenceReport }
  | { ok: false; statusCode: number; error: string }
> {
  if (!(GOVERNANCE_ALLOWED_ROLES as readonly string[]).includes(actor.role)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Access denied. Only Admins and Department Heads can view governance intelligence.',
    };
  }

  const isDeptHead = actor.role === 'DEPARTMENT_HEAD';
  if (isDeptHead && !actor.departmentId) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Your Department Head account is not associated with a department.',
    };
  }

  const effectiveDepartmentId = isDeptHead
    ? actor.departmentId!
    : query.departmentId?.trim() || null;

  const effectiveMunicipalityId =
    actor.role === 'SUPER_ADMIN' ? null : actor.municipalityId || null;

  const db = options.prismaClient || prisma;
  const clock = options.clock || (() => new Date());
  const { fromStart, toEnd } = resolveReportDateRange(query.from, query.to, clock);

  const [departments, workerGroups, complaints, slaRules, overlay] = await Promise.all([
    db.department.findMany({
      where: {
        ...(effectiveMunicipalityId ? { municipalityId: effectiveMunicipalityId } : {}),
        ...(effectiveDepartmentId ? { id: effectiveDepartmentId } : {}),
      },
      select: { id: true, name: true, isSuspended: true },
      orderBy: { name: 'asc' },
    }),
    db.fieldWorker.groupBy({
      by: ['departmentId'],
      where: {
        isActive: true,
        ...(effectiveDepartmentId ? { departmentId: effectiveDepartmentId } : {}),
      },
      _count: { id: true },
    }),
    db.complaint.findMany({
      where: {
        createdAt: { gte: fromStart, lte: toEnd },
        ...(effectiveMunicipalityId ? { municipalityId: effectiveMunicipalityId } : {}),
        ...(effectiveDepartmentId ? { departmentId: effectiveDepartmentId } : {}),
      },
      select: {
        id: true,
        status: true,
        priority: true,
        departmentId: true,
        createdAt: true,
        resolvedAt: true,
        closedAt: true,
        escalatedAt: true,
        reopenCount: true,
        department: { select: { id: true, name: true, isSuspended: true } },
        municipality: { select: { name: true, city: true, state: true } },
        location: { select: { address: true, ward: true } },
        feedback: { select: { rating: true } },
      },
    }),
    db.slaRule.findMany({
      select: { priority: true, resolutionHours: true, isActive: true },
    }),
    loadPhase2Overlay(db, {
      municipalityId: effectiveMunicipalityId,
      departmentId: effectiveDepartmentId,
    }),
  ]);

  const workerCountMap = new Map<string, number>();
  for (const wg of workerGroups) {
    workerCountMap.set(wg.departmentId, wg._count.id);
  }

  const enrichedDepartments: GovernanceDepartmentSource[] = departments.map((d) => ({
    ...d,
    activeWorkerCount: workerCountMap.get(d.id) ?? 0,
  }));

  const report = computeGovernanceIntelligence(enrichedDepartments, complaints, {
    mode: 'staff',
    from: query.from,
    to: query.to,
    departmentId: effectiveDepartmentId,
    ward: query.ward,
    departmentLocked: isDeptHead,
    slaRules,
    highRiskByDept: overlay.highRiskByDept,
    highRiskByWard: overlay.highRiskByWard,
    hotspotsByDept: overlay.hotspotsByDept,
    hotspotsByWard: overlay.hotspotsByWard,
    phase2Context: overlay.phase2Context,
    clock,
  });

  return { ok: true, data: report };
}

/**
 * Unauthenticated public governance intelligence aggregate.
 * Selects zero citizen PII, strips street-level addresses, and excludes synthetic test departments.
 */
export async function getPublicGovernanceIntelligence(
  query: {
    from?: string;
    to?: string;
    departmentId?: string;
    ward?: string;
  } = {},
  options: { prismaClient?: typeof prisma; clock?: () => Date } = {},
): Promise<GovernanceIntelligenceReport> {
  const db = options.prismaClient || prisma;
  const clock = options.clock || (() => new Date());
  const { fromStart, toEnd } = resolveReportDateRange(query.from, query.to, clock);

  const [departments, complaints, slaRules] = await Promise.all([
    db.department.findMany({
      select: { id: true, name: true, isSuspended: true },
      orderBy: { name: 'asc' },
    }),
    db.complaint.findMany({
      where: {
        createdAt: { gte: fromStart, lte: toEnd },
      },
      select: {
        id: true,
        status: true,
        priority: true,
        departmentId: true,
        createdAt: true,
        resolvedAt: true,
        closedAt: true,
        escalatedAt: true,
        reopenCount: true,
        department: { select: { id: true, name: true } },
        municipality: { select: { name: true, city: true, state: true } },
        location: { select: { address: true, ward: true } },
        feedback: { select: { rating: true } },
      },
    }),
    db.slaRule.findMany({
      select: { priority: true, resolutionHours: true, isActive: true },
    }),
  ]);

  return computeGovernanceIntelligence(departments, complaints, {
    mode: 'public',
    from: query.from,
    to: query.to,
    departmentId: query.departmentId,
    ward: query.ward,
    slaRules,
    clock,
  });
}

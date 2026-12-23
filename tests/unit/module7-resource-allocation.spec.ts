import { test, expect } from '@playwright/test';
import {
  applyAllocationPlanSchema,
  generateAllocationPlanSchema,
  resolveAllocationScope,
  runTsAllocationFallback,
  type AllocationTaskInput,
  type AllocationWorkerInput,
} from '@/services/resource-allocation-service';

const WORKERS: AllocationWorkerInput[] = [
  {
    id: 'w-1',
    name: 'Worker A',
    role: 'FIELD_WORKER',
    departmentId: 'd-drain',
    isAvailable: true,
    currentOpenLoad: 4,
    lastLatitude: 28.644,
    lastLongitude: 77.211,
    skills: [],
  },
  {
    id: 'w-2',
    name: 'Worker B',
    role: 'FIELD_WORKER',
    departmentId: 'd-drain',
    isAvailable: true,
    currentOpenLoad: 0,
    lastLatitude: 28.651,
    lastLongitude: 77.191,
    skills: [],
  },
  {
    id: 'w-off',
    name: 'Worker Off',
    role: 'FIELD_WORKER',
    departmentId: 'd-drain',
    isAvailable: false,
    currentOpenLoad: 0,
    lastLatitude: 28.644,
    lastLongitude: 77.211,
    skills: [],
  },
];

const TASKS: AllocationTaskInput[] = [
  {
    id: 't-1',
    ticketId: 'INC-1',
    title: 'Minor drain silt',
    priority: 'LOW',
    departmentId: 'd-drain',
    categoryName: 'Drainage',
    ward: 'Ward 05',
    latitude: 28.6512,
    longitude: 77.1912,
  },
  {
    id: 't-2',
    ticketId: 'INC-2',
    title: 'Critical drain collapse',
    priority: 'CRITICAL',
    departmentId: 'd-drain',
    categoryName: 'Drainage',
    ward: 'Ward 12',
    latitude: 28.6442,
    longitude: 77.2113,
  },
  {
    id: 't-3',
    ticketId: 'INC-3',
    title: 'Adjacent culvert overflow',
    priority: 'HIGH',
    departmentId: 'd-drain',
    categoryName: 'Drainage',
    ward: 'Ward 12',
    latitude: 28.6444,
    longitude: 77.2116,
  },
];

test.describe('Module 7 — Intelligent Resource Allocation', () => {
  test('schemas enforce bounds on capacity, batch size, and approval payload', () => {
    const gen = generateAllocationPlanSchema.parse({});
    expect(gen.maxTasksPerWorker).toBe(6);
    expect(gen.maxTasks).toBe(40);
    expect(() => generateAllocationPlanSchema.parse({ maxTasksPerWorker: 0 })).toThrow();
    expect(() => generateAllocationPlanSchema.parse({ maxTasksPerWorker: 99 })).toThrow();
    expect(() => generateAllocationPlanSchema.parse({ maxTasks: 500 })).toThrow();

    const app = applyAllocationPlanSchema.parse({ planId: 'plan-1', selectedComplaintIds: ['c-1'] });
    expect(app.planId).toBe('plan-1');
    expect(() => applyAllocationPlanSchema.parse({ planId: '' })).toThrow();
  });

  test('runTsAllocationFallback respects availability, capacity, critical priority defense, and nearby grouping', () => {
    const res = runTsAllocationFallback(WORKERS, TASKS, 2);
    expect(res.ok).toBe(true);
    expect(res.solverBackend).toBe('ts-balanced-greedy');
    // w-1 is at load 4 (> cap 2), w-off unavailable -> only w-2 has 2 free slots!
    expect(res.feasible).toBe(false);
    expect(res.assignedCount).toBe(2);
    expect(res.unassignedCount).toBe(1);
    expect(res.recommendations.every((r) => r.workerId === 'w-2')).toBe(true);
    expect(new Set(res.recommendations.map((r) => r.priority))).toEqual(new Set(['CRITICAL', 'HIGH']));
    expect(res.unassignedTasks[0].priority).toBe('LOW');
    expect(res.recommendations.every((r) => r.applied === false)).toBe(true);
  });

  test('resolveAllocationScope locks DEPARTMENT_HEAD and scopes DEPARTMENT_OFFICER to assigned workers', () => {
    expect(resolveAllocationScope({ id: 'c1', name: 'Cit', role: 'CITIZEN' }).ok).toBe(false);
    expect(resolveAllocationScope({ id: 'fw1', name: 'FW', role: 'FIELD_WORKER' }).ok).toBe(false);

    const dh = resolveAllocationScope(
      { id: 'dh1', name: 'DH', role: 'DEPARTMENT_HEAD', departmentId: 'd-drain', municipalityId: 'm-1' },
      'd-roads',
    );
    expect(dh.ok).toBe(true);
    if (dh.ok) {
      expect(dh.departmentId).toBe('d-drain');
      expect(dh.officerWorkerFilter).toBeUndefined();
    }

    const off = resolveAllocationScope({
      id: 'off-9',
      name: 'Officer',
      role: 'DEPARTMENT_OFFICER',
      departmentId: 'd-drain',
      municipalityId: 'm-1',
    });
    expect(off.ok).toBe(true);
    if (off.ok) {
      expect(off.departmentId).toBe('d-drain');
      expect(off.officerWorkerFilter).toBe('off-9');
    }
  });
});

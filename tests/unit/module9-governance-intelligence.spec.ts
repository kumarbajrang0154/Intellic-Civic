import { test, expect } from '@playwright/test';
import {
  computeGovernanceIntelligence,
  formatGovernanceCsv,
  getStaffGovernanceIntelligence,
  governanceQuerySchema,
  POPULATION_DATA_DISCLAIMER,
  type GovernanceComplaintSource,
  type GovernanceDepartmentSource,
} from '@/services/governance-intelligence-service';

const FIXED_NOW = new Date('2026-12-20T12:00:00.000Z');
const clock = () => FIXED_NOW;

const SAMPLE_DEPTS: GovernanceDepartmentSource[] = [
  { id: 'dept_roads', name: 'Public Works', activeWorkerCount: 2 },
  { id: 'dept_water', name: 'Water Supply', activeWorkerCount: 1 },
];

const SAMPLE_COMPLAINTS: GovernanceComplaintSource[] = [
  // Roads #1: resolved in 12h (HIGH target 72h -> SLA compliant), rating 5
  {
    id: 'c1',
    status: 'RESOLVED',
    priority: 'HIGH',
    departmentId: 'dept_roads',
    department: { id: 'dept_roads', name: 'Public Works' },
    municipality: { name: 'Coimbatore Corp', city: 'Coimbatore', state: 'Tamil Nadu' },
    location: { address: '12 Main Rd, Ward 5, Coimbatore', ward: 'Ward 5' },
    createdAt: '2026-12-10T00:00:00.000Z',
    resolvedAt: '2026-12-10T12:00:00.000Z',
    reopenCount: 0,
    feedback: { rating: 5 },
  },
  // Roads #2: resolved in 100h (CRITICAL target 24h -> SLA breached), reopened once, rating 3
  {
    id: 'c2',
    status: 'CLOSED',
    priority: 'CRITICAL',
    departmentId: 'dept_roads',
    department: { id: 'dept_roads', name: 'Public Works' },
    municipality: { name: 'Coimbatore Corp', city: 'Coimbatore', state: 'Tamil Nadu' },
    location: { address: '45B Gandhi St, Ward 5, Coimbatore', ward: 'Ward 5' },
    createdAt: '2026-12-05T00:00:00.000Z',
    closedAt: '2026-12-09T04:00:00.000Z',
    reopenCount: 1,
    feedback: { rating: 3 },
  },
  // Roads #3: duplicate (excluded from resolution rate & SLA eval)
  {
    id: 'c3',
    status: 'DUPLICATE',
    priority: 'LOW',
    departmentId: 'dept_roads',
    department: { id: 'dept_roads', name: 'Public Works' },
    municipality: { name: 'Coimbatore Corp', city: 'Coimbatore', state: 'Tamil Nadu' },
    location: { address: 'Ward 5, Coimbatore', ward: 'Ward 5' },
    createdAt: '2026-12-11T00:00:00.000Z',
  },
  // Water #1: pending open overdue (CRITICAL created 2026-12-15 -> > 24h by Dec 20)
  {
    id: 'c4',
    status: 'ASSIGNED',
    priority: 'CRITICAL',
    departmentId: 'dept_water',
    department: { id: 'dept_water', name: 'Water Supply' },
    municipality: { name: 'Coimbatore Corp', city: 'Coimbatore', state: 'Tamil Nadu' },
    location: { address: 'Door 9, 9876543210, citizen@example.com, Ward 8, Coimbatore', ward: 'Ward 8' },
    createdAt: '2026-12-15T00:00:00.000Z',
    escalatedAt: '2026-12-16T01:00:00.000Z',
  },
  // Water #2: IN_PROGRESS within SLA (LOW target 336h, created 2 days ago)
  {
    id: 'c5',
    status: 'IN_PROGRESS',
    priority: 'LOW',
    departmentId: 'dept_water',
    department: { id: 'dept_water', name: 'Water Supply' },
    municipality: { name: 'Coimbatore Corp', city: 'Coimbatore', state: 'Tamil Nadu' },
    location: { address: 'Ward 8, Coimbatore', ward: 'Ward 8' },
    createdAt: '2026-12-18T12:00:00.000Z',
  },
];

test.describe('Module 9: Explainable Governance Intelligence', () => {
  test('enforces exact additive conservation, median/P90 math, SLA breaches, and additive index', () => {
    const report = computeGovernanceIntelligence(SAMPLE_DEPTS, SAMPLE_COMPLAINTS, {
      mode: 'staff',
      from: '2026-12-01',
      to: '2026-12-20',
      clock,
    });

    // Global totals
    expect(report.summary.totalComplaints).toBe(5);
    expect(report.summary.resolvedCount).toBe(2);
    expect(report.summary.pendingCount).toBe(1);
    expect(report.summary.inProgressCount).toBe(1);
    expect(report.summary.otherCount).toBe(1);
    expect(report.summary.duplicateCount).toBe(1);
    expect(report.summary.eligibleForResolutionCount).toBe(4);
    expect(report.summary.resolutionRatePct).toBe(50);

    // Resolution times: [12, 100] -> avg 56, median 56, p90 = 12 + 0.9*(88) = 91.2
    expect(report.summary.avgResolutionHours).toBe(56);
    expect(report.summary.medianResolutionHours).toBe(56);
    expect(report.summary.p90ResolutionHours).toBe(91.2);

    // SLA: 4 evaluated (c1 ok, c2 breached, c4 breached+escalated, c5 ok) -> 50%
    expect(report.summary.slaEvaluatedCount).toBe(4);
    expect(report.summary.slaBreachedCount).toBe(2);
    expect(report.summary.slaEscalatedCount).toBe(1);
    expect(report.summary.slaCompliancePct).toBe(50);

    // Reopen: 1 of 5 = 20%
    expect(report.summary.reopenedCount).toBe(1);
    expect(report.summary.reopenRatePct).toBe(20);

    // Satisfaction: avg(5,3) = 4
    expect(report.summary.feedbackCount).toBe(2);
    expect(report.summary.citizenSatisfactionAvg).toBe(4);

    // Conservation across departments
    const deptSumTotal = report.byDepartment.reduce((s, d) => s + d.totalComplaints, 0);
    const deptSumResolved = report.byDepartment.reduce((s, d) => s + d.resolvedCount, 0);
    const deptSumBreached = report.byDepartment.reduce((s, d) => s + d.slaBreachedCount, 0);
    expect(deptSumTotal).toBe(report.summary.totalComplaints);
    expect(deptSumResolved).toBe(report.summary.resolvedCount);
    expect(deptSumBreached).toBe(report.summary.slaBreachedCount);

    // Conservation across wards
    const wardSumTotal = report.byWard.reduce((s, w) => s + w.totalComplaints, 0);
    const wardSumBreached = report.byWard.reduce((s, w) => s + w.slaBreachedCount, 0);
    expect(wardSumTotal).toBe(report.summary.totalComplaints);
    expect(wardSumBreached).toBe(report.summary.slaBreachedCount);

    // Exact additive index sum
    const compSum =
      Math.round(
        report.summary.indexComponents.reduce((s, c) => s + c.contributionPoints, 0) * 10,
      ) / 10;
    expect(report.summary.governanceIndex).toBe(compSum);
    expect(report.populationDisclaimer).toBe(POPULATION_DATA_DISCLAIMER);
    expect(report.globalFairnessNotes).toContain(POPULATION_DATA_DISCLAIMER);
  });

  test('never fabricates citizen satisfaction when feedbackCount is zero and redistributes weights', () => {
    const waterOnly = computeGovernanceIntelligence(SAMPLE_DEPTS, SAMPLE_COMPLAINTS, {
      mode: 'staff',
      from: '2026-12-01',
      to: '2026-12-20',
      departmentId: 'dept_water',
      clock,
    });

    expect(waterOnly.summary.feedbackCount).toBe(0);
    expect(waterOnly.summary.citizenSatisfactionAvg).toBeNull();
    expect(waterOnly.summary.satisfactionExcluded).toBe(true);
    expect(waterOnly.summary.turnaroundExcluded).toBe(true);

    const activeWeightSum = waterOnly.summary.indexComponents.reduce(
      (s, c) => s + c.effectiveWeight,
      0,
    );
    expect(Math.round(activeWeightSum)).toBe(100);
    expect(
      waterOnly.summary.fairnessNotes.some((n) => n.includes('No citizen feedback ratings')),
    ).toBe(true);
    expect(waterOnly.summary.dataQuality).toBe('LOW_DATA');
  });

  test('public mode strips street PII, emails, phones, and synthetic Dept Z test departments', () => {
    const noisyComplaints: GovernanceComplaintSource[] = [
      ...SAMPLE_COMPLAINTS,
      {
        id: 'c_synth',
        status: 'SUBMITTED',
        priority: 'HIGH',
        departmentId: 'dept_z',
        department: { id: 'dept_z', name: 'Dept Z 1799999999999' },
        location: { address: 'Location at (12.9352, 77.6245)' },
        createdAt: '2026-12-18T00:00:00.000Z',
      },
    ];

    const pub = computeGovernanceIntelligence(
      [...SAMPLE_DEPTS, { id: 'dept_z', name: 'Dept Z 1799999999999' }],
      noisyComplaints,
      {
        mode: 'public',
        from: '2026-12-01',
        to: '2026-12-20',
        clock,
      },
    );

    const json = JSON.stringify(pub);
    expect(json).not.toContain('Dept Z');
    expect(json).not.toContain('9876543210');
    expect(json).not.toContain('citizen@example.com');
    expect(json).not.toContain('45B Gandhi St');
    expect(json).not.toContain('Door 9');
    expect(pub.availableDepartments.map((d) => d.name)).toEqual(['Public Works', 'Water Supply']);
  });

  test('respects active SlaRule overrides when computing compliance', () => {
    const report = computeGovernanceIntelligence(SAMPLE_DEPTS, [SAMPLE_COMPLAINTS[0]], {
      mode: 'staff',
      from: '2026-12-01',
      to: '2026-12-20',
      // Tighter HIGH SLA rule of 6h turns c1 (resolved in 12h) into a breach
      slaRules: [{ priority: 'HIGH', resolutionHours: 6, isActive: true }],
      clock,
    });

    expect(report.slaHoursUsed.HIGH).toBe(6);
    expect(report.summary.slaBreachedCount).toBe(1);
    expect(report.summary.slaCompliancePct).toBe(0);
  });

  test('neutralizes CSV formula injection in department and ward exports', () => {
    const evilReport = computeGovernanceIntelligence(
      [{ id: 'd1', name: '=cmd|"/C calc"!A0' }],
      [
        {
          id: 'e1',
          status: 'RESOLVED',
          priority: 'MEDIUM',
          departmentId: 'd1',
          department: { id: 'd1', name: '=cmd|"/C calc"!A0' },
          location: { ward: '+SUM(1,2)' },
          createdAt: '2026-12-10T00:00:00.000Z',
          resolvedAt: '2026-12-11T00:00:00.000Z',
        },
      ],
      { mode: 'staff', from: '2026-12-01', to: '2026-12-20', clock },
    );

    const deptCsv = formatGovernanceCsv(evilReport, 'departments');
    expect(deptCsv).toContain("'=cmd|");
    expect(deptCsv).not.toMatch(/,"=cmd/);

    const wardCsv = formatGovernanceCsv(evilReport, 'wards');
    expect(wardCsv).toContain('Ward');
    expect(wardCsv).not.toMatch(/,"\+SUM/);
  });

  test('enforces RBAC and Zod query validation', async () => {
    expect(governanceQuerySchema.safeParse({ from: '2026-12-20', to: '2026-12-01' }).success).toBe(
      false,
    );
    expect(governanceQuerySchema.safeParse({ from: '2026-02-30' }).success).toBe(false);
    expect(
      governanceQuerySchema.safeParse({ departmentId: 'bad; DROP TABLE complaints' }).success,
    ).toBe(false);

    const citizenDenied = await getStaffGovernanceIntelligence({
      id: 'u1',
      role: 'CITIZEN',
    });
    expect(citizenDenied.ok).toBe(false);
    if (!citizenDenied.ok) expect(citizenDenied.statusCode).toBe(403);

    const officerDenied = await getStaffGovernanceIntelligence({
      id: 'u2',
      role: 'DEPARTMENT_OFFICER',
      departmentId: 'dept_roads',
    });
    expect(officerDenied.ok).toBe(false);
    if (!officerDenied.ok) expect(officerDenied.statusCode).toBe(403);

    const missingDeptDenied = await getStaffGovernanceIntelligence({
      id: 'u3',
      role: 'DEPARTMENT_HEAD',
      departmentId: null,
    });
    expect(missingDeptDenied.ok).toBe(false);
    if (!missingDeptDenied.ok) expect(missingDeptDenied.statusCode).toBe(403);
  });
});

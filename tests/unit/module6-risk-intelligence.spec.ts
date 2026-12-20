import { test, expect } from '@playwright/test';
import {
  resolveRiskScope,
  RISK_DISCLAIMER,
  riskQuerySchema,
  runTsRiskFallback,
  type RiskRecordInput,
} from '@/services/risk-intelligence-service';

function makeRecord(
  id: string,
  ward: string,
  categoryName: string,
  daysAgo: number,
  opts: Partial<RiskRecordInput> = {},
): RiskRecordInput {
  const now = new Date('2026-12-20T00:00:00.000Z');
  return {
    id,
    ward,
    categoryName,
    departmentName: 'Stormwater & Drainage',
    status: 'IN_PROGRESS',
    priority: 'HIGH',
    reopenCount: 0,
    latitude: 28.6442,
    longitude: 77.2118,
    createdAt: new Date(now.getTime() - daysAgo * 86_400_000).toISOString(),
    resolvedAt: null,
    ...opts,
  };
}

test.describe('Module 6 — Predictive Civic Risk Intelligence', () => {
  test('riskQuerySchema validates lookback, horizon, and risk tier bounds', () => {
    const parsed = riskQuerySchema.parse({});
    expect(parsed.lookbackDays).toBe(90);
    expect(parsed.horizonDays).toBe(30);
    expect(parsed.riskLevel).toBe('ALL');

    expect(() => riskQuerySchema.parse({ lookbackDays: 5 })).toThrow();
    expect(() => riskQuerySchema.parse({ lookbackDays: 999 })).toThrow();
    expect(() => riskQuerySchema.parse({ horizonDays: 3 })).toThrow();
    expect(() => riskQuerySchema.parse({ horizonDays: 200 })).toThrow();
    expect(() => riskQuerySchema.parse({ riskLevel: 'UNKNOWN' })).toThrow();
  });

  test('runTsRiskFallback handles empty data honestly with explicit causality disclaimer', () => {
    const res = runTsRiskFallback([], { lookbackDays: 90, horizonDays: 30 });
    expect(res.ok).toBe(true);
    expect(res.provider).toBe('ts-risk-fallback');
    expect(res.totalAnalyzed).toBe(0);
    expect(res.wardRisks).toEqual([]);
    expect(res.disclaimer).toBe(RISK_DISCLAIMER);
  });

  test('runTsRiskFallback computes exact additive 5-factor scores, hotspot overlap, and recurring pairs', () => {
    const now = new Date('2026-12-20T00:00:00.000Z');
    const records: RiskRecordInput[] = [
      // Ward 05 surging drainage cohort (6 recent, 2 prior, open, reopened, clustered within 100m)
      makeRecord('w5-1', 'Ward 05', 'Drainage', 2, { reopenCount: 1, latitude: 28.6442, longitude: 77.2118 }),
      makeRecord('w5-2', 'Ward 05', 'Drainage', 5, { latitude: 28.6443, longitude: 77.2119 }),
      makeRecord('w5-3', 'Ward 05', 'Drainage', 9, { latitude: 28.6441, longitude: 77.2117 }),
      makeRecord('w5-4', 'Ward 05', 'Drainage', 14, { priority: 'CRITICAL', latitude: 28.6444, longitude: 77.212 }),
      makeRecord('w5-5', 'Ward 05', 'Drainage', 19, { latitude: 28.6442, longitude: 77.2116 }),
      makeRecord('w5-6', 'Ward 05', 'Drainage', 24, { latitude: 28.6445, longitude: 77.2118 }),
      makeRecord('w5-7', 'Ward 05', 'Drainage', 40, { status: 'RESOLVED', reopenCount: 1, latitude: 28.6442, longitude: 77.2118 }),
      makeRecord('w5-8', 'Ward 05', 'Drainage', 52, { status: 'RESOLVED', latitude: 28.6443, longitude: 77.2117 }),
      // Ward 11 quiet low-risk cohort (1 resolved low ticket far away)
      makeRecord('w11-1', 'Ward 11', 'Parks', 48, {
        departmentName: 'Parks Dept',
        status: 'RESOLVED',
        priority: 'LOW',
        latitude: 28.61,
        longitude: 77.29,
      }),
    ];

    const res = runTsRiskFallback(records, {
      lookbackDays: 90,
      horizonDays: 30,
      now,
      hotspots: [
        {
          label: 'HS-01 · Ward 05 Drainage',
          centroidLatitude: 28.6442,
          centroidLongitude: 77.2118,
          radiusMeters: 450,
        },
      ],
    });

    expect(res.wardRisks.length).toBe(2);
    const top = res.wardRisks[0];
    const bottom = res.wardRisks[1];

    expect(top.ward).toBe('Ward 05');
    expect(top.riskLevel).toBe('CRITICAL');
    expect(top.inActiveHotspot).toBe(true);
    expect(top.recurringProximityPairs).toBeGreaterThan(0);
    expect(top.reopenedCount).toBe(2);
    expect(top.confidenceLabel).toBe('HIGH');
    expect(top.dominantTrend).toBe('SURGING');
    expect(top.riskScore).toBeGreaterThan(bottom.riskScore + 40);

    for (const item of res.wardRisks) {
      const sum = Math.round(item.factorBreakdown.reduce((s, f) => s + f.score, 0) * 10) / 10;
      expect(Math.abs(sum - item.riskScore)).toBeLessThanOrEqual(0.15);
      expect(item.forecastLower).toBeLessThanOrEqual(item.forecastNextHorizon);
      expect(item.forecastNextHorizon).toBeLessThanOrEqual(item.forecastUpper);
    }
  });

  test('resolveRiskScope locks DEPARTMENT_HEAD to own department and denies CITIZEN/FIELD_WORKER/OFFICER', () => {
    expect(resolveRiskScope({ id: 'c1', name: 'Cit', role: 'CITIZEN' }).ok).toBe(false);
    expect(resolveRiskScope({ id: 'fw1', name: 'FW', role: 'FIELD_WORKER' }).ok).toBe(false);
    expect(resolveRiskScope({ id: 'o1', name: 'Off', role: 'DEPARTMENT_OFFICER' }).ok).toBe(false);

    const dh = resolveRiskScope(
      { id: 'dh1', name: 'DH', role: 'DEPARTMENT_HEAD', departmentId: 'dept-drain', municipalityId: 'mun-1' },
      'dept-other',
    );
    expect(dh.ok).toBe(true);
    if (dh.ok) {
      expect(dh.departmentId).toBe('dept-drain');
      expect(dh.municipalityId).toBe('mun-1');
    }

    const sa = resolveRiskScope(
      { id: 'sa1', name: 'SA', role: 'SUPER_ADMIN', municipalityId: 'mun-1' },
      'dept-roads',
    );
    expect(sa.ok).toBe(true);
    if (sa.ok) {
      expect(sa.municipalityId).toBeUndefined();
      expect(sa.departmentId).toBe('dept-roads');
    }
  });
});

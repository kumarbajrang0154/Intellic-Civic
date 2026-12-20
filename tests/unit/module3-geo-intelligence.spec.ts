import { test, expect } from '@playwright/test';
import {
  analyzeGeoIntelligence,
  geoIntelligenceQuerySchema,
  runTsDbscanFallback,
  type GeoSpatialRecordInput,
} from '@/services/geo-intelligence-service';

function makeRecord(
  id: string,
  lat: number,
  lng: number,
  opts: Partial<GeoSpatialRecordInput> = {},
): GeoSpatialRecordInput {
  return {
    id,
    ticketId: `T-${id}`,
    latitude: lat,
    longitude: lng,
    ward: opts.ward ?? 'Ward 01 - Core',
    categoryName: opts.categoryName ?? 'Road Damage',
    departmentName: opts.departmentName ?? 'Public Works',
    priority: opts.priority ?? 'HIGH',
    status: opts.status ?? 'SUBMITTED',
    createdAt: opts.createdAt ?? '2026-12-17T10:00:00.000Z',
  };
}

test.describe('Module 3 — Geo-Spatial Civic Intelligence', () => {
  test('geoIntelligenceQuerySchema enforces defaults and parameter bounds', () => {
    const defaults = geoIntelligenceQuerySchema.parse({});
    expect(defaults.lookbackDays).toBe(30);
    expect(defaults.epsMeters).toBe(450);
    expect(defaults.minSamples).toBe(3);

    expect(() => geoIntelligenceQuerySchema.parse({ epsMeters: 10 })).toThrow();
    expect(() => geoIntelligenceQuerySchema.parse({ minSamples: 40 })).toThrow();
    expect(() => geoIntelligenceQuerySchema.parse({ lookbackDays: 999 })).toThrow();
  });

  test('TS DBSCAN Haversine detects dense clusters, convex hull polygons, outliers, and Silhouette score', () => {
    const refNow = new Date('2026-12-18T12:00:00.000Z');
    const records: GeoSpatialRecordInput[] = [
      // Cluster A (EMERGING: 4 recent + 0 prior within ~120m at Connaught Place)
      makeRecord('a1', 28.6315, 77.2167, { ward: 'Ward 01 - Core', priority: 'CRITICAL', createdAt: '2026-12-17T10:00:00.000Z' }),
      makeRecord('a2', 28.6321, 77.2171, { ward: 'Ward 01 - Core', priority: 'HIGH', createdAt: '2026-12-16T10:00:00.000Z' }),
      makeRecord('a3', 28.6318, 77.2162, { ward: 'Ward 01 - Core', priority: 'HIGH', createdAt: '2026-12-15T10:00:00.000Z' }),
      makeRecord('a4', 28.6312, 77.2174, { ward: 'Ward 01 - Core', priority: 'MEDIUM', status: 'IN_PROGRESS', createdAt: '2026-12-14T10:00:00.000Z' }),

      // Cluster B (COOLING: 0 recent + 3 prior within ~130m ~3.5km north, non-collinear triangle)
      makeRecord('b1', 28.6635, 77.2210, { ward: 'Ward 09 - North', categoryName: 'Street Lighting', priority: 'LOW', status: 'RESOLVED', createdAt: '2026-11-25T10:00:00.000Z' }),
      makeRecord('b2', 28.6641, 77.2218, { ward: 'Ward 09 - North', categoryName: 'Street Lighting', priority: 'MEDIUM', status: 'RESOLVED', createdAt: '2026-11-27T10:00:00.000Z' }),
      makeRecord('b3', 28.6632, 77.2222, { ward: 'Ward 09 - North', categoryName: 'Street Lighting', priority: 'LOW', status: 'CLOSED', createdAt: '2026-11-29T10:00:00.000Z' }),

      // Isolated outlier >5km away & invalid (0, 0) coordinate
      makeRecord('out1', 28.5620, 77.2890, { ward: 'Ward 14 - Outlier', priority: 'LOW', createdAt: '2026-12-10T10:00:00.000Z' }),
      makeRecord('bad0', 0, 0, { ward: 'Invalid', createdAt: '2026-12-10T10:00:00.000Z' }),
    ];

    const res = runTsDbscanFallback(records, {
      epsMeters: 450,
      minSamples: 3,
      lookbackDays: 30,
      referenceNow: refNow,
    });

    expect(res.algorithm).toBe('DBSCAN_HAVERSINE');
    expect(res.metrics.totalGeotagged).toBe(8);
    expect(res.metrics.skippedInvalid).toBe(1);
    expect(res.metrics.hotspotCount).toBe(2);
    expect(res.metrics.clusteredCount).toBe(7);
    expect(res.metrics.noiseCount).toBe(1);
    expect(res.metrics.silhouetteScore).not.toBeNull();
    expect(res.metrics.silhouetteScore!).toBeGreaterThan(0.8);

    // Cluster A ranked #1 due to higher severity/emergence and open tickets
    const top = res.hotspots[0];
    expect(top.ward).toBe('Ward 01 - Core');
    expect(top.trendDirection).toBe('EMERGING');
    expect(top.hullPolygon.length).toBeGreaterThanOrEqual(3);
    expect(top.reasons.length).toBeGreaterThanOrEqual(2);
    expect(top.intensityScore).toBeGreaterThan(res.hotspots[1].intensityScore);

    expect(res.hotspots[1].ward).toBe('Ward 09 - North');
    expect(res.hotspots[1].trendDirection).toBe('COOLING');

    // Outlier has null cluster assignment
    expect(res.pointAssignments.out1).toBeNull();
    expect(res.pointAssignments.a1).toBe(top.clusterId);

    // Ward breakdown & temporal buckets reconcile against total valid geotagged count
    const wardSum = res.wards.reduce((acc, w) => acc + w.complaintCount, 0);
    expect(wardSum).toBe(8);
    const bucketSum = res.temporalBuckets.reduce((acc, b) => acc + b.totalCount, 0);
    expect(bucketSum).toBe(8);
  });

  test('TS DBSCAN handles single cluster and collinear points cleanly without throwing', () => {
    const refNow = new Date('2026-12-18T12:00:00.000Z');
    const collinear: GeoSpatialRecordInput[] = [
      makeRecord('c1', 28.6300, 77.2100, { createdAt: '2026-12-01T10:00:00.000Z' }),
      makeRecord('c2', 28.6305, 77.2100, { createdAt: '2026-12-17T10:00:00.000Z' }),
      makeRecord('c3', 28.6310, 77.2100, { createdAt: '2026-12-17T11:00:00.000Z' }),
    ];

    const res = runTsDbscanFallback(collinear, {
      epsMeters: 300,
      minSamples: 3,
      lookbackDays: 30,
      referenceNow: refNow,
    });

    expect(res.metrics.hotspotCount).toBe(1);
    expect(res.metrics.silhouetteScore).toBeNull();
    expect(res.hotspots[0].hullPolygon.length).toBe(12); // fallback ring
    expect(res.hotspots[0].centroidDriftMeters).not.toBeNull();
    expect(res.hotspots[0].centroidDriftMeters!).toBeGreaterThan(50);
  });

  test('analyzeGeoIntelligence enforces RBAC roles and department head scoping without touching DB for unauthorized roles', async () => {
    const citizenDeny = await analyzeGeoIntelligence(
      { id: 'u1', role: 'CITIZEN' },
      { lookbackDays: 30, epsMeters: 450, minSamples: 3 },
    );
    expect(citizenDeny.ok).toBe(false);
    if (!citizenDeny.ok) {
      expect(citizenDeny.statusCode).toBe(403);
    }

    const officerDeny = await analyzeGeoIntelligence(
      { id: 'u2', role: 'DEPARTMENT_OFFICER', departmentId: 'dept-1' },
      { lookbackDays: 30, epsMeters: 450, minSamples: 3 },
    );
    expect(officerDeny.ok).toBe(false);
    if (!officerDeny.ok) {
      expect(officerDeny.statusCode).toBe(403);
    }

    const missingDeptHead = await analyzeGeoIntelligence(
      { id: 'u3', role: 'DEPARTMENT_HEAD', departmentId: null },
      { lookbackDays: 30, epsMeters: 450, minSamples: 3 },
    );
    expect(missingDeptHead.ok).toBe(false);
    if (!missingDeptHead.ok) {
      expect(missingDeptHead.statusCode).toBe(403);
    }
  });
});

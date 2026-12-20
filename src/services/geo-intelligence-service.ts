import { ComplaintStatus, PriorityLevel, Prisma } from '@prisma/client';
import { z } from 'zod';
import { addAuditLog } from '@/lib/audit-store';
import { isValidGisCoordinate } from '@/lib/gis-heatmap';
import prisma from '@/lib/prisma';
import { getMlServiceUrl } from '@/services/ai-intelligence-service';
import { calculateHaversineDistanceMeters } from '@/services/duplicate-service';
import { extractWardLabel } from '@/services/transparency-service';

export const GEO_ALLOWED_ROLES = ['SUPER_ADMIN', 'ADMIN', 'DEPARTMENT_HEAD'] as const;
export const TS_GEO_MODEL_VERSION = 'ts-dbscan-haversine-v1.0';

const EARTH_RADIUS_M = 6_371_000.0;
const RESOLVED_STATUS_SET = new Set(['RESOLVED', 'CLOSED', 'REJECTED', 'DUPLICATE']);
const CRITICAL_HIGH_SET = new Set(['CRITICAL', 'HIGH']);
const PRIORITY_WEIGHTS: Record<string, number> = {
  CRITICAL: 4.0,
  HIGH: 2.5,
  MEDIUM: 1.5,
  LOW: 1.0,
};

export const geoIntelligenceQuerySchema = z.object({
  lookbackDays: z.coerce.number().int().min(1).max(365).default(30),
  epsMeters: z.coerce.number().int().min(50).max(10000).default(450),
  minSamples: z.coerce.number().int().min(2).max(25).default(3),
  departmentId: z.string().trim().min(1).max(128).optional(),
  categoryId: z.string().trim().min(1).max(128).optional(),
  status: z.nativeEnum(ComplaintStatus).optional(),
  priority: z.nativeEnum(PriorityLevel).optional(),
  ward: z.string().trim().min(1).max(120).optional(),
});

export type GeoIntelligenceQuery = z.infer<typeof geoIntelligenceQuerySchema>;

export interface GeoActorContext {
  id: string;
  name?: string;
  role: string;
  departmentId?: string | null;
  municipalityId?: string | null;
}

export interface GeoSpatialRecordInput {
  id: string;
  ticketId: string;
  latitude: number;
  longitude: number;
  ward: string;
  categoryName: string;
  departmentName: string;
  priority: string;
  status: string;
  createdAt: string;
}

export interface GeoHotspot {
  clusterRank: number;
  clusterId: string;
  label: string;
  ward: string;
  centroid: { latitude: number; longitude: number };
  radiusMeters: number;
  areaSqKm: number;
  complaintCount: number;
  densityPerSqKm: number;
  criticalHighCount: number;
  unresolvedCount: number;
  dominantCategory: string;
  dominantDepartment: string;
  intensityScore: number;
  recentCount: number;
  priorCount: number;
  growthPct: number;
  trendDirection: 'EMERGING' | 'PERSISTENT' | 'COOLING';
  centroidDriftMeters: number | null;
  driftDirection: string | null;
  hullPolygon: [number, number][];
  reasons: string[];
  complaintIds: string[];
  ticketIds: string[];
}

export interface GeoWardAnalysis {
  ward: string;
  complaintCount: number;
  unresolvedCount: number;
  criticalHighCount: number;
  clusteredCount: number;
  clusteredPct: number;
  hotspotCount: number;
  hotspotIds: string[];
  recentCount: number;
  priorCount: number;
  growthPct: number;
  spatialSpreadMeters: number;
  dominantCategory: string;
  dominantDepartment: string;
  centroid: { latitude: number; longitude: number };
}

export interface GeoTemporalBucket {
  label: string;
  startIso: string;
  endIso: string;
  totalCount: number;
  hotspotCount: number;
  unresolvedCount: number;
  criticalHighCount: number;
  activeClusters: number;
}

export interface GeoMetricsSummary {
  totalGeotagged: number;
  skippedInvalid: number;
  hotspotCount: number;
  clusteredCount: number;
  noiseCount: number;
  noiseRatioPct: number;
  silhouetteScore: number | null;
  daviesBouldinScore: number | null;
  averageDensityPerSqKm: number;
  emergingHotspots: number;
  persistentHotspots: number;
  coolingHotspots: number;
  qualityNote: string;
}

export interface GeoMapComplaintItem {
  id: string;
  ticketId: string;
  title: string;
  description?: string;
  language?: string | null;
  titleEn?: string | null;
  descriptionEn?: string | null;
  status: string;
  priority: string | null;
  createdAt: string;
  ward: string;
  clusterId: string | null;
  category: { id: string; name: string } | null;
  department: { id: string; name: string } | null;
  location: {
    latitude: number;
    longitude: number;
    address: string | null;
    ward?: string | null;
  };
}

export interface GeoSnapshotSummaryItem {
  id: string;
  runKey: string;
  label: string;
  ward: string | null;
  clusterRank: number;
  epsMeters: number;
  minSamples: number;
  lookbackDays: number;
  complaintCount: number;
  intensityScore: number;
  trendDirection: string;
  growthPct: number;
  silhouetteScore: number | null;
  computedAt: string;
}

const mlGeoHotspotSchema = z.object({
  clusterRank: z.number().int().nonnegative(),
  clusterId: z.string(),
  label: z.string(),
  ward: z.string(),
  centroid: z.object({ latitude: z.number(), longitude: z.number() }),
  radiusMeters: z.number(),
  areaSqKm: z.number(),
  complaintCount: z.number().int().nonnegative(),
  densityPerSqKm: z.number(),
  criticalHighCount: z.number().int().nonnegative(),
  unresolvedCount: z.number().int().nonnegative(),
  dominantCategory: z.string(),
  dominantDepartment: z.string(),
  intensityScore: z.number(),
  recentCount: z.number().int().nonnegative(),
  priorCount: z.number().int().nonnegative(),
  growthPct: z.number(),
  trendDirection: z.enum(['EMERGING', 'PERSISTENT', 'COOLING']),
  centroidDriftMeters: z.number().nullable(),
  driftDirection: z.string().nullable(),
  hullPolygon: z.array(z.tuple([z.number(), z.number()])),
  reasons: z.array(z.string()),
  complaintIds: z.array(z.string()),
  ticketIds: z.array(z.string()),
});

const mlGeoResponseSchema = z.object({
  algorithm: z.string(),
  modelVersion: z.string(),
  inferenceMs: z.number().nonnegative(),
  parameters: z.object({
    epsMeters: z.number().int(),
    minSamples: z.number().int(),
    lookbackDays: z.number().int(),
    cutoffIso: z.string(),
  }),
  metrics: z.object({
    totalGeotagged: z.number().int().nonnegative(),
    skippedInvalid: z.number().int().nonnegative(),
    hotspotCount: z.number().int().nonnegative(),
    clusteredCount: z.number().int().nonnegative(),
    noiseCount: z.number().int().nonnegative(),
    noiseRatioPct: z.number(),
    silhouetteScore: z.number().nullable(),
    daviesBouldinScore: z.number().nullable(),
    averageDensityPerSqKm: z.number(),
    emergingHotspots: z.number().int().nonnegative().optional().default(0),
    persistentHotspots: z.number().int().nonnegative().optional().default(0),
    coolingHotspots: z.number().int().nonnegative().optional().default(0),
    qualityNote: z.string(),
  }),
  hotspots: z.array(mlGeoHotspotSchema),
  wards: z.array(
    z.object({
      ward: z.string(),
      complaintCount: z.number().int().nonnegative(),
      unresolvedCount: z.number().int().nonnegative(),
      criticalHighCount: z.number().int().nonnegative(),
      clusteredCount: z.number().int().nonnegative(),
      clusteredPct: z.number(),
      hotspotCount: z.number().int().nonnegative(),
      hotspotIds: z.array(z.string()),
      recentCount: z.number().int().nonnegative(),
      priorCount: z.number().int().nonnegative(),
      growthPct: z.number(),
      spatialSpreadMeters: z.number(),
      dominantCategory: z.string(),
      dominantDepartment: z.string(),
      centroid: z.object({ latitude: z.number(), longitude: z.number() }),
    }),
  ),
  temporalBuckets: z.array(
    z.object({
      label: z.string(),
      startIso: z.string(),
      endIso: z.string(),
      totalCount: z.number().int().nonnegative(),
      hotspotCount: z.number().int().nonnegative(),
      unresolvedCount: z.number().int().nonnegative(),
      criticalHighCount: z.number().int().nonnegative(),
      activeClusters: z.number().int().nonnegative(),
    }),
  ),
  pointAssignments: z.record(z.string(), z.string().nullable()),
});

type ParsedMlGeoResponse = z.infer<typeof mlGeoResponseSchema>;

function mostFrequent(values: string[], fallback: string): string {
  const counts = new Map<string, number>();
  for (const val of values) {
    const key = val || fallback;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  let best = fallback;
  let bestCount = -1;
  counts.forEach((count, key) => {
    if (count > bestCount) {
      best = key;
      bestCount = count;
    }
  });
  return best;
}

function compassDirection(dLat: number, dLng: number): string {
  if (Math.abs(dLat) < 1e-6 && Math.abs(dLng) < 1e-6) return 'stationary';
  const angle = ((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360;
  const dirs = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return dirs[Math.floor((angle + 22.5) / 45) % 8];
}

function buildConvexRingPolygon(
  points: Array<{ latitude: number; longitude: number }>,
  centroidLat: number,
  centroidLng: number,
  radiusMeters: number,
): { hullPolygon: [number, number][]; areaSqKm: number } {
  const cosLat = Math.max(0.05, Math.cos((centroidLat * Math.PI) / 180));
  const toMeters = (lat: number, lng: number): [number, number] => [
    (((lng - centroidLng) * Math.PI) / 180) * EARTH_RADIUS_M * cosLat,
    (((lat - centroidLat) * Math.PI) / 180) * EARTH_RADIUS_M,
  ];
  const toLatLng = (x: number, y: number): [number, number] => [
    Number((centroidLat + ((y / EARTH_RADIUS_M) * 180) / Math.PI).toFixed(6)),
    Number((centroidLng + ((x / (EARTH_RADIUS_M * cosLat)) * 180) / Math.PI).toFixed(6)),
  ];

  // Deduplicate within ~1m
  const uniqueMap = new Map<string, [number, number]>();
  for (const pt of points) {
    const [x, y] = toMeters(pt.latitude, pt.longitude);
    const key = `${Math.round(x)}:${Math.round(y)}`;
    if (!uniqueMap.has(key)) {
      uniqueMap.set(key, [x, y]);
    }
  }
  const uniquePts = Array.from(uniqueMap.values());

  if (uniquePts.length >= 3) {
    const sorted = [...uniquePts].sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));
    const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
      (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

    const lower: [number, number][] = [];
    for (const p of sorted) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
        lower.pop();
      }
      lower.push(p);
    }
    const upper: [number, number][] = [];
    for (let i = sorted.length - 1; i >= 0; i--) {
      const p = sorted[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
        upper.pop();
      }
      upper.push(p);
    }
    lower.pop();
    upper.pop();
    const hull = [...lower, ...upper];

    if (hull.length >= 3) {
      const buffered = hull.map(([vx, vy]) => {
        const norm = Math.hypot(vx, vy);
        const scale = norm > 1e-6 ? (norm + 35) / norm : 1;
        return [vx * scale, vy * scale] as [number, number];
      });
      let shoelace = 0;
      for (let i = 0; i < buffered.length; i++) {
        const [x1, y1] = buffered[i];
        const [x2, y2] = buffered[(i + 1) % buffered.length];
        shoelace += x1 * y2 - x2 * y1;
      }
      const areaSqKm = Math.max(0.002, Number((Math.abs(shoelace) / 2_000_000).toFixed(4)));
      return {
        hullPolygon: buffered.map(([x, y]) => toLatLng(x, y)),
        areaSqKm,
      };
    }
  }

  // Fallback 12-vertex ring for <3 unique or collinear coordinates
  const ringR = Math.max(45, radiusMeters + 25);
  const hullPolygon: [number, number][] = [];
  for (let i = 0; i < 12; i++) {
    const theta = (2 * Math.PI * i) / 12;
    hullPolygon.push(toLatLng(ringR * Math.cos(theta), ringR * Math.sin(theta)));
  }
  const areaSqKm = Math.max(0.002, Number(((Math.PI * ringR * ringR) / 1_000_000).toFixed(4)));
  return { hullPolygon, areaSqKm };
}

function formatUtcShortDate(dt: Date): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[dt.getUTCMonth()]} ${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/**
 * Pure TypeScript Haversine DBSCAN fallback matching Python GeoSpatialEngine semantics.
 */
export function runTsDbscanFallback(
  records: GeoSpatialRecordInput[],
  options: {
    epsMeters?: number;
    minSamples?: number;
    lookbackDays?: number;
    referenceNow?: Date;
  } = {},
): ParsedMlGeoResponse {
  const started = Date.now();
  const now = options.referenceNow ?? new Date();
  const lookbackDays = Math.max(1, Math.min(365, Math.round(options.lookbackDays ?? 30)));
  const epsMeters = Math.max(50, Math.min(10000, Math.round(options.epsMeters ?? 450)));
  const minSamples = Math.max(2, Math.min(25, Math.round(options.minSamples ?? 3)));
  const cutoffMs = now.getTime() - (lookbackDays / 2) * 86_400_000;

  let skippedInvalid = 0;
  const validItems: Array<GeoSpatialRecordInput & { createdMs: number; isRecent: boolean }> = [];
  for (const row of records) {
    if (!isValidGisCoordinate(row.latitude, row.longitude)) {
      skippedInvalid += 1;
      continue;
    }
    const parsedMs = Date.parse(row.createdAt);
    const createdMs = Number.isFinite(parsedMs) ? parsedMs : now.getTime();
    validItems.push({
      ...row,
      ward: (row.ward || 'Unspecified').trim() || 'Unspecified',
      categoryName: (row.categoryName || 'General').trim() || 'General',
      departmentName: (row.departmentName || 'Unassigned').trim() || 'Unassigned',
      priority: (row.priority || 'MEDIUM').toUpperCase(),
      status: (row.status || 'SUBMITTED').toUpperCase(),
      createdMs,
      isRecent: createdMs >= cutoffMs,
    });
  }

  const n = validItems.length;
  if (n === 0) {
    return {
      algorithm: 'DBSCAN_HAVERSINE',
      modelVersion: TS_GEO_MODEL_VERSION,
      inferenceMs: Math.max(1, Date.now() - started),
      parameters: {
        epsMeters,
        minSamples,
        lookbackDays,
        cutoffIso: new Date(cutoffMs).toISOString(),
      },
      metrics: {
        totalGeotagged: 0,
        skippedInvalid,
        hotspotCount: 0,
        clusteredCount: 0,
        noiseCount: 0,
        noiseRatioPct: 0,
        silhouetteScore: null,
        daviesBouldinScore: null,
        averageDensityPerSqKm: 0,
        emergingHotspots: 0,
        persistentHotspots: 0,
        coolingHotspots: 0,
        qualityNote: 'No valid geotagged complaints found in the selected scope.',
      },
      hotspots: [],
      wards: [],
      temporalBuckets: [],
      pointAssignments: {},
    };
  }

  // Exact DBSCAN with symmetric Haversine neighbors
  const distMatrix: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  const neighbors: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    neighbors[i].push(i);
    for (let j = i + 1; j < n; j++) {
      const d = calculateHaversineDistanceMeters(
        validItems[i].latitude,
        validItems[i].longitude,
        validItems[j].latitude,
        validItems[j].longitude,
      );
      distMatrix[i][j] = d;
      distMatrix[j][i] = d;
      if (d <= epsMeters) {
        neighbors[i].push(j);
        neighbors[j].push(i);
      }
    }
  }

  const UNVISITED = -2;
  const NOISE = -1;
  const labels = new Array<number>(n).fill(UNVISITED);
  let nextClusterId = 0;

  for (let i = 0; i < n; i++) {
    if (labels[i] !== UNVISITED) continue;
    const nbs = neighbors[i];
    if (nbs.length < minSamples) {
      labels[i] = NOISE;
      continue;
    }
    const cid = nextClusterId++;
    labels[i] = cid;
    const seeds = nbs.filter((idx) => idx !== i);
    const inQueue = new Set(seeds);
    for (let q = 0; q < seeds.length; q++) {
      const cur = seeds[q];
      if (labels[cur] === NOISE) {
        labels[cur] = cid;
      }
      if (labels[cur] !== UNVISITED) continue;
      labels[cur] = cid;
      const curNbs = neighbors[cur];
      if (curNbs.length >= minSamples) {
        for (const nxt of curNbs) {
          if (!inQueue.has(nxt)) {
            inQueue.add(nxt);
            seeds.push(nxt);
          }
        }
      }
    }
  }

  const clusterGroups = new Map<number, number[]>();
  let noiseCount = 0;
  for (let i = 0; i < n; i++) {
    if (labels[i] < 0) {
      noiseCount += 1;
    } else {
      const list = clusterGroups.get(labels[i]) ?? [];
      list.push(i);
      clusterGroups.set(labels[i], list);
    }
  }
  const clusteredCount = n - noiseCount;
  const clusterKeys = Array.from(clusterGroups.keys()).sort((a, b) => a - b);

  // Compute precomputed Haversine Silhouette Score on non-noise points when >= 2 clusters
  let silhouetteScore: number | null = null;
  let qualityNote = '';
  if (clusterKeys.length >= 2 && clusteredCount > clusterKeys.length) {
    let totalSil = 0;
    let counted = 0;
    for (let i = 0; i < n; i++) {
      const ownCid = labels[i];
      if (ownCid < 0) continue;
      const ownIndices = clusterGroups.get(ownCid) || [];
      let a_i = 0;
      if (ownIndices.length > 1) {
        let sumDist = 0;
        for (const j of ownIndices) {
          if (j !== i) sumDist += distMatrix[i][j];
        }
        a_i = sumDist / (ownIndices.length - 1);
      }
      let b_i = Infinity;
      for (const otherCid of clusterKeys) {
        if (otherCid === ownCid) continue;
        const otherIndices = clusterGroups.get(otherCid) || [];
        if (otherIndices.length === 0) continue;
        let sumOther = 0;
        for (const j of otherIndices) {
          sumOther += distMatrix[i][j];
        }
        const avgOther = sumOther / otherIndices.length;
        if (avgOther < b_i) b_i = avgOther;
      }
      const s_i = ownIndices.length <= 1 ? 0 : (b_i - a_i) / Math.max(a_i, b_i, 1e-6);
      totalSil += s_i;
      counted += 1;
    }
    silhouetteScore = counted > 0 ? Number((totalSil / counted).toFixed(4)) : null;
    qualityNote = `Evaluated ${clusterKeys.length} Haversine clusters across ${clusteredCount} clustered tickets (${noiseCount} isolated spatial outliers).`;
  } else if (clusterKeys.length === 1) {
    qualityNote =
      'Only 1 hotspot cluster formed; Silhouette and Davies-Bouldin indices require >= 2 distinct clusters.';
  } else {
    qualityNote = `No dense clusters met eps=${epsMeters}m and minSamples=${minSamples}; try widening eps or lowering minSamples.`;
  }

  interface RawCluster {
    indices: number[];
    centroidLat: number;
    centroidLng: number;
    radiusMeters: number;
    areaSqKm: number;
    complaintCount: number;
    densityPerSqKm: number;
    criticalHighCount: number;
    unresolvedCount: number;
    severitySum: number;
    dominantCategory: string;
    dominantDepartment: string;
    ward: string;
    recentCount: number;
    priorCount: number;
    growthPct: number;
    trendDirection: 'EMERGING' | 'PERSISTENT' | 'COOLING';
    centroidDriftMeters: number | null;
    driftDirection: string | null;
    hullPolygon: [number, number][];
    complaintIds: string[];
    ticketIds: string[];
  }

  const rawClusters: RawCluster[] = [];
  for (const cid of clusterKeys) {
    const indices = clusterGroups.get(cid) || [];
    const members = indices.map((idx) => validItems[idx]);
    const centroidLat = members.reduce((s, m) => s + m.latitude, 0) / members.length;
    const centroidLng = members.reduce((s, m) => s + m.longitude, 0) / members.length;

    const distances = members.map((m) =>
      calculateHaversineDistanceMeters(centroidLat, centroidLng, m.latitude, m.longitude),
    );
    const radiusMeters = Math.max(25, Number(Math.max(...distances).toFixed(1)));
    const { hullPolygon, areaSqKm } = buildConvexRingPolygon(
      members,
      centroidLat,
      centroidLng,
      radiusMeters,
    );

    const count = members.length;
    const densityPerSqKm = Number((count / Math.max(0.002, areaSqKm)).toFixed(1));
    const unresolvedCount = members.filter((m) => !RESOLVED_STATUS_SET.has(m.status)).length;
    const criticalHighCount = members.filter((m) => CRITICAL_HIGH_SET.has(m.priority)).length;
    const severitySum = members.reduce((s, m) => s + (PRIORITY_WEIGHTS[m.priority] ?? 1.5), 0);

    const dominantCategory = mostFrequent(
      members.map((m) => m.categoryName),
      'General',
    );
    const dominantDepartment = mostFrequent(
      members.map((m) => m.departmentName),
      'Unassigned',
    );
    const ward = mostFrequent(
      members.map((m) => m.ward),
      'Unspecified',
    );

    const recentMembers = members.filter((m) => m.isRecent);
    const priorMembers = members.filter((m) => !m.isRecent);
    const recentCount = recentMembers.length;
    const priorCount = priorMembers.length;
    const growthPct =
      priorCount > 0
        ? Number((((recentCount - priorCount) / priorCount) * 100).toFixed(1))
        : recentCount > 0
        ? 100.0
        : 0.0;

    let trendDirection: 'EMERGING' | 'PERSISTENT' | 'COOLING' = 'PERSISTENT';
    if ((growthPct >= 30 && recentCount - priorCount >= 2) || (priorCount === 0 && recentCount >= minSamples)) {
      trendDirection = 'EMERGING';
    } else if (growthPct <= -20) {
      trendDirection = 'COOLING';
    }

    let centroidDriftMeters: number | null = null;
    let driftDirection: string | null = null;
    if (recentCount >= 1 && priorCount >= 1) {
      const pLat = priorMembers.reduce((s, m) => s + m.latitude, 0) / priorCount;
      const pLng = priorMembers.reduce((s, m) => s + m.longitude, 0) / priorCount;
      const rLat = recentMembers.reduce((s, m) => s + m.latitude, 0) / recentCount;
      const rLng = recentMembers.reduce((s, m) => s + m.longitude, 0) / recentCount;
      centroidDriftMeters = Number(calculateHaversineDistanceMeters(pLat, pLng, rLat, rLng).toFixed(1));
      driftDirection = compassDirection(rLat - pLat, rLng - pLng);
    }

    rawClusters.push({
      indices,
      centroidLat,
      centroidLng,
      radiusMeters,
      areaSqKm,
      complaintCount: count,
      densityPerSqKm,
      criticalHighCount,
      unresolvedCount,
      severitySum,
      dominantCategory,
      dominantDepartment,
      ward,
      recentCount,
      priorCount,
      growthPct,
      trendDirection,
      centroidDriftMeters,
      driftDirection,
      hullPolygon,
      complaintIds: members.map((m) => m.id),
      ticketIds: members.map((m) => m.ticketId).slice(0, 12),
    });
  }

  const maxSev = Math.max(1, ...rawClusters.map((c) => c.severitySum));
  const maxDens = Math.max(1, ...rawClusters.map((c) => c.densityPerSqKm));

  const ranked = rawClusters
    .map((c) => {
      const sevNorm = c.severitySum / maxSev;
      const densNorm = Math.log1p(c.densityPerSqKm) / Math.max(1, Math.log1p(maxDens));
      const unresolvedRatio = c.unresolvedCount / Math.max(1, c.complaintCount);
      const trendBoost = c.trendDirection === 'EMERGING' ? 0.12 : c.trendDirection === 'PERSISTENT' ? 0.04 : 0;
      const intensityScore = Math.min(
        100,
        Number(((0.45 * sevNorm + 0.3 * densNorm + 0.25 * unresolvedRatio + trendBoost) * 89).toFixed(1)),
      );
      const reasons = [
        `${c.complaintCount} complaints clustered within ${Math.round(c.radiusMeters)}m radius (~${c.densityPerSqKm}/km²)`,
        `${c.unresolvedCount} unresolved (${Math.round(unresolvedRatio * 100)}%); ${c.criticalHighCount} Critical/High priority`,
      ];
      if (c.trendDirection === 'EMERGING') {
        reasons.push(`Emerging spatial hotspot: ${c.recentCount} recent vs ${c.priorCount} prior (${c.growthPct >= 0 ? '+' : ''}${c.growthPct.toFixed(1)}%)`);
      } else if (c.trendDirection === 'COOLING') {
        reasons.push(`Cooling activity: ${c.recentCount} recent vs ${c.priorCount} prior (${c.growthPct.toFixed(1)}%)`);
      } else {
        reasons.push(`Persistent recurrence across recent (${c.recentCount}) and prior (${c.priorCount}) windows`);
      }
      if (c.centroidDriftMeters !== null && c.centroidDriftMeters >= 30) {
        reasons.push(`Hotspot center drifted ~${Math.round(c.centroidDriftMeters)}m ${c.driftDirection}`);
      }
      return { raw: c, intensityScore, reasons };
    })
    .sort((a, b) => {
      if (b.intensityScore !== a.intensityScore) return b.intensityScore - a.intensityScore;
      if (b.raw.complaintCount !== a.raw.complaintCount) return b.raw.complaintCount - a.raw.complaintCount;
      return b.raw.criticalHighCount - a.raw.criticalHighCount;
    });

  const pointAssignments: Record<string, string | null> = {};
  const hotspots: GeoHotspot[] = ranked.map((entry, idx) => {
    const rank = idx + 1;
    const clusterId = `HS-${String(rank).padStart(2, '0')}`;
    for (const ptIdx of entry.raw.indices) {
      pointAssignments[validItems[ptIdx].id] = clusterId;
    }
    return {
      clusterRank: rank,
      clusterId,
      label: `${entry.raw.ward} · ${entry.raw.dominantCategory}`,
      ward: entry.raw.ward,
      centroid: {
        latitude: Number(entry.raw.centroidLat.toFixed(6)),
        longitude: Number(entry.raw.centroidLng.toFixed(6)),
      },
      radiusMeters: entry.raw.radiusMeters,
      areaSqKm: entry.raw.areaSqKm,
      complaintCount: entry.raw.complaintCount,
      densityPerSqKm: entry.raw.densityPerSqKm,
      criticalHighCount: entry.raw.criticalHighCount,
      unresolvedCount: entry.raw.unresolvedCount,
      dominantCategory: entry.raw.dominantCategory,
      dominantDepartment: entry.raw.dominantDepartment,
      intensityScore: entry.intensityScore,
      recentCount: entry.raw.recentCount,
      priorCount: entry.raw.priorCount,
      growthPct: entry.raw.growthPct,
      trendDirection: entry.raw.trendDirection,
      centroidDriftMeters: entry.raw.centroidDriftMeters,
      driftDirection: entry.raw.driftDirection,
      hullPolygon: entry.raw.hullPolygon,
      reasons: entry.reasons,
      complaintIds: entry.raw.complaintIds,
      ticketIds: entry.raw.ticketIds,
    };
  });

  for (const item of validItems) {
    if (!(item.id in pointAssignments)) {
      pointAssignments[item.id] = null;
    }
  }

  // Ward-Level Spatial Breakdown
  const wardMap = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const list = wardMap.get(validItems[i].ward) ?? [];
    list.push(i);
    wardMap.set(validItems[i].ward, list);
  }
  const wards: GeoWardAnalysis[] = Array.from(wardMap.entries())
    .map(([wardName, indices]) => {
      const wItems = indices.map((idx) => validItems[idx]);
      const count = wItems.length;
      const unresolvedCount = wItems.filter((m) => !RESOLVED_STATUS_SET.has(m.status)).length;
      const criticalHighCount = wItems.filter((m) => CRITICAL_HIGH_SET.has(m.priority)).length;
      const clustered = indices.filter((idx) => labels[idx] >= 0).length;
      const recentCount = wItems.filter((m) => m.isRecent).length;
      const priorCount = count - recentCount;
      const growthPct =
        priorCount > 0
          ? Number((((recentCount - priorCount) / priorCount) * 100).toFixed(1))
          : recentCount > 0
          ? 100.0
          : 0.0;
      const cLat = wItems.reduce((s, m) => s + m.latitude, 0) / count;
      const cLng = wItems.reduce((s, m) => s + m.longitude, 0) / count;
      const spreadSum = wItems.reduce(
        (s, m) => s + calculateHaversineDistanceMeters(cLat, cLng, m.latitude, m.longitude),
        0,
      );
      const hotspotIdSet = new Set<string>();
      for (const m of wItems) {
        const hsId = pointAssignments[m.id];
        if (hsId) hotspotIdSet.add(hsId);
      }
      const hotspotIds = Array.from(hotspotIdSet).sort();

      return {
        ward: wardName,
        complaintCount: count,
        unresolvedCount,
        criticalHighCount,
        clusteredCount: clustered,
        clusteredPct: Number(((clustered / Math.max(1, count)) * 100).toFixed(1)),
        hotspotCount: hotspotIds.length,
        hotspotIds,
        recentCount,
        priorCount,
        growthPct,
        spatialSpreadMeters: Number((spreadSum / Math.max(1, count)).toFixed(1)),
        dominantCategory: mostFrequent(
          wItems.map((m) => m.categoryName),
          'General',
        ),
        dominantDepartment: mostFrequent(
          wItems.map((m) => m.departmentName),
          'Unassigned',
        ),
        centroid: {
          latitude: Number(cLat.toFixed(6)),
          longitude: Number(cLng.toFixed(6)),
        },
      };
    })
    .sort((a, b) => {
      if (b.complaintCount !== a.complaintCount) return b.complaintCount - a.complaintCount;
      return b.unresolvedCount - a.unresolvedCount;
    });

  // Temporal Trend Buckets
  const bucketSpanDays = lookbackDays <= 14 ? 1 : Math.max(2, Math.ceil(lookbackDays / 10));
  const numBuckets = Math.max(1, Math.min(14, Math.ceil(lookbackDays / bucketSpanDays)));
  const windowStartMs = now.getTime() - lookbackDays * 86_400_000;
  const temporalBuckets: GeoTemporalBucket[] = [];

  for (let b = 0; b < numBuckets; b++) {
    const bStartMs = windowStartMs + b * bucketSpanDays * 86_400_000;
    const bEndMs = Math.min(now.getTime() + 1000, windowStartMs + (b + 1) * bucketSpanDays * 86_400_000);
    const inBucket: number[] = [];
    for (let i = 0; i < n; i++) {
      const ms = validItems[i].createdMs;
      if ((b === 0 && ms < bStartMs) || (ms >= bStartMs && ms < bEndMs)) {
        inBucket.push(i);
      }
    }
    const activeSet = new Set<number>();
    let hotspotPts = 0;
    let unresolved = 0;
    let critHigh = 0;
    for (const idx of inBucket) {
      if (labels[idx] >= 0) {
        hotspotPts += 1;
        activeSet.add(labels[idx]);
      }
      if (!RESOLVED_STATUS_SET.has(validItems[idx].status)) unresolved += 1;
      if (CRITICAL_HIGH_SET.has(validItems[idx].priority)) critHigh += 1;
    }
    const bStartDt = new Date(bStartMs);
    const bEndDt = new Date(bEndMs - 1000);
    temporalBuckets.push({
      label:
        bucketSpanDays === 1
          ? formatUtcShortDate(bStartDt)
          : `${formatUtcShortDate(bStartDt)}–${formatUtcShortDate(bEndDt)}`,
      startIso: bStartDt.toISOString(),
      endIso: bEndDt.toISOString(),
      totalCount: inBucket.length,
      hotspotCount: hotspotPts,
      unresolvedCount: unresolved,
      criticalHighCount: critHigh,
      activeClusters: activeSet.size,
    });
  }

  const avgDensity =
    hotspots.length > 0
      ? Number((hotspots.reduce((s, h) => s + h.densityPerSqKm, 0) / hotspots.length).toFixed(1))
      : 0;

  return {
    algorithm: 'DBSCAN_HAVERSINE',
    modelVersion: TS_GEO_MODEL_VERSION,
    inferenceMs: Math.max(1, Date.now() - started),
    parameters: {
      epsMeters,
      minSamples,
      lookbackDays,
      cutoffIso: new Date(cutoffMs).toISOString(),
    },
    metrics: {
      totalGeotagged: n,
      skippedInvalid,
      hotspotCount: hotspots.length,
      clusteredCount,
      noiseCount,
      noiseRatioPct: Number(((noiseCount / Math.max(1, n)) * 100).toFixed(1)),
      silhouetteScore,
      daviesBouldinScore: null,
      averageDensityPerSqKm: avgDensity,
      emergingHotspots: hotspots.filter((h) => h.trendDirection === 'EMERGING').length,
      persistentHotspots: hotspots.filter((h) => h.trendDirection === 'PERSISTENT').length,
      coolingHotspots: hotspots.filter((h) => h.trendDirection === 'COOLING').length,
      qualityNote,
    },
    hotspots,
    wards,
    temporalBuckets,
    pointAssignments,
  };
}

async function callPythonGeoAnalyze(
  records: GeoSpatialRecordInput[],
  query: GeoIntelligenceQuery,
): Promise<ParsedMlGeoResponse | null> {
  const baseUrl = getMlServiceUrl();
  if (!baseUrl) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const secret = process.env.ML_SERVICE_SECRET?.trim();
    if (secret) {
      headers.Authorization = `Bearer ${secret}`;
    }

    const res = await fetch(`${baseUrl}/api/v1/geo/analyze`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        records,
        epsMeters: query.epsMeters,
        minSamples: query.minSamples,
        lookbackDays: query.lookbackDays,
      }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const parsed = mlGeoResponseSchema.safeParse(json);
    if (!parsed.success) return null;
    return parsed.data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface GeoIntelligenceServiceResult {
  ok: true;
  geoBackend: 'python_dbscan_haversine' | 'ts_dbscan_fallback';
  modelVersion: string;
  inferenceMs: number;
  parameters: ParsedMlGeoResponse['parameters'];
  metrics: GeoMetricsSummary;
  hotspots: GeoHotspot[];
  wards: GeoWardAnalysis[];
  temporalBuckets: GeoTemporalBucket[];
  complaints: GeoMapComplaintItem[];
  savedRunKey?: string | null;
  recentSnapshots: GeoSnapshotSummaryItem[];
  filters: {
    departments: Array<{ id: string; name: string }>;
    categories: Array<{ id: string; name: string }>;
    wards: string[];
    departmentLocked: boolean;
  };
}

export async function analyzeGeoIntelligence(
  actor: GeoActorContext,
  query: GeoIntelligenceQuery,
  options: { saveSnapshot?: boolean } = {},
): Promise<
  GeoIntelligenceServiceResult | { ok: false; statusCode: number; error: string }
> {
  if (!GEO_ALLOWED_ROLES.includes(actor.role as (typeof GEO_ALLOWED_ROLES)[number])) {
    return { ok: false, statusCode: 403, error: 'Forbidden: Admin or Department Head access required.' };
  }

  const isDeptHead = actor.role === 'DEPARTMENT_HEAD';
  if (isDeptHead && !actor.departmentId) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Department head profile is not linked to a department.',
    };
  }

  const effectiveDepartmentId = isDeptHead
    ? actor.departmentId!
    : query.departmentId || undefined;

  const since = new Date(Date.now() - query.lookbackDays * 86_400_000);
  const where: Prisma.ComplaintWhereInput = {
    location: { isNot: null },
    createdAt: { gte: since },
  };

  if (effectiveDepartmentId) {
    where.departmentId = effectiveDepartmentId;
  }
  if (actor.role !== 'SUPER_ADMIN' && actor.municipalityId) {
    where.municipalityId = actor.municipalityId;
  }
  if (query.categoryId) {
    where.categoryId = query.categoryId;
  }
  if (query.status) {
    where.status = query.status;
  }
  if (query.priority) {
    where.priority = query.priority;
  }

  const snapshotWhere: Prisma.GeoHotspotSnapshotWhereInput = {};
  if (effectiveDepartmentId) {
    snapshotWhere.departmentId = effectiveDepartmentId;
  }
  if (actor.role !== 'SUPER_ADMIN' && actor.municipalityId) {
    snapshotWhere.municipalityId = actor.municipalityId;
  }

  const [rows, departments, categories, recentSnapshots] = await Promise.all([
    prisma.complaint.findMany({
      where,
      take: 2000,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        ticketId: true,
        title: true,
        description: true,
        language: true,
        titleEn: true,
        descriptionEn: true,
        status: true,
        priority: true,
        createdAt: true,
        departmentId: true,
        municipalityId: true,
        category: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        municipality: { select: { name: true, city: true, state: true } },
        location: {
          select: {
            latitude: true,
            longitude: true,
            address: true,
            ward: true,
          },
        },
      },
    }),
    prisma.department.findMany({
      where: isDeptHead ? { id: actor.departmentId! } : undefined,
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.category.findMany({
      where: effectiveDepartmentId ? { departmentId: effectiveDepartmentId } : undefined,
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.geoHotspotSnapshot.findMany({
      where: snapshotWhere,
      orderBy: [{ computedAt: 'desc' }, { clusterRank: 'asc' }],
      take: 15,
      select: {
        id: true,
        runKey: true,
        label: true,
        ward: true,
        clusterRank: true,
        epsMeters: true,
        minSamples: true,
        lookbackDays: true,
        complaintCount: true,
        intensityScore: true,
        trendDirection: true,
        growthPct: true,
        silhouetteScore: true,
        computedAt: true,
      },
    }),
  ]);

  const wardCatalogSet = new Set<string>();
  const enrichedRows = rows
    .filter((r) => r.location && isValidGisCoordinate(r.location.latitude, r.location.longitude))
    .map((r) => {
      const normalizedWard =
        r.location?.ward?.trim() ||
        extractWardLabel(r.location?.address, r.municipality);
      wardCatalogSet.add(normalizedWard);
      return {
        raw: r,
        ward: normalizedWard,
      };
    });

  const wardFilterLower = query.ward?.trim().toLowerCase();
  const filteredRows = wardFilterLower
    ? enrichedRows.filter((item) => item.ward.toLowerCase() === wardFilterLower)
    : enrichedRows;

  const mlInput: GeoSpatialRecordInput[] = filteredRows.map(({ raw, ward }) => ({
    id: raw.id,
    ticketId: raw.ticketId,
    latitude: raw.location!.latitude,
    longitude: raw.location!.longitude,
    ward,
    categoryName: raw.category?.name || 'General',
    departmentName: raw.department?.name || 'Unassigned',
    priority: raw.priority || 'MEDIUM',
    status: raw.status,
    createdAt: raw.createdAt.toISOString(),
  }));

  const pythonResult = await callPythonGeoAnalyze(mlInput, query);
  const analysis: ParsedMlGeoResponse =
    pythonResult ??
    runTsDbscanFallback(mlInput, {
      epsMeters: query.epsMeters,
      minSamples: query.minSamples,
      lookbackDays: query.lookbackDays,
    });

  const geoBackend: 'python_dbscan_haversine' | 'ts_dbscan_fallback' = pythonResult
    ? 'python_dbscan_haversine'
    : 'ts_dbscan_fallback';

  let savedRunKey: string | null = null;
  if (options.saveSnapshot && analysis.hotspots.length > 0) {
    savedRunKey = `geo-${Date.now()}-${actor.id.slice(0, 6)}`;
    const snapshotMunicipalityId =
      actor.municipalityId ??
      filteredRows.find((r) => r.raw.municipalityId)?.raw.municipalityId ??
      null;

    await prisma.$transaction(async (tx) => {
      await tx.geoHotspotSnapshot.createMany({
        data: analysis.hotspots.map((hs) => ({
          runKey: savedRunKey!,
          municipalityId: snapshotMunicipalityId,
          departmentId: effectiveDepartmentId ?? null,
          ward: hs.ward.slice(0, 120),
          clusterRank: hs.clusterRank,
          label: hs.label.slice(0, 160),
          epsMeters: analysis.parameters.epsMeters,
          minSamples: analysis.parameters.minSamples,
          lookbackDays: analysis.parameters.lookbackDays,
          centroidLatitude: hs.centroid.latitude,
          centroidLongitude: hs.centroid.longitude,
          radiusMeters: hs.radiusMeters,
          areaSqKm: hs.areaSqKm,
          complaintCount: hs.complaintCount,
          densityPerSqKm: hs.densityPerSqKm,
          criticalHighCount: hs.criticalHighCount,
          unresolvedCount: hs.unresolvedCount,
          dominantCategory: hs.dominantCategory.slice(0, 120),
          dominantDepartment: hs.dominantDepartment.slice(0, 120),
          intensityScore: hs.intensityScore,
          trendDirection: hs.trendDirection,
          growthPct: hs.growthPct,
          centroidDriftMeters: hs.centroidDriftMeters,
          silhouetteScore: analysis.metrics.silhouetteScore,
          daviesBouldinScore: analysis.metrics.daviesBouldinScore,
          algorithm: analysis.algorithm,
          hullPolygonJson: hs.hullPolygon as unknown as Prisma.InputJsonValue,
          reasonsJson: hs.reasons as unknown as Prisma.InputJsonValue,
          complaintIdsJson: hs.complaintIds as unknown as Prisma.InputJsonValue,
          computedByUserId: actor.id,
        })),
      });
    });

    await addAuditLog({
      actorId: actor.id,
      actorName: actor.name || actor.role,
      action: 'GEO_HOTSPOT_SNAPSHOT_SAVED',
      entityType: 'GeoHotspotSnapshot',
      targetId: savedRunKey,
      targetName: `Geo Hotspot Scan (${analysis.hotspots.length} hotspots)`,
      metadata: {
        runKey: savedRunKey,
        hotspotCount: analysis.hotspots.length,
        totalGeotagged: analysis.metrics.totalGeotagged,
        epsMeters: analysis.parameters.epsMeters,
        minSamples: analysis.parameters.minSamples,
        lookbackDays: analysis.parameters.lookbackDays,
        departmentId: effectiveDepartmentId ?? null,
      },
    });
  }

  // Refresh recent snapshots if a snapshot was just saved
  const finalSnapshots = savedRunKey
    ? await prisma.geoHotspotSnapshot.findMany({
        where: snapshotWhere,
        orderBy: [{ computedAt: 'desc' }, { clusterRank: 'asc' }],
        take: 15,
        select: {
          id: true,
          runKey: true,
          label: true,
          ward: true,
          clusterRank: true,
          epsMeters: true,
          minSamples: true,
          lookbackDays: true,
          complaintCount: true,
          intensityScore: true,
          trendDirection: true,
          growthPct: true,
          silhouetteScore: true,
          computedAt: true,
        },
      })
    : recentSnapshots;

  const complaintsOut: GeoMapComplaintItem[] = filteredRows.map(({ raw, ward }) => ({
    id: raw.id,
    ticketId: raw.ticketId,
    title: raw.title,
    description: raw.description,
    language: raw.language,
    titleEn: raw.titleEn,
    descriptionEn: raw.descriptionEn,
    status: raw.status,
    priority: raw.priority,
    createdAt: raw.createdAt.toISOString(),
    ward,
    clusterId: analysis.pointAssignments[raw.id] ?? null,
    category: raw.category,
    department: raw.department,
    location: {
      latitude: raw.location!.latitude,
      longitude: raw.location!.longitude,
      address: raw.location!.address ?? null,
      ward,
    },
  }));

  return {
    ok: true,
    geoBackend,
    modelVersion: analysis.modelVersion,
    inferenceMs: Math.round(analysis.inferenceMs),
    parameters: analysis.parameters,
    metrics: analysis.metrics,
    hotspots: analysis.hotspots,
    wards: analysis.wards,
    temporalBuckets: analysis.temporalBuckets,
    complaints: complaintsOut,
    savedRunKey,
    recentSnapshots: finalSnapshots.map((s) => ({
      ...s,
      computedAt: s.computedAt.toISOString(),
    })),
    filters: {
      departments,
      categories,
      wards: Array.from(wardCatalogSet).sort(),
      departmentLocked: isDeptHead,
    },
  };
}

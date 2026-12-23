import { z } from 'zod';
import prisma from '@/lib/prisma';
import { getMlServiceUrl } from '@/services/ai-intelligence-service';
import { calculateHaversineDistanceMeters } from '@/services/duplicate-service';

export const ROUTING_DISCLAIMER =
  'Distances use Haversine straight-line estimates (×1.32 road factor) and simulated urban travel times (~22 km/h). No live traffic data is included.';
const ROAD_CIRCUITY_FACTOR = 1.32;
const AVG_URBAN_SPEED_KMPH = 22.0;

export const routePlanQuerySchema = z.object({
  startLat: z.coerce.number().min(-90).max(90).optional(),
  startLng: z.coerce.number().min(-180).max(180).optional(),
  mode: z.enum(['distance', 'priority']).default('distance'),
  returnToOrigin: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .optional()
    .transform((v) => v === true || v === 'true' || v === '1'),
});

export const staffRouteQuerySchema = routePlanQuerySchema.extend({
  workerId: z.string().trim().min(1).max(128).optional(),
});

export interface RouteStopInput {
  id: string;
  ticketId: string;
  title: string;
  titleEn?: string | null;
  status: string;
  priority: string | null;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export interface PlannedRouteStop extends RouteStopInput {
  sequence: number;
  legDistanceKm: number;
  cumulativeDistanceKm: number;
  estimatedTravelMinutes: number;
  groupedWithPrevious?: boolean;
}

export interface OptimizedFieldRoute {
  mode: 'distance' | 'priority';
  origin: { lat: number; lng: number } | null;
  totalStops: number;
  totalDistanceKm: number;
  estimatedTotalMinutes: number;
  stops: PlannedRouteStop[];
  unmappedStops: RouteStopInput[];
  googleMapsUrl: string | null;
  solverBackend?: string;
  modelVersion?: string;
  returnToOrigin?: boolean;
  baselineDistanceKm?: number;
  baselineMinutes?: number;
  nearestNeighborDistanceKm?: number;
  distanceSavedKm?: number;
  distanceReductionPct?: number;
  distanceMatrixKm?: number[][];
  disclaimer?: string;
  inferenceMs?: number;
}

const PRIORITY_WEIGHT: Record<string, number> = {
  CRITICAL: 0.35,
  HIGH: 0.65,
  MEDIUM: 1.0,
  LOW: 1.25,
};

/**
 * Pure nearest-neighbor route optimizer with optional urgency weighting.
 * Uses Haversine distances from `duplicate-service` and separates stops without GPS coordinates.
 */
export function optimizeFieldWorkerRoute(
  items: RouteStopInput[],
  options?: { startLat?: number; startLng?: number; mode?: 'distance' | 'priority' },
): OptimizedFieldRoute {
  const mode = options?.mode ?? 'distance';
  const mapped: Array<RouteStopInput & { latitude: number; longitude: number }> = [];
  const unmappedStops: RouteStopInput[] = [];

  for (const item of items) {
    if (
      typeof item.latitude === 'number' &&
      Number.isFinite(item.latitude) &&
      typeof item.longitude === 'number' &&
      Number.isFinite(item.longitude)
    ) {
      mapped.push({ ...item, latitude: item.latitude, longitude: item.longitude });
    } else {
      unmappedStops.push(item);
    }
  }

  if (mapped.length === 0) {
    return {
      mode,
      origin:
        typeof options?.startLat === 'number' && typeof options?.startLng === 'number'
          ? { lat: options.startLat, lng: options.startLng }
          : null,
      totalStops: unmappedStops.length,
      totalDistanceKm: 0,
      estimatedTotalMinutes: 0,
      stops: [],
      unmappedStops,
      googleMapsUrl: null,
    };
  }

  let currentLat =
    typeof options?.startLat === 'number' ? options.startLat : mapped[0].latitude;
  let currentLng =
    typeof options?.startLng === 'number' ? options.startLng : mapped[0].longitude;

  const origin =
    typeof options?.startLat === 'number' && typeof options?.startLng === 'number'
      ? { lat: options.startLat, lng: options.startLng }
      : { lat: mapped[0].latitude, lng: mapped[0].longitude };

  const remaining = [...mapped];
  const stops: PlannedRouteStop[] = [];
  let cumulativeKm = 0;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestScore = Infinity;
    let bestDistanceMeters = 0;

    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i];
      const distMeters = calculateHaversineDistanceMeters(
        currentLat,
        currentLng,
        candidate.latitude,
        candidate.longitude,
      );
      const factor =
        mode === 'priority' ? (PRIORITY_WEIGHT[candidate.priority || 'MEDIUM'] ?? 1.0) : 1.0;
      const score = distMeters * factor;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
        bestDistanceMeters = distMeters;
      }
    }

    const chosen = remaining.splice(bestIdx, 1)[0];
    const legDistanceKm = Math.round((bestDistanceMeters / 1000) * 100) / 100;
    cumulativeKm = Math.round((cumulativeKm + legDistanceKm) * 100) / 100;
    // Assume ~24 km/h urban field vehicle speed (~2.5 min/km)
    const estimatedTravelMinutes = Math.max(legDistanceKm > 0 ? 1 : 0, Math.round(legDistanceKm * 2.5));

    stops.push({
      ...chosen,
      sequence: stops.length + 1,
      legDistanceKm,
      cumulativeDistanceKm: cumulativeKm,
      estimatedTravelMinutes,
    });

    currentLat = chosen.latitude;
    currentLng = chosen.longitude;
  }

  const estimatedTotalMinutes = stops.reduce((sum, s) => sum + s.estimatedTravelMinutes, 0);

  let googleMapsUrl: string | null = null;
  if (stops.length > 0) {
    const originParam = `${origin.lat},${origin.lng}`;
    const destStop = stops[stops.length - 1];
    const destParam = `${destStop.latitude},${destStop.longitude}`;
    const waypoints = stops
      .slice(0, -1)
      .slice(0, 8)
      .map((s) => `${s.latitude},${s.longitude}`)
      .join('|');
    googleMapsUrl = waypoints
      ? `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(originParam)}&destination=${encodeURIComponent(destParam)}&waypoints=${encodeURIComponent(waypoints)}`
      : `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(originParam)}&destination=${encodeURIComponent(destParam)}`;
  }

  return {
    mode,
    origin,
    totalStops: stops.length + unmappedStops.length,
    totalDistanceKm: cumulativeKm,
    estimatedTotalMinutes,
    stops,
    unmappedStops,
    googleMapsUrl,
  };
}

export interface RoutePlanDbClient {
  complaint: {
    findMany: (args: any) => Promise<any[]>;
  };
}

export async function getFieldWorkerPlannedRoute(
  fieldWorkerId: string,
  options?: { startLat?: number; startLng?: number; mode?: 'distance' | 'priority' },
  db: RoutePlanDbClient = prisma as unknown as RoutePlanDbClient,
): Promise<OptimizedFieldRoute> {
  const rows = await db.complaint.findMany({
    where: {
      assignedFieldWorkerId: fieldWorkerId,
      status: { in: ['ASSIGNED', 'IN_PROGRESS'] },
    },
    select: {
      id: true,
      ticketId: true,
      title: true,
      titleEn: true,
      status: true,
      priority: true,
      location: { select: { latitude: true, longitude: true, address: true } },
    },
    orderBy: { createdAt: 'asc' },
    take: 40,
  });

  const stopsInput: RouteStopInput[] = rows.map((r) => ({
    id: r.id,
    ticketId: r.ticketId,
    title: r.title,
    titleEn: r.titleEn ?? null,
    status: r.status,
    priority: r.priority ?? null,
    address: r.location?.address ?? null,
    latitude: r.location?.latitude ?? null,
    longitude: r.location?.longitude ?? null,
  }));

  return optimizeFieldWorkerRoute(stopsInput, options);
}

const pythonRoutingResponseSchema = z.object({
  ok: z.boolean(),
  modelVersion: z.string(),
  solverBackend: z.string(),
  mode: z.enum(['distance', 'priority']),
  returnToOrigin: z.boolean(),
  disclaimer: z.string(),
  origin: z.object({ lat: z.number(), lng: z.number() }).nullable(),
  totalStops: z.number().int().nonnegative(),
  totalDistanceKm: z.number().nonnegative(),
  estimatedTotalMinutes: z.number().int().nonnegative(),
  baselineDistanceKm: z.number().nonnegative(),
  baselineMinutes: z.number().int().nonnegative(),
  nearestNeighborDistanceKm: z.number().nonnegative(),
  distanceSavedKm: z.number(),
  distanceReductionPct: z.number(),
  stops: z.array(
    z.object({
      id: z.string(),
      ticketId: z.string(),
      title: z.string(),
      titleEn: z.string().nullable().optional(),
      status: z.string(),
      priority: z.string().nullable().optional(),
      address: z.string().nullable().optional(),
      latitude: z.number().nullable().optional(),
      longitude: z.number().nullable().optional(),
      sequence: z.number().int().positive(),
      legDistanceKm: z.number().nonnegative(),
      cumulativeDistanceKm: z.number().nonnegative(),
      estimatedTravelMinutes: z.number().int().nonnegative(),
      groupedWithPrevious: z.boolean().optional(),
    }),
  ),
  unmappedStops: z.array(z.any()),
  distanceMatrixKm: z.array(z.array(z.number())),
  inferenceMs: z.number().int().nonnegative(),
});

function buildGoogleMapsDirUrl(
  origin: { lat: number; lng: number } | null,
  stops: PlannedRouteStop[],
  returnToOrigin: boolean,
): string | null {
  if (!origin || stops.length === 0) return null;
  const originParam = `${origin.lat},${origin.lng}`;
  const destParam = returnToOrigin
    ? originParam
    : `${stops[stops.length - 1].latitude},${stops[stops.length - 1].longitude}`;
  const wpStops = returnToOrigin ? stops : stops.slice(0, -1);
  const waypoints = wpStops
    .slice(0, 8)
    .map((s) => `${s.latitude},${s.longitude}`)
    .join('|');
  return waypoints
    ? `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(originParam)}&destination=${encodeURIComponent(destParam)}&waypoints=${encodeURIComponent(waypoints)}`
    : `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(originParam)}&destination=${encodeURIComponent(destParam)}`;
}

function computeInputOrderBaselineKm(
  items: RouteStopInput[],
  startLat?: number,
  startLng?: number,
  returnToOrigin = false,
): number {
  const mapped = items.filter(
    (s): s is RouteStopInput & { latitude: number; longitude: number } =>
      typeof s.latitude === 'number' &&
      Number.isFinite(s.latitude) &&
      typeof s.longitude === 'number' &&
      Number.isFinite(s.longitude),
  );
  if (mapped.length === 0) return 0;
  const hasOrigin = typeof startLat === 'number' && typeof startLng === 'number';
  const nodes = hasOrigin
    ? [{ lat: startLat!, lng: startLng! }, ...mapped.map((m) => ({ lat: m.latitude, lng: m.longitude }))]
    : mapped.map((m) => ({ lat: m.latitude, lng: m.longitude }));
  let totalM = 0;
  for (let i = 0; i < nodes.length - 1; i++) {
    totalM += calculateHaversineDistanceMeters(nodes[i].lat, nodes[i].lng, nodes[i + 1].lat, nodes[i + 1].lng) * ROAD_CIRCUITY_FACTOR;
  }
  if (returnToOrigin && nodes.length >= 2) {
    totalM += calculateHaversineDistanceMeters(nodes[nodes.length - 1].lat, nodes[nodes.length - 1].lng, nodes[0].lat, nodes[0].lng) * ROAD_CIRCUITY_FACTOR;
  }
  return Math.round((totalM / 1000) * 100) / 100;
}

export function enrichFallbackRoute(
  items: RouteStopInput[],
  options?: { startLat?: number; startLng?: number; mode?: 'distance' | 'priority'; returnToOrigin?: boolean },
): OptimizedFieldRoute {
  const started = Date.now();
  const returnToOrigin = Boolean(options?.returnToOrigin);
  const nn = optimizeFieldWorkerRoute(items, options);
  const baselineKm = computeInputOrderBaselineKm(items, options?.startLat, options?.startLng, returnToOrigin);
  let totalKm = Math.round(nn.totalDistanceKm * ROAD_CIRCUITY_FACTOR * 100) / 100;
  if (returnToOrigin && nn.origin && nn.stops.length > 0) {
    const last = nn.stops[nn.stops.length - 1];
    if (typeof last.latitude === 'number' && typeof last.longitude === 'number') {
      totalKm =
        Math.round(
          (totalKm +
            (calculateHaversineDistanceMeters(last.latitude, last.longitude, nn.origin.lat, nn.origin.lng) *
              ROAD_CIRCUITY_FACTOR) /
              1000) *
            100,
        ) / 100;
    }
  }
  const estMin = totalKm > 0 ? Math.max(1, Math.round((totalKm / AVG_URBAN_SPEED_KMPH) * 60)) : 0;
  const baselineMin = baselineKm > 0 ? Math.max(1, Math.round((baselineKm / AVG_URBAN_SPEED_KMPH) * 60)) : 0;
  const savedKm = Math.round((baselineKm - totalKm) * 100) / 100;
  const reductionPct = baselineKm > 0 ? Math.round((savedKm / baselineKm) * 1000) / 10 : 0;

  return {
    ...nn,
    totalDistanceKm: totalKm,
    estimatedTotalMinutes: estMin,
    googleMapsUrl: buildGoogleMapsDirUrl(nn.origin, nn.stops, returnToOrigin),
    solverBackend: 'ts-nearest-neighbor-fallback',
    modelVersion: 'ts-nn-fallback-v1.0',
    returnToOrigin,
    baselineDistanceKm: baselineKm,
    baselineMinutes: baselineMin,
    nearestNeighborDistanceKm: totalKm,
    distanceSavedKm: savedKm,
    distanceReductionPct: reductionPct,
    distanceMatrixKm: [],
    disclaimer: ROUTING_DISCLAIMER,
    inferenceMs: Math.max(1, Date.now() - started),
  };
}

export async function optimizeRouteWithOrTools(
  items: RouteStopInput[],
  options?: { startLat?: number; startLng?: number; mode?: 'distance' | 'priority'; returnToOrigin?: boolean },
): Promise<OptimizedFieldRoute> {
  const mode = options?.mode ?? 'distance';
  const returnToOrigin = Boolean(options?.returnToOrigin);
  const baseUrl = getMlServiceUrl();

  if (baseUrl && items.length > 0) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const secret = process.env.ML_SERVICE_SECRET?.trim();
      if (secret) headers.Authorization = `Bearer ${secret}`;

      const res = await fetch(`${baseUrl}/api/v1/routing/optimize`, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          stops: items,
          startLat: options?.startLat,
          startLng: options?.startLng,
          mode,
          returnToOrigin,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        const parsed = pythonRoutingResponseSchema.safeParse(json);
        if (parsed.success && parsed.data.ok) {
          const d = parsed.data;
          const mappedStops: PlannedRouteStop[] = d.stops.map((s) => ({
            ...s,
            priority: s.priority ?? null,
            titleEn: s.titleEn ?? null,
            address: s.address ?? null,
            latitude: s.latitude ?? null,
            longitude: s.longitude ?? null,
          }));
          return {
            mode: d.mode,
            origin: d.origin,
            totalStops: d.totalStops,
            totalDistanceKm: d.totalDistanceKm,
            estimatedTotalMinutes: d.estimatedTotalMinutes,
            stops: mappedStops,
            unmappedStops: d.unmappedStops as RouteStopInput[],
            googleMapsUrl: buildGoogleMapsDirUrl(d.origin, mappedStops, d.returnToOrigin),
            solverBackend: d.solverBackend,
            modelVersion: d.modelVersion,
            returnToOrigin: d.returnToOrigin,
            baselineDistanceKm: d.baselineDistanceKm,
            baselineMinutes: d.baselineMinutes,
            nearestNeighborDistanceKm: d.nearestNeighborDistanceKm,
            distanceSavedKm: d.distanceSavedKm,
            distanceReductionPct: d.distanceReductionPct,
            distanceMatrixKm: d.distanceMatrixKm,
            disclaimer: d.disclaimer,
            inferenceMs: d.inferenceMs,
          };
        }
      }
    } catch {
      // Fall through cleanly to pure TS fallback
    } finally {
      clearTimeout(timer);
    }
  }

  return enrichFallbackRoute(items, { ...options, mode, returnToOrigin });
}

export async function getOptimizedRoutePlanForWorker(
  fieldWorkerId: string,
  options?: { startLat?: number; startLng?: number; mode?: 'distance' | 'priority'; returnToOrigin?: boolean },
  db: RoutePlanDbClient = prisma as unknown as RoutePlanDbClient,
): Promise<OptimizedFieldRoute> {
  const rows = await db.complaint.findMany({
    where: {
      assignedFieldWorkerId: fieldWorkerId,
      status: { in: ['ASSIGNED', 'IN_PROGRESS'] },
    },
    select: {
      id: true,
      ticketId: true,
      title: true,
      titleEn: true,
      status: true,
      priority: true,
      location: { select: { latitude: true, longitude: true, address: true } },
    },
    orderBy: { createdAt: 'asc' },
    take: 40,
  });

  const stopsInput: RouteStopInput[] = rows.map((r) => ({
    id: r.id,
    ticketId: r.ticketId,
    title: r.title,
    titleEn: r.titleEn ?? null,
    status: r.status,
    priority: r.priority ?? null,
    address: r.location?.address ?? null,
    latitude: r.location?.latitude ?? null,
    longitude: r.location?.longitude ?? null,
  }));

  return optimizeRouteWithOrTools(stopsInput, options);
}


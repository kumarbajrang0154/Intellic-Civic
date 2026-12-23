import { test, expect } from '@playwright/test';
import {
  enrichFallbackRoute,
  optimizeFieldWorkerRoute,
  ROUTING_DISCLAIMER,
  staffRouteQuerySchema,
  type RouteStopInput,
} from '@/services/route-planning-service';

const ZIGZAG_STOPS: RouteStopInput[] = [
  { id: 's1', ticketId: 'INC-1', title: 'North', status: 'ASSIGNED', priority: 'MEDIUM', latitude: 28.675, longitude: 77.225 },
  { id: 's2', ticketId: 'INC-2', title: 'South', status: 'ASSIGNED', priority: 'HIGH', latitude: 28.61, longitude: 77.185 },
  { id: 's3', ticketId: 'INC-3', title: 'North 2', status: 'ASSIGNED', priority: 'LOW', latitude: 28.672, longitude: 77.222 },
  { id: 's4', ticketId: 'INC-4', title: 'South 2', status: 'ASSIGNED', priority: 'CRITICAL', latitude: 28.612, longitude: 77.188 },
  { id: 's5', ticketId: 'INC-5', title: 'No GPS', status: 'ASSIGNED', priority: 'LOW', latitude: null, longitude: null },
];

test.describe('Module 8 — Field Worker Route Optimization', () => {
  test('staffRouteQuerySchema parses round-trip flags and rejects out-of-range coordinates', () => {
    const parsed = staffRouteQuerySchema.parse({ mode: 'priority', returnToOrigin: 'true', startLat: '28.63', startLng: '77.21' });
    expect(parsed.returnToOrigin).toBe(true);
    expect(parsed.mode).toBe('priority');
    expect(() => staffRouteQuerySchema.parse({ startLat: '120' })).toThrow();
    expect(() => staffRouteQuerySchema.parse({ mode: 'traffic-live' })).toThrow();
  });

  test('enrichFallbackRoute beats zigzag FIFO input order, separates unmapped stops, and emits honest disclaimer', () => {
    const res = enrichFallbackRoute(ZIGZAG_STOPS, {
      startLat: 28.632,
      startLng: 77.216,
      mode: 'distance',
      returnToOrigin: false,
    });
    expect(res.solverBackend).toBe('ts-nearest-neighbor-fallback');
    expect(res.disclaimer).toBe(ROUTING_DISCLAIMER);
    expect(res.stops.length).toBe(4);
    expect(res.unmappedStops.length).toBe(1);
    expect(res.baselineDistanceKm!).toBeGreaterThan(res.totalDistanceKm);
    expect(res.distanceReductionPct!).toBeGreaterThan(25);
    expect(res.googleMapsUrl).toContain('google.com/maps/dir');
  });

  test('legacy optimizeFieldWorkerRoute contract remains intact', () => {
    const legacy = optimizeFieldWorkerRoute(ZIGZAG_STOPS, { mode: 'distance' });
    expect(legacy.stops.length).toBe(4);
    expect(legacy.stops[0].sequence).toBe(1);
    expect(legacy.unmappedStops.length).toBe(1);
  });
});

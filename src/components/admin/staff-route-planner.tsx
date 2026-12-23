'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ExternalLink, Info, MapPin, Navigation, RefreshCw, Route } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { RouteMap } from '@/components/field-worker/route-map';
import type { OptimizedFieldRoute } from '@/services/route-planning-service';

interface WorkerOption {
  id: string;
  name: string;
  departmentName: string;
  activeTaskCount: number;
}

interface StaffRoutePlannerProps {
  detailRoutePrefix?: string;
}

export function StaffRoutePlanner({ detailRoutePrefix = '/admin/complaints' }: StaffRoutePlannerProps) {
  const [workers, setWorkers] = useState<WorkerOption[]>([]);
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>('');
  const [mode, setMode] = useState<'distance' | 'priority'>('distance');
  const [returnToOrigin, setReturnToOrigin] = useState<boolean>(false);
  const [route, setRoute] = useState<OptimizedFieldRoute | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadRoute = useCallback(
    async (workerId?: string, nextMode: 'distance' | 'priority' = mode, roundTrip = returnToOrigin) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({
          mode: nextMode,
          returnToOrigin: String(roundTrip),
        });
        if (workerId) qs.set('workerId', workerId);
        const res = await fetch(`/api/admin/routes/worker-plan?${qs.toString()}`, {
          headers: { 'x-handled-inline': 'true' },
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(json.error || json.message || 'Unable to load worker route plan.');
          return;
        }
        setWorkers(Array.isArray(json.workers) ? json.workers : []);
        if (json.selectedWorkerId && !workerId) setSelectedWorkerId(json.selectedWorkerId);
        setRoute(json.route || null);
      } catch {
        setError('Network error loading route optimization endpoint.');
      } finally {
        setLoading(false);
      }
    },
    [mode, returnToOrigin],
  );

  useEffect(() => {
    loadRoute(selectedWorkerId || undefined, mode, returnToOrigin);
  }, [selectedWorkerId, mode, returnToOrigin]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-[#E5E2D9] bg-[#F2EFE6] px-4 py-3 text-xs text-slate-800 flex items-start gap-2.5">
        <Info className="h-4 w-4 text-[#3468A1] shrink-0 mt-0.5" />
        <p className="leading-snug">
          {route?.disclaimer ||
            'Distances use Haversine straight-line estimates (×1.32 road factor) and simulated urban travel times (~22 km/h). No live traffic data is included.'}
        </p>
      </div>

      <Card className="border-[#E5E2D9] bg-white shadow-xs">
        <CardContent className="p-4 flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-xs min-w-[220px] flex-1">
            <span className="font-medium text-slate-600 block">Field Worker</span>
            <select
              aria-label="Select field worker"
              value={selectedWorkerId}
              onChange={(e) => setSelectedWorkerId(e.target.value)}
              className="h-9 w-full rounded-md border border-[#E5E2D9] bg-[#F9F8F6] px-2.5 text-xs font-medium text-[#131E20]"
            >
              {workers.length === 0 ? (
                <option value="">No active field workers in scope</option>
              ) : (
                workers.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} — {w.departmentName} ({w.activeTaskCount} active)
                  </option>
                ))
              )}
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-600 block">Optimization Mode</span>
            <select
              aria-label="Optimization mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as 'distance' | 'priority')}
              className="h-9 rounded-md border border-[#E5E2D9] bg-[#F9F8F6] px-2.5 text-xs font-medium text-[#131E20]"
            >
              <option value="distance">Shortest Total Distance</option>
              <option value="priority">Priority Weighted</option>
            </select>
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 border border-[#E5E2D9] rounded-md px-3 h-9 bg-[#F9F8F6] cursor-pointer">
            <input
              type="checkbox"
              checked={returnToOrigin}
              onChange={(e) => setReturnToOrigin(e.target.checked)}
              className="h-3.5 w-3.5"
            />
            Round trip to start
          </label>

          <Button
            type="button"
            size="sm"
            onClick={() => loadRoute(selectedWorkerId || undefined, mode, returnToOrigin)}
            disabled={loading}
            className="h-9 text-xs gap-1.5 bg-[#3468A1] hover:bg-[#2a5483] text-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Optimize Route
          </Button>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <Card className="border-[#E5E2D9] bg-white p-8 text-center text-xs text-slate-500">
          Optimizing multi-stop visiting sequence...
        </Card>
      ) : !route || route.stops.length === 0 ? (
        <Card className="border-dashed border-[#E5E2D9] bg-[#F9F8F6]">
          <CardContent className="p-8 text-center space-y-2 text-xs text-slate-600">
            <Route className="h-6 w-6 mx-auto text-[#3468A1]" />
            <div className="font-semibold text-[#131E20]">No GPS-Tagged Active Stops for Selected Worker</div>
            <p>Assign geotagged complaints to this field worker to visualize and optimize their visiting sequence.</p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Card className="border-[#E5E2D9] bg-white">
              <CardContent className="p-3.5">
                <span className="text-[11px] text-slate-500 block">Optimized Distance</span>
                <strong className="text-xl font-bold text-[#3468A1] tabular-nums">{route.totalDistanceKm} km</strong>
                <span className="text-[10px] text-emerald-700 block">
                  Saved {route.distanceSavedKm ?? 0} km ({route.distanceReductionPct ?? 0}% vs input)
                </span>
              </CardContent>
            </Card>
            <Card className="border-[#E5E2D9] bg-white">
              <CardContent className="p-3.5">
                <span className="text-[11px] text-slate-500 block">Est. Travel Time</span>
                <strong className="text-xl font-bold text-[#0D6E6E] tabular-nums">
                  {route.estimatedTotalMinutes} min
                </strong>
                <span className="text-[10px] text-slate-500 block">
                  vs {route.baselineMinutes ?? 0} min input order
                </span>
              </CardContent>
            </Card>
            <Card className="border-[#E5E2D9] bg-white">
              <CardContent className="p-3.5">
                <span className="text-[11px] text-slate-500 block">Mapped Stops</span>
                <strong className="text-xl font-bold text-[#131E20] tabular-nums">{route.stops.length}</strong>
                <span className="text-[10px] text-slate-500 block">
                  {route.unmappedStops.length} without GPS
                </span>
              </CardContent>
            </Card>
            <Card className="border-[#E5E2D9] bg-white">
              <CardContent className="p-3.5">
                <span className="text-[11px] text-slate-500 block">Routing Solver</span>
                <strong className="text-xs font-mono font-bold text-[#131E20] block mt-1 truncate">
                  {route.solverBackend}
                </strong>
                <span className="text-[10px] text-slate-500 block">{route.inferenceMs ?? 0} ms</span>
              </CardContent>
            </Card>
          </div>

          <Card className="border-[#E5E2D9] bg-white shadow-xs">
            <CardHeader className="pb-2 flex flex-row flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-bold text-[#131E20]">Interactive Route Map (Leaflet / OSM)</CardTitle>
                <CardDescription className="text-xs">
                  Numbered markers reflect the recommended visiting order.
                </CardDescription>
              </div>
              {route.googleMapsUrl && (
                <a
                  href={route.googleMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#3468A1] hover:underline"
                >
                  <Navigation className="h-3.5 w-3.5" />
                  Open in Google Maps
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </CardHeader>
            <CardContent className="p-4 pt-1">
              <RouteMap
                origin={route.origin}
                stops={route.stops}
                returnToOrigin={route.returnToOrigin}
                detailRoutePrefix={detailRoutePrefix}
                className="h-[360px] w-full rounded-xl overflow-hidden border border-[#E5E2D9]"
              />
            </CardContent>
          </Card>

          <Card className="border-[#E5E2D9] bg-white shadow-xs">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-bold text-[#131E20]">Recommended Visiting Sequence</CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-0 space-y-2">
              {route.stops.map((stop) => (
                <div
                  key={stop.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5E2D9] px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="h-6 w-6 rounded-full bg-[#3468A1] text-white font-bold flex items-center justify-center shrink-0">
                      {stop.sequence}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Link
                          href={`${detailRoutePrefix}/${stop.id}`}
                          className="font-mono font-bold text-[#3468A1] hover:underline"
                        >
                          {stop.ticketId}
                        </Link>
                        <Badge variant="outline" className="text-[10px]">
                          {stop.priority || 'MEDIUM'}
                        </Badge>
                        {stop.groupedWithPrevious && (
                          <Badge className="bg-teal-50 text-teal-800 border-teal-200 border text-[9px]">
                            Grouped (≤650m)
                          </Badge>
                        )}
                        <span className="font-medium text-[#131E20] truncate">{stop.titleEn || stop.title}</span>
                      </div>
                      {stop.address && (
                        <p className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5 truncate">
                          <MapPin className="h-3 w-3 shrink-0" />
                          {stop.address}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="font-mono text-[11px] text-slate-600 text-right">
                    <div>+{stop.legDistanceKm} km (total {stop.cumulativeDistanceKm} km)</div>
                    <div>~{stop.estimatedTravelMinutes} min</div>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

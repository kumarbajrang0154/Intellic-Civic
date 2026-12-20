'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookmarkCheck,
  Compass,
  Filter,
  Flame,
  Layers,
  MapPin,
  RefreshCw,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { toast } from 'sonner';
import { ComplaintsMap } from '@/components/complaints-map';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { GeoIntelligenceServiceResult } from '@/services/geo-intelligence-service';

interface GeoIntelligenceDashboardProps {
  detailRoutePrefix?: string;
}

function trendBadgeClass(trend: 'EMERGING' | 'PERSISTENT' | 'COOLING'): string {
  switch (trend) {
    case 'EMERGING':
      return 'bg-rose-100 text-rose-800 border-rose-200';
    case 'COOLING':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    default:
      return 'bg-amber-100 text-amber-800 border-amber-200';
  }
}

export function GeoIntelligenceDashboard({
  detailRoutePrefix = '/admin/complaints',
}: GeoIntelligenceDashboardProps) {
  const [lookbackDays, setLookbackDays] = useState<number>(30);
  const [epsMeters, setEpsMeters] = useState<number>(450);
  const [minSamples, setMinSamples] = useState<number>(3);
  const [departmentId, setDepartmentId] = useState<string>('');
  const [categoryId, setCategoryId] = useState<string>('');
  const [status, setStatus] = useState<string>('');
  const [priority, setPriority] = useState<string>('');
  const [ward, setWard] = useState<string>('');

  const [report, setReport] = useState<GeoIntelligenceServiceResult | null>(null);
  const [selectedHotspotId, setSelectedHotspotId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [savingSnapshot, setSavingSnapshot] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const buildPayload = useCallback(
    () => ({
      lookbackDays,
      epsMeters,
      minSamples,
      ...(departmentId ? { departmentId } : {}),
      ...(categoryId ? { categoryId } : {}),
      ...(status ? { status } : {}),
      ...(priority ? { priority } : {}),
      ...(ward ? { ward } : {}),
    }),
    [lookbackDays, epsMeters, minSamples, departmentId, categoryId, status, priority, ward],
  );

  const loadAnalysis = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams();
      qs.set('lookbackDays', String(lookbackDays));
      qs.set('epsMeters', String(epsMeters));
      qs.set('minSamples', String(minSamples));
      if (departmentId) qs.set('departmentId', departmentId);
      if (categoryId) qs.set('categoryId', categoryId);
      if (status) qs.set('status', status);
      if (priority) qs.set('priority', priority);
      if (ward) qs.set('ward', ward);

      const res = await fetch(`/api/admin/gis/intelligence?${qs.toString()}`, {
        headers: { 'x-handled-inline': 'true' },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        setErrorMsg(json.error || json.message || 'Unable to load geospatial cluster analysis.');
        return;
      }
      setReport(json as GeoIntelligenceServiceResult);
      setSelectedHotspotId((prev) =>
        prev && (json.hotspots || []).some((h: { clusterId: string }) => h.clusterId === prev)
          ? prev
          : json.hotspots?.[0]?.clusterId ?? null,
      );
    } catch {
      setErrorMsg('Network error while contacting the geospatial intelligence endpoint.');
    } finally {
      setLoading(false);
    }
  }, [lookbackDays, epsMeters, minSamples, departmentId, categoryId, status, priority, ward]);

  useEffect(() => {
    loadAnalysis();
  }, [loadAnalysis]);

  async function handleSaveSnapshot() {
    if (!report || report.hotspots.length === 0) {
      toast.info('Detect at least one cluster hotspot before saving a snapshot.');
      return;
    }
    setSavingSnapshot(true);
    try {
      const res = await fetch('/api/admin/gis/intelligence', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-handled-inline': 'true',
        },
        body: JSON.stringify(buildPayload()),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        toast.error(json.error || 'Failed to persist geospatial hotspot snapshot.');
        return;
      }
      setReport(json as GeoIntelligenceServiceResult);
      toast.success(`Saved hotspot snapshot (${json.savedRunKey || 'DBSCAN'}) to audit log.`);
    } catch {
      toast.error('Failed to save geospatial snapshot.');
    } finally {
      setSavingSnapshot(false);
    }
  }

  const maxBucketTotal = useMemo(() => {
    if (!report?.temporalBuckets?.length) return 1;
    return Math.max(1, ...report.temporalBuckets.map((b) => b.totalCount));
  }, [report]);

  const metrics = report?.metrics;
  const hotspots = report?.hotspots ?? [];
  const wards = report?.wards ?? [];
  const temporalBuckets = report?.temporalBuckets ?? [];
  const recentSnapshots = report?.recentSnapshots ?? [];

  return (
    <div className="space-y-6">
      {/* Parameter & Scope Controls */}
      <Card className="border-[#E5E2D9] bg-[#F9F8F6] shadow-xs">
        <CardContent className="pt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#131E20]">
              <Filter className="h-4 w-4 text-[#3468A1]" aria-hidden="true" />
              <span>DBSCAN Haversine Clustering & Scope Filters</span>
              {report?.filters.departmentLocked && (
                <Badge className="bg-blue-50 text-[#3468A1] border border-blue-200 text-[11px]">
                  Scoped to Your Department
                </Badge>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={loadAnalysis}
                disabled={loading}
                className="gap-1.5"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Recompute
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleSaveSnapshot}
                disabled={loading || savingSnapshot || hotspots.length === 0}
                className="gap-1.5 bg-[#3468A1] hover:bg-[#2a5483] text-white"
              >
                <BookmarkCheck className="h-3.5 w-3.5" />
                {savingSnapshot ? 'Saving...' : 'Save Snapshot'}
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="text-xs font-medium text-[#4A5558] space-y-1">
              <span>Lookback Window</span>
              <select
                aria-label="Lookback Window"
                value={lookbackDays}
                onChange={(e) => setLookbackDays(Number(e.target.value))}
                className="w-full rounded-md border border-[#E5E2D9] bg-white px-2.5 py-1.5 text-sm text-[#131E20] focus:outline-none focus:ring-2 focus:ring-[#3468A1]"
              >
                <option value={7}>Last 7 days</option>
                <option value={14}>Last 14 days</option>
                <option value={30}>Last 30 days</option>
                <option value={60}>Last 60 days</option>
                <option value={90}>Last 90 days</option>
                <option value={180}>Last 180 days</option>
                <option value={365}>Last 365 days</option>
              </select>
            </label>

            <label className="text-xs font-medium text-[#4A5558] space-y-1">
              <span>DBSCAN Radius (eps)</span>
              <select
                aria-label="DBSCAN Radius"
                value={epsMeters}
                onChange={(e) => setEpsMeters(Number(e.target.value))}
                className="w-full rounded-md border border-[#E5E2D9] bg-white px-2.5 py-1.5 text-sm text-[#131E20] focus:outline-none focus:ring-2 focus:ring-[#3468A1]"
              >
                <option value={200}>200 m (Micro-block)</option>
                <option value={350}>350 m (Street cluster)</option>
                <option value={450}>450 m (Recommended)</option>
                <option value={750}>750 m (Sector cluster)</option>
                <option value={1200}>1,200 m (Corridor)</option>
              </select>
            </label>

            <label className="text-xs font-medium text-[#4A5558] space-y-1">
              <span>Min Cluster Size</span>
              <select
                aria-label="Minimum Cluster Size"
                value={minSamples}
                onChange={(e) => setMinSamples(Number(e.target.value))}
                className="w-full rounded-md border border-[#E5E2D9] bg-white px-2.5 py-1.5 text-sm text-[#131E20] focus:outline-none focus:ring-2 focus:ring-[#3468A1]"
              >
                <option value={2}>2 complaints</option>
                <option value={3}>3 complaints (Default)</option>
                <option value={4}>4 complaints</option>
                <option value={5}>5 complaints</option>
                <option value={8}>8 complaints</option>
              </select>
            </label>

            <label className="text-xs font-medium text-[#4A5558] space-y-1">
              <span>Ward / Zone</span>
              <select
                aria-label="Ward Filter"
                value={ward}
                onChange={(e) => setWard(e.target.value)}
                className="w-full rounded-md border border-[#E5E2D9] bg-white px-2.5 py-1.5 text-sm text-[#131E20] focus:outline-none focus:ring-2 focus:ring-[#3468A1]"
              >
                <option value="">All Wards / Zones</option>
                {(report?.filters.wards ?? []).map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-medium text-[#4A5558] space-y-1">
              <span>Department</span>
              <select
                aria-label="Department Filter"
                value={departmentId}
                disabled={report?.filters.departmentLocked}
                onChange={(e) => {
                  setDepartmentId(e.target.value);
                  setCategoryId('');
                }}
                className="w-full rounded-md border border-[#E5E2D9] bg-white px-2.5 py-1.5 text-sm text-[#131E20] disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-[#3468A1]"
              >
                <option value="">All Departments</option>
                {(report?.filters.departments ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-medium text-[#4A5558] space-y-1">
              <span>Category</span>
              <select
                aria-label="Category Filter"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full rounded-md border border-[#E5E2D9] bg-white px-2.5 py-1.5 text-sm text-[#131E20] focus:outline-none focus:ring-2 focus:ring-[#3468A1]"
              >
                <option value="">All Categories</option>
                {(report?.filters.categories ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-medium text-[#4A5558] space-y-1">
              <span>Status</span>
              <select
                aria-label="Status Filter"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full rounded-md border border-[#E5E2D9] bg-white px-2.5 py-1.5 text-sm text-[#131E20] focus:outline-none focus:ring-2 focus:ring-[#3468A1]"
              >
                <option value="">All Statuses</option>
                <option value="SUBMITTED">Submitted</option>
                <option value="UNDER_REVIEW">Under Review</option>
                <option value="ASSIGNED">Assigned</option>
                <option value="IN_PROGRESS">In Progress</option>
                <option value="RESOLVED">Resolved</option>
                <option value="CLOSED">Closed</option>
              </select>
            </label>

            <label className="text-xs font-medium text-[#4A5558] space-y-1">
              <span>Priority</span>
              <select
                aria-label="Priority Filter"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full rounded-md border border-[#E5E2D9] bg-white px-2.5 py-1.5 text-sm text-[#131E20] focus:outline-none focus:ring-2 focus:ring-[#3468A1]"
              >
                <option value="">All Priorities</option>
                <option value="CRITICAL">Critical</option>
                <option value="HIGH">High</option>
                <option value="MEDIUM">Medium</option>
                <option value="LOW">Low</option>
              </select>
            </label>
          </div>
        </CardContent>
      </Card>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 flex items-center gap-2"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-[#E5E2D9]">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Geotagged Complaints</span>
              <MapPin className="h-4 w-4 text-[#3468A1]" />
            </CardDescription>
            <CardTitle className="text-2xl font-bold text-[#131E20] tabular-nums">
              {metrics?.totalGeotagged ?? 0}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-[#4A5558]">
            {metrics?.clusteredCount ?? 0} in hotspots · {metrics?.noiseCount ?? 0} isolated ({metrics?.noiseRatioPct ?? 0}%)
          </CardContent>
        </Card>

        <Card className="border-[#E5E2D9]">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>DBSCAN Civic Hotspots</span>
              <Flame className="h-4 w-4 text-[#DC2626]" />
            </CardDescription>
            <CardTitle className="text-2xl font-bold text-[#131E20] tabular-nums">
              {metrics?.hotspotCount ?? 0}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-[#4A5558]">
            {metrics?.emergingHotspots ?? 0} emerging · {metrics?.persistentHotspots ?? 0} persistent ·{' '}
            {metrics?.coolingHotspots ?? 0} cooling
          </CardContent>
        </Card>

        <Card className="border-[#E5E2D9]">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Haversine Cluster Quality</span>
              <Activity className="h-4 w-4 text-[#3B8F68]" />
            </CardDescription>
            <CardTitle className="text-2xl font-bold text-[#131E20] tabular-nums">
              {metrics?.silhouetteScore !== null && metrics?.silhouetteScore !== undefined
                ? metrics.silhouetteScore.toFixed(3)
                : 'N/A'}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-[#4A5558]">
            Silhouette [-1..1]{' '}
            {metrics?.daviesBouldinScore !== null && metrics?.daviesBouldinScore !== undefined
              ? `· DBI ${metrics.daviesBouldinScore.toFixed(3)}`
              : '· Mean density ' + (metrics?.averageDensityPerSqKm ?? 0) + '/km²'}
          </CardContent>
        </Card>

        <Card className="border-[#E5E2D9]">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Clustering Engine</span>
              <Compass className="h-4 w-4 text-[#3468A1]" />
            </CardDescription>
            <CardTitle className="text-sm font-semibold text-[#131E20] truncate">
              {report?.geoBackend === 'python_dbscan_haversine'
                ? 'Python DBSCAN (Haversine)'
                : 'TS DBSCAN Fallback'}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-[#4A5558]">
            {report?.modelVersion || 'dbscan'} · {report?.inferenceMs ?? 0}ms
          </CardContent>
        </Card>
      </div>

      {/* Quality & Algorithm Note */}
      {metrics?.qualityNote && (
        <div className="rounded-lg border border-[#E5E2D9] bg-[#F2EFE6] px-4 py-2.5 text-xs text-[#131E20] flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Cluster Evaluation:</strong> {metrics.qualityNote}
          </span>
          <span className="font-mono text-[11px] text-[#4A5558]">
            eps={report?.parameters.epsMeters}m · minSamples={report?.parameters.minSamples} · window={report?.parameters.lookbackDays}d
          </span>
        </div>
      )}

      {/* Map + Ranked Hotspot Explorer */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <Card className="xl:col-span-7 border-[#E5E2D9]">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <Layers className="h-4 w-4 text-[#3468A1]" />
              Interactive Multi-Layer Civic Map
            </CardTitle>
            <CardDescription>
              Switch between Pins, Density Heatmap, DBSCAN Convex-Hull Hotspots, or All Layers combined.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ComplaintsMap
              complaints={report?.complaints ?? []}
              hotspots={hotspots}
              selectedHotspotId={selectedHotspotId}
              onSelectHotspot={setSelectedHotspotId}
              detailRoutePrefix={detailRoutePrefix}
              initialViewMode="all"
              showLayerToggle={true}
              className="h-[480px] w-full rounded-xl border border-[#E5E2D9]"
            />
          </CardContent>
        </Card>

        <Card className="xl:col-span-5 border-[#E5E2D9]">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold flex items-center justify-between gap-2">
              <span>Detected Civic Hotspots ({hotspots.length})</span>
              {selectedHotspotId && (
                <button
                  type="button"
                  onClick={() => setSelectedHotspotId(null)}
                  className="text-xs font-medium text-[#3468A1] hover:underline"
                >
                  Clear focus
                </button>
              )}
            </CardTitle>
            <CardDescription>
              Ranked by severity-weighted spatial density, unresolved ratio, and temporal emergence.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 max-h-[480px] overflow-y-auto pr-1">
            {hotspots.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#E5E2D9] p-6 text-center text-sm text-[#4A5558]">
                No DBSCAN hotspots formed under the active filters (`eps={epsMeters}m`, `minSamples={minSamples}`).
              </div>
            ) : (
              hotspots.map((hs) => {
                const isSelected = hs.clusterId === selectedHotspotId;
                return (
                  <button
                    key={hs.clusterId}
                    type="button"
                    onClick={() => setSelectedHotspotId(hs.clusterId)}
                    className={`w-full text-left rounded-xl border p-3.5 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3468A1] ${
                      isSelected
                        ? 'border-[#3468A1] bg-blue-50/40 shadow-xs'
                        : 'border-[#E5E2D9] bg-white hover:bg-[#F9F8F6]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#3468A1] bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded">
                          {hs.clusterId}
                        </span>
                        <span className="text-sm font-semibold text-[#131E20] line-clamp-1">
                          {hs.label}
                        </span>
                      </div>
                      <Badge className={`text-[10px] border ${trendBadgeClass(hs.trendDirection)}`}>
                        {hs.trendDirection === 'EMERGING' ? (
                          <TrendingUp className="h-3 w-3 mr-1 inline" />
                        ) : hs.trendDirection === 'COOLING' ? (
                          <TrendingDown className="h-3 w-3 mr-1 inline" />
                        ) : null}
                        {hs.trendDirection} ({hs.growthPct >= 0 ? '+' : ''}
                        {hs.growthPct.toFixed(0)}%)
                      </Badge>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-xs text-[#4A5558] mb-2">
                      <div>
                        Intensity: <strong className="text-[#131E20]">{hs.intensityScore.toFixed(1)}</strong>
                      </div>
                      <div>
                        Tickets: <strong className="text-[#131E20]">{hs.complaintCount}</strong> ({hs.unresolvedCount} open)
                      </div>
                      <div>
                        Radius: <strong className="text-[#131E20]">{Math.round(hs.radiusMeters)}m</strong>
                      </div>
                    </div>

                    <ul className="space-y-1 text-[11px] text-[#4A5558]">
                      {hs.reasons.slice(0, 2).map((reason, rIdx) => (
                        <li key={rIdx} className="leading-snug">
                          • {reason}
                        </li>
                      ))}
                    </ul>
                  </button>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>

      {/* Spatial-Temporal Trend Chart & Ward Problem Breakdown */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <Card className="xl:col-span-5 border-[#E5E2D9]">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">Spatial-Temporal Trend Timeline</CardTitle>
            <CardDescription>
              Total geotagged intake vs. hotspot-clustered complaints across sub-windows ({lookbackDays}d).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {temporalBuckets.length === 0 ? (
              <div className="text-sm text-[#4A5558] py-8 text-center">No temporal intervals available.</div>
            ) : (
              <>
                <div className="w-full overflow-x-auto">
                  <svg
                    role="img"
                    aria-label="Spatial-temporal complaint and hotspot distribution chart"
                    viewBox="0 0 560 200"
                    className="w-full h-48"
                  >
                    {[0, 0.5, 1].map((ratio) => {
                      const y = 165 - ratio * 135;
                      const val = Math.round(maxBucketTotal * ratio);
                      return (
                        <g key={ratio}>
                          <line x1="36" y1={y} x2="548" y2={y} stroke="#E5E2D9" strokeDasharray="3 3" />
                          <text x="28" y={y + 4} textAnchor="end" fontSize="10" fill="#64748b">
                            {val}
                          </text>
                        </g>
                      );
                    })}
                    {temporalBuckets.map((bucket, idx) => {
                      const slotW = 500 / temporalBuckets.length;
                      const x0 = 42 + idx * slotW;
                      const barW = Math.max(6, Math.min(20, slotW * 0.32));
                      const totalH = (bucket.totalCount / maxBucketTotal) * 135;
                      const clusterH = (bucket.hotspotCount / maxBucketTotal) * 135;
                      const shortLabel = bucket.label.split('–')[0];
                      return (
                        <g key={bucket.label}>
                          <title>
                            {bucket.label}: {bucket.totalCount} total, {bucket.hotspotCount} clustered,{' '}
                            {bucket.unresolvedCount} open
                          </title>
                          <rect
                            x={x0 + slotW / 2 - barW - 1}
                            y={165 - totalH}
                            width={barW}
                            height={Math.max(2, totalH)}
                            rx={3}
                            fill="#3468A1"
                          />
                          <rect
                            x={x0 + slotW / 2 + 1}
                            y={165 - clusterH}
                            width={barW}
                            height={Math.max(bucket.hotspotCount > 0 ? 2 : 0, clusterH)}
                            rx={3}
                            fill="#D98E2B"
                          />
                          <text
                            x={x0 + slotW / 2}
                            y={184}
                            textAnchor="middle"
                            fontSize="9"
                            fill="#4A5558"
                          >
                            {shortLabel}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs text-[#4A5558]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-xs bg-[#3468A1]" />
                    All Geotagged Complaints
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-xs bg-[#D98E2B]" />
                    Clustered inside Hotspots
                  </span>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="xl:col-span-7 border-[#E5E2D9]">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">
              Ward-Level Spatial Problem Analysis ({wards.length})
            </CardTitle>
            <CardDescription>
              Measures hotspot concentration (% inside clusters), spatial dispersion radius (meters), and half-window growth.
            </CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            {wards.length === 0 ? (
              <div className="text-sm text-[#4A5558] py-8 text-center">No ward coordinates in current scope.</div>
            ) : (
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E2D9] text-[#4A5558] uppercase tracking-wider text-[11px]">
                    <th className="py-2 pr-3 font-semibold">Ward / Zone</th>
                    <th className="py-2 px-2 font-semibold text-right">Tickets</th>
                    <th className="py-2 px-2 font-semibold text-right">Clustered %</th>
                    <th className="py-2 px-2 font-semibold text-right">Mean Spread</th>
                    <th className="py-2 px-2 font-semibold text-right">Half-Window</th>
                    <th className="py-2 pl-2 font-semibold">Primary Issue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E2D9]/70">
                  {wards.slice(0, 12).map((w) => {
                    const activeWard = ward.toLowerCase() === w.ward.toLowerCase();
                    return (
                      <tr key={w.ward} className="hover:bg-[#F9F8F6]">
                        <td className="py-2.5 pr-3 font-medium text-[#131E20]">
                          <button
                            type="button"
                            onClick={() => setWard(activeWard ? '' : w.ward)}
                            className="text-left hover:text-[#3468A1] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#3468A1]"
                          >
                            {w.ward}
                          </button>
                          {w.hotspotCount > 0 && (
                            <span className="ml-1.5 text-[10px] font-mono text-[#3468A1]">
                              ({w.hotspotIds.join(', ')})
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right tabular-nums font-medium">
                          {w.complaintCount}
                          <span className="text-[#4A5558] font-normal"> ({w.unresolvedCount} open)</span>
                        </td>
                        <td className="py-2.5 px-2 text-right tabular-nums">
                          {w.clusteredPct.toFixed(0)}%
                        </td>
                        <td className="py-2.5 px-2 text-right tabular-nums">
                          {Math.round(w.spatialSpreadMeters)}m
                        </td>
                        <td
                          className={`py-2.5 px-2 text-right tabular-nums font-medium ${
                            w.growthPct >= 25
                              ? 'text-rose-700'
                              : w.growthPct <= -20
                              ? 'text-emerald-700'
                              : 'text-[#131E20]'
                          }`}
                        >
                          {w.growthPct >= 0 ? '+' : ''}
                          {w.growthPct.toFixed(0)}%
                        </td>
                        <td className="py-2.5 pl-2 text-[#4A5558]">
                          <div className="font-medium text-[#131E20] truncate max-w-[165px]">
                            {w.dominantCategory}
                          </div>
                          <div className="text-[11px] truncate max-w-[165px]">{w.dominantDepartment}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Saved Geo Snapshot History */}
      {recentSnapshots.length > 0 && (
        <Card className="border-[#E5E2D9]">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">Saved Geo-Hotspot Audit Snapshots</CardTitle>
            <CardDescription>
              Historical persisted DBSCAN scan records (`geo_hotspot_snapshots`) for governance comparison.
            </CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E5E2D9] text-[#4A5558] text-[11px] uppercase">
                  <th className="py-2 pr-3 font-semibold">Run Key</th>
                  <th className="py-2 px-2 font-semibold">Rank · Hotspot</th>
                  <th className="py-2 px-2 font-semibold">Params</th>
                  <th className="py-2 px-2 font-semibold text-right">Tickets</th>
                  <th className="py-2 px-2 font-semibold text-right">Intensity</th>
                  <th className="py-2 px-2 font-semibold">Trend</th>
                  <th className="py-2 pl-2 font-semibold text-right">Silhouette</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E2D9]/60">
                {recentSnapshots.slice(0, 8).map((snap) => (
                  <tr key={snap.id}>
                    <td className="py-2 pr-3 font-mono text-[11px] text-[#4A5558]">{snap.runKey}</td>
                    <td className="py-2 px-2 font-medium text-[#131E20]">
                      #{snap.clusterRank} · {snap.label}
                    </td>
                    <td className="py-2 px-2 font-mono text-[11px] text-[#4A5558]">
                      eps={snap.epsMeters}m / min={snap.minSamples} / {snap.lookbackDays}d
                    </td>
                    <td className="py-2 px-2 text-right tabular-nums">{snap.complaintCount}</td>
                    <td className="py-2 px-2 text-right tabular-nums font-medium">
                      {snap.intensityScore.toFixed(1)}
                    </td>
                    <td className="py-2 px-2">{snap.trendDirection}</td>
                    <td className="py-2 pl-2 text-right tabular-nums">
                      {snap.silhouetteScore !== null ? snap.silhouetteScore.toFixed(3) : 'N/A'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

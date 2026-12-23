'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  ExternalLink,
  Inbox,
  Info,
  MapPin,
  RefreshCw,
  Repeat,
  Scale,
  ShieldCheck,
  Star,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import type {
  DepartmentGovernanceRow,
  GovernanceIndexComponent,
  GovernanceIntelligenceReport,
  GovernanceTier,
  WardGovernanceRow,
} from '@/services/governance-intelligence-service';

function getDefaultDates(days = 29) {
  const end = new Date();
  const start = new Date(end.getTime() - days * 24 * 60 * 60 * 1000);
  return {
    from: start.toISOString().slice(0, 10),
    to: end.toISOString().slice(0, 10),
  };
}

function tierBadgeVariant(
  tier: GovernanceTier,
): 'success' | 'warning' | 'destructive' | 'outline' {
  switch (tier) {
    case 'EXEMPLARY':
    case 'STRONG':
      return 'success';
    case 'NEEDS_ATTENTION':
      return 'warning';
    case 'CRITICAL':
      return 'destructive';
    default:
      return 'outline';
  }
}

function tierLabel(tier: GovernanceTier): string {
  switch (tier) {
    case 'EXEMPLARY':
      return 'Exemplary';
    case 'STRONG':
      return 'Strong';
    case 'NEEDS_ATTENTION':
      return 'Needs Attention';
    case 'CRITICAL':
      return 'Critical';
    default:
      return 'Insufficient Data';
  }
}

function formatScoreBarColor(score: number | null): string {
  if (score === null) return '#C8C4B8';
  if (score >= 80) return '#3B8F68';
  if (score >= 65) return '#3468A1';
  if (score >= 50) return '#D98E2B';
  return '#DC2626';
}

function IndexBreakdownList({ components }: { components: GovernanceIndexComponent[] }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-2.5">
      {components.map((c) => {
        const pct =
          c.included && c.effectiveWeight > 0
            ? Math.max(0, Math.min(100, (c.contributionPoints / c.effectiveWeight) * 100))
            : 0;
        return (
          <div
            key={c.key}
            className="rounded-xl border border-[#E5E2D9] bg-white p-3 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-[#131E20] truncate">{c.label}</span>
              <span className="text-[11px] font-mono text-[#6E6B64]">
                {c.included ? `${c.contributionPoints.toFixed(1)}/${c.effectiveWeight.toFixed(0)}` : 'N/A'}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-[#F2EFE6] overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${c.included ? pct : 0}%`,
                  backgroundColor: c.included ? '#3468A1' : '#C8C4B8',
                }}
              />
            </div>
            <div className="text-[11px] text-[#6E6B64]">
              {c.included && c.rawValue !== null ? `${c.rawValue} ${c.rawUnit}` : 'Excluded (no data)'}
            </div>
            <div className="text-[10px] text-[#6E6B64]/80 font-mono leading-snug">{c.formula}</div>
          </div>
        );
      })}
    </div>
  );
}

function HorizontalIndexChart({
  items,
}: {
  items: Array<{ id: string; label: string; score: number | null; total: number }>;
}) {
  const top = items.slice(0, 8);
  if (top.length === 0) return null;

  return (
    <div className="space-y-3" role="img" aria-label="Explainable governance index comparison chart">
      {top.map((item) => {
        const width = item.score === null ? 0 : Math.max(2, Math.min(100, item.score));
        return (
          <div key={item.id} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#131E20] truncate max-w-[60%]">
                {item.label}
              </span>
              <span className="font-mono text-[#6E6B64] shrink-0">
                {item.score !== null ? `${item.score.toFixed(1)} / 100` : 'No data'} ({item.total} cases)
              </span>
            </div>
            <div className="h-3 w-full rounded-full bg-[#F2EFE6] overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${width}%`,
                  backgroundColor: formatScoreBarColor(item.score),
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TrendSvgChart({ trend }: { trend: GovernanceIntelligenceReport['trend'] }) {
  if (trend.length === 0) {
    return (
      <p className="text-xs text-[#6E6B64] py-6 text-center">
        No time-series complaint buckets fall in this date window.
      </p>
    );
  }

  const maxVal = Math.max(1, ...trend.flatMap((t) => [t.created, t.resolved, t.slaBreached]));
  const chartHeight = 140;
  const chartWidth = Math.max(360, trend.length * 72);
  const slotWidth = chartWidth / trend.length;

  return (
    <div className="overflow-x-auto">
      <svg
        viewBox={`0 0 ${chartWidth} ${chartHeight + 36}`}
        className="w-full min-w-[340px] h-44"
        role="img"
        aria-label="Complaints created, resolved, and SLA breached over time"
      >
        {[0, 0.5, 1].map((frac) => {
          const y = chartHeight - frac * (chartHeight - 16);
          return (
            <line
              key={frac}
              x1={0}
              x2={chartWidth}
              y1={y}
              y2={y}
              stroke="#E5E2D9"
              strokeDasharray="3 3"
            />
          );
        })}
        {trend.map((pt, idx) => {
          const baseX = idx * slotWidth + slotWidth * 0.16;
          const barW = Math.min(18, slotWidth * 0.2);
          const scale = (v: number) => (v / maxVal) * (chartHeight - 20);
          const hCreated = scale(pt.created);
          const hResolved = scale(pt.resolved);
          const hBreached = scale(pt.slaBreached);
          return (
            <g key={pt.bucket}>
              <rect
                x={baseX}
                y={chartHeight - hCreated}
                width={barW}
                height={Math.max(1, hCreated)}
                rx={3}
                fill="#3468A1"
              >
                <title>{`${pt.bucket}: ${pt.created} created`}</title>
              </rect>
              <rect
                x={baseX + barW + 3}
                y={chartHeight - hResolved}
                width={barW}
                height={Math.max(1, hResolved)}
                rx={3}
                fill="#3B8F68"
              >
                <title>{`${pt.bucket}: ${pt.resolved} resolved`}</title>
              </rect>
              <rect
                x={baseX + (barW + 3) * 2}
                y={chartHeight - hBreached}
                width={barW}
                height={Math.max(1, hBreached)}
                rx={3}
                fill="#DC2626"
              >
                <title>{`${pt.bucket}: ${pt.slaBreached} SLA breached`}</title>
              </rect>
              <text
                x={idx * slotWidth + slotWidth / 2}
                y={chartHeight + 18}
                textAnchor="middle"
                fontSize={10}
                fill="#6E6B64"
              >
                {pt.bucket}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#6E6B64] pt-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-[#3468A1]" aria-hidden="true" />
          Created
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-[#3B8F68]" aria-hidden="true" />
          Resolved
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-[#DC2626]" aria-hidden="true" />
          SLA Breached
        </span>
      </div>
    </div>
  );
}

export function GovernanceIntelligenceDashboard({
  departmentLockedLabel,
}: {
  departmentLockedLabel?: string;
}) {
  const defaults = React.useMemo(() => getDefaultDates(29), []);
  const [fromDate, setFromDate] = React.useState(defaults.from);
  const [toDate, setToDate] = React.useState(defaults.to);
  const [departmentFilter, setDepartmentFilter] = React.useState('');
  const [wardFilter, setWardFilter] = React.useState('');
  const [activeTab, setActiveTab] = React.useState<'departments' | 'wards'>('departments');
  const [expandedKey, setExpandedKey] = React.useState<string | null>(null);
  const [showGlossary, setShowGlossary] = React.useState(false);

  const [report, setReport] = React.useState<GovernanceIntelligenceReport | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const loadData = React.useCallback(
    async (opts?: { from?: string; to?: string; departmentId?: string; ward?: string }) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        const f = opts?.from ?? fromDate;
        const t = opts?.to ?? toDate;
        const d = opts?.departmentId !== undefined ? opts.departmentId : departmentFilter;
        const w = opts?.ward !== undefined ? opts.ward : wardFilter;
        if (f) params.set('from', f);
        if (t) params.set('to', t);
        if (d) params.set('departmentId', d);
        if (w) params.set('ward', w);

        const res = await fetch(`/api/admin/governance/intelligence?${params.toString()}`, {
          headers: { 'x-handled-inline': 'true' },
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.data) {
          throw new Error(json?.error || 'Unable to load governance intelligence metrics.');
        }
        setReport(json.data);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load governance intelligence metrics.',
        );
      } finally {
        setLoading(false);
      }
    },
    [fromDate, toDate, departmentFilter, wardFilter],
  );

  React.useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleApply = (e: React.FormEvent) => {
    e.preventDefault();
    loadData({ from: fromDate, to: toDate, departmentId: departmentFilter, ward: wardFilter });
  };

  const handleQuickRange = (days: number) => {
    const r = getDefaultDates(days);
    setFromDate(r.from);
    setToDate(r.to);
    loadData({ from: r.from, to: r.to, departmentId: departmentFilter, ward: wardFilter });
  };

  const handleExportCsv = (view: 'departments' | 'wards') => {
    const params = new URLSearchParams();
    if (fromDate) params.set('from', fromDate);
    if (toDate) params.set('to', toDate);
    if (departmentFilter) params.set('departmentId', departmentFilter);
    if (wardFilter) params.set('ward', wardFilter);
    params.set('view', view);
    params.set('format', 'csv');
    window.location.href = `/api/admin/governance/intelligence?${params.toString()}`;
  };

  const renderRowDetail = (row: DepartmentGovernanceRow | WardGovernanceRow, label: string) => (
    <div className="bg-[#F2EFE6]/60 border border-[#E5E2D9] rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-bold text-[#131E20]">
          Explainable Governance Index Breakdown — {label}
        </div>
        <div className="text-[11px] text-[#6E6B64]">
          Sample: {row.dataQuality} ({row.totalComplaints} cases) · P90:{' '}
          {row.p90ResolutionHours !== null ? `${row.p90ResolutionHours}h` : 'N/A'} · Complexity
          Load: {row.complexityWeightedLoad} pts
        </div>
      </div>
      <IndexBreakdownList components={row.indexComponents} />
      {row.fairnessNotes.length > 0 && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900 space-y-1">
          <div className="font-bold flex items-center gap-1.5">
            <Scale className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Fairness & Context Notes
          </div>
          <ul className="list-disc pl-5 space-y-0.5">
            {row.fairnessNotes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );

  const isEmpty = Boolean(report && report.summary.totalComplaints === 0);

  return (
    <div className="space-y-6">
      {/* Controls */}
      <Card>
        <CardContent className="pt-6 space-y-4">
          <form
            onSubmit={handleApply}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
          >
            <div className="flex flex-col gap-1">
              <label
                htmlFor="gov-from"
                className="text-xs font-semibold text-[#6E6B64] flex items-center gap-1.5"
              >
                <Calendar className="w-3.5 h-3.5 text-[#3468A1]" aria-hidden="true" />
                From Date (UTC)
              </label>
              <Input
                id="gov-from"
                type="date"
                value={fromDate}
                max={toDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="h-10 rounded-xl border-[#E5E2D9]"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="gov-to"
                className="text-xs font-semibold text-[#6E6B64] flex items-center gap-1.5"
              >
                <Calendar className="w-3.5 h-3.5 text-[#3468A1]" aria-hidden="true" />
                To Date (UTC)
              </label>
              <Input
                id="gov-to"
                type="date"
                value={toDate}
                min={fromDate}
                onChange={(e) => setToDate(e.target.value)}
                className="h-10 rounded-xl border-[#E5E2D9]"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="gov-dept" className="text-xs font-semibold text-[#6E6B64]">
                Department
              </label>
              {departmentLockedLabel ? (
                <div className="h-10 px-3 rounded-xl border border-[#E5E2D9] bg-[#F2EFE6] flex items-center text-xs font-semibold text-[#131E20]">
                  {departmentLockedLabel}
                </div>
              ) : (
                <select
                  id="gov-dept"
                  value={departmentFilter}
                  onChange={(e) => setDepartmentFilter(e.target.value)}
                  className="h-10 px-3 rounded-xl border border-[#E5E2D9] bg-white text-sm text-[#131E20]"
                >
                  <option value="">All Departments</option>
                  {(report?.availableDepartments || []).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="gov-ward" className="text-xs font-semibold text-[#6E6B64]">
                Ward / Zone
              </label>
              <select
                id="gov-ward"
                value={wardFilter}
                onChange={(e) => setWardFilter(e.target.value)}
                className="h-10 px-3 rounded-xl border border-[#E5E2D9] bg-white text-sm text-[#131E20]"
              >
                <option value="">All Wards / Zones</option>
                {(report?.availableWards || []).map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="submit"
                disabled={loading}
                className="h-10 flex-1 bg-[#3468A1] hover:bg-[#2B5687] text-white"
              >
                Apply
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-10 w-10 shrink-0"
                onClick={() => loadData()}
                disabled={loading}
                aria-label="Refresh governance report"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E5E2D9]/70">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold text-[#6E6B64]">Quick Window:</span>
              {[
                { label: 'Last 30d', days: 29 },
                { label: 'Last 90d', days: 89 },
                { label: 'Last 365d', days: 364 },
              ].map((opt) => (
                <Button
                  key={opt.label}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs px-2.5"
                  onClick={() => handleQuickRange(opt.days)}
                  disabled={loading}
                >
                  {opt.label}
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/public/transparency"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#3468A1] hover:underline"
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                Public Dashboard
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </Link>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                onClick={() => handleExportCsv(activeTab)}
                disabled={loading || Boolean(error) || isEmpty}
              >
                <Download className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                Export {activeTab === 'wards' ? 'Wards' : 'Departments'} CSV
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Error State */}
      {error && (
        <Card className="border-rose-200 bg-rose-50" role="alert">
          <CardContent className="pt-6 flex items-center justify-between gap-4">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-bold text-rose-900">Governance Report Unavailable</h2>
                <p className="text-xs text-rose-700 mt-0.5">{error}</p>
              </div>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => loadData()}>
              Retry
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Loading */}
      {loading && !error && (
        <div className="space-y-4" aria-busy="true">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((i) => (
              <Card key={i}>
                <CardContent className="pt-6 space-y-2">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-8 w-20" />
                </CardContent>
              </Card>
            ))}
          </div>
          <Card>
            <CardContent className="pt-6 space-y-3">
              <Skeleton className="h-6 w-60" />
              <Skeleton className="h-28 w-full" />
            </CardContent>
          </Card>
        </div>
      )}

      {/* Empty */}
      {!loading && !error && isEmpty && report && (
        <Card>
          <CardContent className="py-14 flex flex-col items-center text-center">
            <Inbox className="w-10 h-10 text-[#6E6B64] mb-3" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#131E20]">No Complaints in Selected Window</h2>
            <p className="text-sm text-[#6E6B64] mt-1 max-w-md">
              Zero complaints matched {report.range.from} to {report.range.to}. Try expanding to Last 90d or Last 365d.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Populated */}
      {!loading && !error && report && !isEmpty && (
        <>
          {/* KPI Summary Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <Card>
              <CardContent className="pt-5">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#6E6B64]">
                  <span>Governance Index</span>
                  <Scale className="w-4 h-4 text-[#3468A1]" aria-hidden="true" />
                </div>
                <div className="flex items-baseline gap-2 mt-2">
                  <span className="text-3xl font-extrabold text-[#131E20]">
                    {report.summary.governanceIndex !== null
                      ? report.summary.governanceIndex.toFixed(1)
                      : 'N/A'}
                  </span>
                  <span className="text-xs text-[#6E6B64]">/ 100</span>
                </div>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <Badge variant={tierBadgeVariant(report.summary.governanceTier)}>
                    {tierLabel(report.summary.governanceTier)}
                  </Badge>
                  <span className="text-[11px] text-[#6E6B64]">{report.summary.dataQuality}</span>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="pt-5">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#6E6B64]">
                  <span>SLA Compliance</span>
                  <CheckCircle2 className="w-4 h-4 text-[#3B8F68]" aria-hidden="true" />
                </div>
                <div className="text-3xl font-extrabold text-[#3B8F68] mt-2">
                  {report.summary.slaCompliancePct !== null
                    ? `${report.summary.slaCompliancePct}%`
                    : 'N/A'}
                </div>
                <p className="text-xs text-[#6E6B64] mt-1">
                  {report.summary.slaBreachedCount} breached / {report.summary.slaEvaluatedCount} evaluated
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="pt-5">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#6E6B64]">
                  <span>Median Resolution</span>
                  <Clock className="w-4 h-4 text-[#3468A1]" aria-hidden="true" />
                </div>
                <div className="text-3xl font-extrabold text-[#131E20] mt-2">
                  {report.summary.medianResolutionHours !== null
                    ? `${report.summary.medianResolutionHours}h`
                    : 'N/A'}
                </div>
                <p className="text-xs text-[#6E6B64] mt-1">
                  Avg:{' '}
                  {report.summary.avgResolutionHours !== null
                    ? `${report.summary.avgResolutionHours}h`
                    : 'N/A'}{' '}
                  · P90:{' '}
                  {report.summary.p90ResolutionHours !== null
                    ? `${report.summary.p90ResolutionHours}h`
                    : 'N/A'}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="pt-5">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#6E6B64]">
                  <span>Reopened Cases</span>
                  <Repeat className="w-4 h-4 text-[#D98E2B]" aria-hidden="true" />
                </div>
                <div className="text-3xl font-extrabold text-[#D98E2B] mt-2">
                  {report.summary.reopenRatePct}%
                </div>
                <p className="text-xs text-[#6E6B64] mt-1">
                  {report.summary.reopenedCount} of {report.summary.totalComplaints} complaints
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="pt-5">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#6E6B64]">
                  <span>Citizen Satisfaction</span>
                  <Star className="w-4 h-4 text-[#D98E2B]" aria-hidden="true" />
                </div>
                <div className="text-3xl font-extrabold text-[#131E20] mt-2">
                  {report.summary.citizenSatisfactionAvg !== null
                    ? `${report.summary.citizenSatisfactionAvg}`
                    : 'N/A'}
                </div>
                <p className="text-xs text-[#6E6B64] mt-1">
                  {report.summary.feedbackCount > 0
                    ? `/ 5 from ${report.summary.feedbackCount} ratings`
                    : '0 ratings recorded (excluded)'}
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Citywide Index Decomposition */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-[#3468A1]" aria-hidden="true" />
                    Overall Governance Index Decomposition
                  </CardTitle>
                  <CardDescription>
                    Exact additive formula ({report.modelVersion}) across {report.summary.totalComplaints} complaints ({report.summary.resolvedCount} resolved, {report.summary.pendingCount} pending, {report.summary.inProgressCount} in progress, {report.summary.otherCount} rejected/duplicate)
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="outline">
                    High/Critical: {report.summary.highCriticalSharePct}%
                  </Badge>
                  <Badge variant="outline">
                    Risk Cohorts: {report.phase2Context.highRiskSnapshots}
                  </Badge>
                  <Badge variant="outline">
                    Geo Hotspots: {report.phase2Context.activeHotspots}
                  </Badge>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <IndexBreakdownList components={report.summary.indexComponents} />
              <div className="rounded-xl bg-[#F2EFE6] border border-[#E5E2D9] px-3.5 py-2.5 text-xs text-[#6E6B64] flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-[#D98E2B] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  {report.globalFairnessNotes.map((note, idx) => (
                    <p key={idx}>{note}</p>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Visual Comparisons & Trend */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  {activeTab === 'departments' ? (
                    <Building2 className="w-4 h-4 text-[#3468A1]" aria-hidden="true" />
                  ) : (
                    <MapPin className="w-4 h-4 text-[#3468A1]" aria-hidden="true" />
                  )}
                  {activeTab === 'departments' ? 'Department' : 'Ward'} Index Comparison
                </CardTitle>
                <CardDescription>
                  Read alongside workload, complexity mix, and sample-size fairness notes
                </CardDescription>
              </CardHeader>
              <CardContent>
                <HorizontalIndexChart
                  items={
                    activeTab === 'departments'
                      ? report.byDepartment.map((d) => ({
                          id: d.departmentId,
                          label: d.departmentName,
                          score: d.governanceIndex,
                          total: d.totalComplaints,
                        }))
                      : report.byWard.map((w) => ({
                          id: w.ward,
                          label: w.ward,
                          score: w.governanceIndex,
                          total: w.totalComplaints,
                        }))
                  }
                />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-[#3468A1]" aria-hidden="true" />
                  Intake, Resolution & SLA Breach Trend
                </CardTitle>
                <CardDescription>
                  Grouped by UTC {report.trend.length > 0 && report.trend[0].bucket.length === 7 ? 'month' : 'week'}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <TrendSvgChart trend={report.trend} />
              </CardContent>
            </Card>
          </div>

          {/* Interactive Tables */}
          <Card>
            <CardHeader>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base">
                    {activeTab === 'departments'
                      ? 'Department Governance Scorecard'
                      : 'Ward-Level Governance Analytics'}
                  </CardTitle>
                  <CardDescription>
                    Click any row to inspect the exact additive score formula and fairness caveats
                  </CardDescription>
                </div>
                <div className="inline-flex rounded-xl border border-[#E5E2D9] bg-[#F2EFE6] p-1 self-start">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('departments');
                      setExpandedKey(null);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                      activeTab === 'departments'
                        ? 'bg-white text-[#131E20] shadow-xs'
                        : 'text-[#6E6B64] hover:text-[#131E20]'
                    }`}
                  >
                    Departments ({report.byDepartment.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('wards');
                      setExpandedKey(null);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                      activeTab === 'wards'
                        ? 'bg-white text-[#131E20] shadow-xs'
                        : 'text-[#6E6B64] hover:text-[#131E20]'
                    }`}
                  >
                    Wards ({report.byWard.length})
                  </button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-2">
              {activeTab === 'departments' ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead>
                      <tr className="border-b border-[#E5E2D9] text-[11px] font-bold uppercase tracking-wider text-[#6E6B64]">
                        <th className="py-2.5 pr-3">Department</th>
                        <th className="py-2.5 px-2 text-right">Cases</th>
                        <th className="py-2.5 px-2 text-right">Workers</th>
                        <th className="py-2.5 px-2 text-right">Res %</th>
                        <th className="py-2.5 px-2 text-right">SLA %</th>
                        <th className="py-2.5 px-2 text-right">Median</th>
                        <th className="py-2.5 px-2 text-right">Reopen %</th>
                        <th className="py-2.5 px-2 text-right">Rating</th>
                        <th className="py-2.5 pl-2 text-right">Index</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E2D9]/60">
                      {report.byDepartment.map((d) => {
                        const isOpen = expandedKey === `dept:${d.departmentId}`;
                        return (
                          <React.Fragment key={d.departmentId}>
                            <tr
                              className="hover:bg-[#F2EFE6]/50 cursor-pointer"
                              onClick={() =>
                                setExpandedKey(isOpen ? null : `dept:${d.departmentId}`)
                              }
                            >
                              <td className="py-3 pr-3 font-semibold text-[#131E20]">
                                <div className="flex items-center gap-1.5">
                                  {isOpen ? (
                                    <ChevronUp className="w-3.5 h-3.5 text-[#6E6B64] shrink-0" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5 text-[#6E6B64] shrink-0" />
                                  )}
                                  <span>{d.departmentName}</span>
                                  {d.isSuspended && <Badge variant="warning">Suspended</Badge>}
                                  {d.highRiskWardCount > 0 && (
                                    <Badge variant="destructive">{d.highRiskWardCount} Risk</Badge>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-2 text-right">{d.totalComplaints}</td>
                              <td className="py-3 px-2 text-right text-xs text-[#6E6B64]">
                                {d.activeWorkerCount ?? '—'}
                              </td>
                              <td className="py-3 px-2 text-right">{d.resolutionRatePct}%</td>
                              <td className="py-3 px-2 text-right font-semibold text-[#3B8F68]">
                                {d.slaCompliancePct !== null ? `${d.slaCompliancePct}%` : 'N/A'}
                              </td>
                              <td className="py-3 px-2 text-right font-mono text-xs">
                                {d.medianResolutionHours !== null
                                  ? `${d.medianResolutionHours}h`
                                  : 'N/A'}
                              </td>
                              <td className="py-3 px-2 text-right">{d.reopenRatePct}%</td>
                              <td className="py-3 px-2 text-right">
                                {d.citizenSatisfactionAvg !== null
                                  ? `${d.citizenSatisfactionAvg} (${d.feedbackCount})`
                                  : 'N/A'}
                              </td>
                              <td className="py-3 pl-2 text-right">
                                <Badge variant={tierBadgeVariant(d.governanceTier)}>
                                  {d.governanceIndex !== null ? d.governanceIndex.toFixed(1) : 'N/A'}
                                </Badge>
                              </td>
                            </tr>
                            {isOpen && (
                              <tr>
                                <td colSpan={9} className="py-3">
                                  {renderRowDetail(d, d.departmentName)}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead>
                      <tr className="border-b border-[#E5E2D9] text-[11px] font-bold uppercase tracking-wider text-[#6E6B64]">
                        <th className="py-2.5 pr-3">Ward / Zone</th>
                        <th className="py-2.5 px-2 text-right">Cases</th>
                        <th className="py-2.5 px-2 text-right">High/Crit</th>
                        <th className="py-2.5 px-2 text-right">Res %</th>
                        <th className="py-2.5 px-2 text-right">SLA %</th>
                        <th className="py-2.5 px-2 text-right">Median</th>
                        <th className="py-2.5 px-2 text-right">Reopen %</th>
                        <th className="py-2.5 px-2 text-right">Rating</th>
                        <th className="py-2.5 pl-2 text-right">Index</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E2D9]/60">
                      {report.byWard.map((w) => {
                        const isOpen = expandedKey === `ward:${w.ward}`;
                        return (
                          <React.Fragment key={w.ward}>
                            <tr
                              className="hover:bg-[#F2EFE6]/50 cursor-pointer"
                              onClick={() => setExpandedKey(isOpen ? null : `ward:${w.ward}`)}
                            >
                              <td className="py-3 pr-3 font-semibold text-[#131E20]">
                                <div className="flex items-center gap-1.5">
                                  {isOpen ? (
                                    <ChevronUp className="w-3.5 h-3.5 text-[#6E6B64] shrink-0" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5 text-[#6E6B64] shrink-0" />
                                  )}
                                  <span>{w.ward}</span>
                                  {w.highRiskCategoryCount > 0 && (
                                    <Badge variant="destructive">
                                      {w.highRiskCategoryCount} Risk
                                    </Badge>
                                  )}
                                  {w.activeHotspotCount > 0 && (
                                    <Badge variant="warning">{w.activeHotspotCount} Hotspot</Badge>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-2 text-right">{w.totalComplaints}</td>
                              <td className="py-3 px-2 text-right">{w.highCriticalSharePct}%</td>
                              <td className="py-3 px-2 text-right">{w.resolutionRatePct}%</td>
                              <td className="py-3 px-2 text-right font-semibold text-[#3B8F68]">
                                {w.slaCompliancePct !== null ? `${w.slaCompliancePct}%` : 'N/A'}
                              </td>
                              <td className="py-3 px-2 text-right font-mono text-xs">
                                {w.medianResolutionHours !== null
                                  ? `${w.medianResolutionHours}h`
                                  : 'N/A'}
                              </td>
                              <td className="py-3 px-2 text-right">{w.reopenRatePct}%</td>
                              <td className="py-3 px-2 text-right">
                                {w.citizenSatisfactionAvg !== null
                                  ? `${w.citizenSatisfactionAvg} (${w.feedbackCount})`
                                  : 'N/A'}
                              </td>
                              <td className="py-3 pl-2 text-right">
                                <Badge variant={tierBadgeVariant(w.governanceTier)}>
                                  {w.governanceIndex !== null ? w.governanceIndex.toFixed(1) : 'N/A'}
                                </Badge>
                              </td>
                            </tr>
                            {isOpen && (
                              <tr>
                                <td colSpan={9} className="py-3">
                                  {renderRowDetail(w, w.ward)}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Metric Definitions Glossary */}
          <Card>
            <CardHeader className="py-4">
              <button
                type="button"
                onClick={() => setShowGlossary((v) => !v)}
                className="w-full flex items-center justify-between text-left"
              >
                <div className="flex items-center gap-2 text-sm font-bold text-[#131E20]">
                  <Info className="w-4 h-4 text-[#3468A1]" aria-hidden="true" />
                  Metric Definitions, SLA Targets & Methodology
                </div>
                {showGlossary ? (
                  <ChevronUp className="w-4 h-4 text-[#6E6B64]" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[#6E6B64]" />
                )}
              </button>
            </CardHeader>
            {showGlossary && (
              <CardContent className="pt-0 space-y-3">
                <div className="text-xs text-[#6E6B64]">
                  Active SLA Targets used: CRITICAL {report.slaHoursUsed.CRITICAL}h · HIGH{' '}
                  {report.slaHoursUsed.HIGH}h · MEDIUM {report.slaHoursUsed.MEDIUM}h · LOW{' '}
                  {report.slaHoursUsed.LOW}h
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {report.metricDefinitions.map((m) => (
                    <div
                      key={m.key}
                      className="rounded-xl border border-[#E5E2D9] bg-[#F2EFE6]/40 p-3 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#131E20]">{m.label}</span>
                        <Badge variant="outline">{m.unit}</Badge>
                      </div>
                      <p className="text-[11px] font-mono text-[#3468A1]">{m.formula}</p>
                      <p className="text-[11px] text-[#6E6B64]">{m.caveat}</p>
                    </div>
                  ))}
                </div>
              </CardContent>
            )}
          </Card>

          <div className="text-xs text-[#6E6B64] flex flex-wrap items-center justify-between gap-2 pb-4">
            <span>
              Generated {new Date(report.generatedAt).toLocaleString()} · Model{' '}
              <span className="font-mono">{report.modelVersion}</span>
            </span>
            <span>
              Window: {report.range.from} to {report.range.to} (UTC)
            </span>
          </div>
        </>
      )}
    </div>
  );
}

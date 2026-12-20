'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookmarkCheck,
  ChevronDown,
  ChevronUp,
  Flame,
  Info,
  MapPin,
  RefreshCw,
  Search,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

interface RiskFactor {
  key: string;
  label: string;
  score: number;
  maxScore: number;
  detail: string;
}

interface WeeklyPoint {
  weekLabel: string;
  count: number;
}

interface WardRiskEntry {
  ward: string;
  category: string;
  departmentName: string;
  riskScore: number;
  riskLevel: 'CRITICAL' | 'HIGH' | 'ELEVATED' | 'LOW';
  dominantTrend: 'SURGING' | 'RISING' | 'STABLE' | 'DECLINING';
  confidenceLabel: 'HIGH' | 'MEDIUM' | 'LOW_DATA';
  totalComplaints: number;
  recentWindowCount: number;
  priorWindowCount: number;
  growthRatePct: number;
  unresolvedCount: number;
  reopenedCount: number;
  criticalHighCount: number;
  recurringProximityPairs: number;
  inActiveHotspot: boolean;
  hotspotLabel: string | null;
  forecastNextHorizon: number;
  forecastLower: number;
  forecastUpper: number;
  forecastModel: string;
  reasons: string[];
  factorBreakdown: RiskFactor[];
  weeklySeries: WeeklyPoint[];
}

interface RiskAnalysisPayload {
  modelVersion: string;
  provider: string;
  disclaimer: string;
  lookbackDays: number;
  horizonDays: number;
  compareWindowDays: number;
  totalAnalyzed: number;
  cohortCount: number;
  criticalCount: number;
  highCount: number;
  elevatedCount: number;
  lowCount: number;
  recurringLocationCohorts: number;
  wardRisks: WardRiskEntry[];
  categorySummary: Array<{
    category: string;
    total: number;
    unresolved: number;
    growthRatePct: number;
    projectedNextHorizon: number;
    forecastLower: number;
    forecastUpper: number;
  }>;
  cityWeeklySeries: WeeklyPoint[];
  cityForecast: {
    modelUsed: string;
    forecastWeeklyRate: number;
    forecastNextHorizon: number;
    forecastLower: number;
    forecastUpper: number;
    predictedWeeks: number[];
    residualStd: number;
  };
  inferenceMs: number;
}

interface SavedSnapshotSummary {
  id: string;
  runKey: string;
  ward: string;
  category: string;
  riskScore: number;
  riskLevel: string;
  forecastNextHorizon: number;
  provider: string;
  computedAt: string;
}

const RISK_BADGE: Record<string, string> = {
  CRITICAL: 'bg-rose-100 text-rose-800 border-rose-200',
  HIGH: 'bg-orange-100 text-orange-800 border-orange-200',
  ELEVATED: 'bg-amber-100 text-amber-800 border-amber-200',
  LOW: 'bg-emerald-100 text-emerald-800 border-emerald-200',
};

const FACTOR_COLORS: Record<string, string> = {
  frequency: '#3468A1',
  growth: '#D94848',
  backlog: '#D98E2B',
  severity: '#8B5CF6',
  spatial: '#0D6E6E',
};

const CONF_BADGE: Record<string, string> = {
  HIGH: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  MEDIUM: 'bg-blue-50 text-blue-800 border-blue-200',
  LOW_DATA: 'bg-slate-100 text-slate-700 border-slate-300',
};

interface RiskIntelligenceDashboardProps {
  departmentLockedLabel?: string;
}

export function RiskIntelligenceDashboard({ departmentLockedLabel }: RiskIntelligenceDashboardProps) {
  const [lookbackDays, setLookbackDays] = useState<number>(90);
  const [horizonDays, setHorizonDays] = useState<number>(30);
  const [riskFilter, setRiskFilter] = useState<string>('ALL');
  const [searchText, setSearchText] = useState<string>('');
  const [analysis, setAnalysis] = useState<RiskAnalysisPayload | null>(null);
  const [snapshots, setSnapshots] = useState<SavedSnapshotSummary[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [departmentLocked, setDepartmentLocked] = useState<boolean>(Boolean(departmentLockedLabel));

  const fetchRisk = useCallback(
    async (opts?: { persist?: boolean }) => {
      if (opts?.persist) setSaving(true);
      else setLoading(true);
      setError(null);
      try {
        let res: Response;
        if (opts?.persist) {
          res = await fetch('/api/admin/analytics/risk-intelligence', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-handled-inline': 'true' },
            body: JSON.stringify({
              lookbackDays,
              horizonDays,
              riskLevel: 'ALL',
            }),
          });
        } else {
          const qs = new URLSearchParams({
            lookbackDays: String(lookbackDays),
            horizonDays: String(horizonDays),
            riskLevel: riskFilter,
          });
          if (searchText.trim()) qs.set('ward', searchText.trim());
          res = await fetch(`/api/admin/analytics/risk-intelligence?${qs.toString()}`, {
            headers: { 'x-handled-inline': 'true' },
          });
        }
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(json.error || json.message || 'Unable to compute predictive civic risk intelligence.');
          return;
        }
        setAnalysis(json.analysis);
        setSnapshots(Array.isArray(json.recentSnapshots) ? json.recentSnapshots : []);
        if (json.scope?.departmentId) setDepartmentLocked(true);

        if (json.analysis?.wardRisks?.length > 0 && !expandedKey) {
          const top = json.analysis.wardRisks[0];
          setExpandedKey(`${top.ward}|||${top.category}`);
        }
        if (opts?.persist && json.savedSnapshot) {
          toast.success(`Saved risk snapshot ${json.savedSnapshot.runKey} (${json.savedSnapshot.count} cohorts).`);
        }
      } catch {
        setError('Network error reaching predictive risk endpoint.');
      } finally {
        setLoading(false);
        setSaving(false);
      }
    },
    [lookbackDays, horizonDays, riskFilter, searchText, expandedKey],
  );

  useEffect(() => {
    fetchRisk();
  }, [lookbackDays, horizonDays, riskFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  const weekly = analysis?.cityWeeklySeries ?? [];
  const forecastWeeks = analysis?.cityForecast?.predictedWeeks ?? [];
  const maxWeeklyVal = Math.max(
    1,
    ...weekly.map((w) => w.count),
    ...forecastWeeks.map((v) => Math.ceil(v)),
  );

  return (
    <div className="space-y-5">
      {/* Transparency & Causality Disclaimer */}
      <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-950 flex items-start gap-2.5">
        <Info className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <div className="font-semibold flex flex-wrap items-center gap-2">
            <span>Interpretation Notice — Reporting Patterns ≠ Verified Failure</span>
            {departmentLocked && (
              <Badge variant="outline" className="bg-white text-[10px] border-amber-300 text-amber-900">
                {departmentLockedLabel || 'Locked to Your Department'}
              </Badge>
            )}
          </div>
          <p className="text-amber-900/90 leading-snug">
            {analysis?.disclaimer ||
              'Complaint frequency, backlog pressure, and trend scores measure reporting patterns only; they do NOT directly prove physical infrastructure failure without field inspection.'}
          </p>
        </div>
      </div>

      {/* Interactive Controls */}
      <Card className="border-[#E5E2D9] bg-white shadow-xs">
        <CardContent className="p-4 flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-600 block">Lookback Window</span>
            <select
              aria-label="Lookback window"
              value={lookbackDays}
              onChange={(e) => setLookbackDays(Number(e.target.value))}
              className="h-9 rounded-md border border-[#E5E2D9] bg-[#F9F8F6] px-2.5 text-xs font-medium text-[#131E20]"
            >
              <option value={60}>Last 60 days</option>
              <option value={90}>Last 90 days</option>
              <option value={120}>Last 120 days</option>
              <option value={180}>Last 180 days</option>
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-600 block">Forecast Horizon</span>
            <select
              aria-label="Forecast horizon"
              value={horizonDays}
              onChange={(e) => setHorizonDays(Number(e.target.value))}
              className="h-9 rounded-md border border-[#E5E2D9] bg-[#F9F8F6] px-2.5 text-xs font-medium text-[#131E20]"
            >
              <option value={14}>Next 14 days</option>
              <option value={30}>Next 30 days</option>
              <option value={60}>Next 60 days</option>
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-600 block">Risk Tier</span>
            <select
              aria-label="Risk tier filter"
              value={riskFilter}
              onChange={(e) => setRiskFilter(e.target.value)}
              className="h-9 rounded-md border border-[#E5E2D9] bg-[#F9F8F6] px-2.5 text-xs font-medium text-[#131E20]"
            >
              <option value="ALL">All Risk Levels</option>
              <option value="CRITICAL">Critical (72–100)</option>
              <option value="HIGH">High (52–71)</option>
              <option value="ELEVATED">Elevated (32–51)</option>
              <option value="LOW">Low (0–31)</option>
            </select>
          </label>

          <div className="space-y-1 text-xs flex-1 min-w-[180px]">
            <span className="font-medium text-slate-600 block">Filter Ward / Category</span>
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <Input
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="e.g. Ward 05, Drainage..."
                className="h-9 pl-8 text-xs bg-[#F9F8F6] border-[#E5E2D9]"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => fetchRisk()}
              disabled={loading || saving}
              className="h-9 text-xs gap-1.5 border-[#E5E2D9]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Recompute
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => fetchRisk({ persist: true })}
              disabled={loading || saving || !analysis || analysis.totalAnalyzed === 0}
              className="h-9 text-xs gap-1.5 bg-[#3468A1] hover:bg-[#2a5483] text-white"
            >
              <BookmarkCheck className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Snapshot'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Card className="border-[#E5E2D9] bg-white">
          <CardContent className="p-3.5">
            <span className="text-[11px] font-medium text-slate-500 block">Analyzed Complaints</span>
            <strong className="text-xl font-bold text-[#131E20] tabular-nums">
              {loading ? '—' : analysis?.totalAnalyzed ?? 0}
            </strong>
            <span className="text-[10px] text-slate-500 block">{analysis?.cohortCount ?? 0} ward-category cohorts</span>
          </CardContent>
        </Card>
        <Card className="border-[#E5E2D9] bg-white">
          <CardContent className="p-3.5">
            <span className="text-[11px] font-medium text-slate-500 block">Critical / High Risk</span>
            <strong className="text-xl font-bold text-rose-700 tabular-nums">
              {loading ? '—' : `${analysis?.criticalCount ?? 0} / ${analysis?.highCount ?? 0}`}
            </strong>
            <span className="text-[10px] text-slate-500 block">{analysis?.elevatedCount ?? 0} elevated</span>
          </CardContent>
        </Card>
        <Card className="border-[#E5E2D9] bg-white">
          <CardContent className="p-3.5">
            <span className="text-[11px] font-medium text-slate-500 block">Recurring Zones (≤350m)</span>
            <strong className="text-xl font-bold text-[#0D6E6E] tabular-nums">
              {loading ? '—' : analysis?.recurringLocationCohorts ?? 0}
            </strong>
            <span className="text-[10px] text-slate-500 block">cohorts with repeat locations</span>
          </CardContent>
        </Card>
        <Card className="border-[#E5E2D9] bg-white">
          <CardContent className="p-3.5">
            <span className="text-[11px] font-medium text-slate-500 block">Next {horizonDays}d Forecast</span>
            <strong className="text-xl font-bold text-[#3468A1] tabular-nums">
              {loading ? '—' : `~${analysis?.cityForecast.forecastNextHorizon ?? 0}`}
            </strong>
            <span className="text-[10px] text-slate-500 block">
              Range: {analysis?.cityForecast.forecastLower ?? 0}–{analysis?.cityForecast.forecastUpper ?? 0}
            </span>
          </CardContent>
        </Card>
        <Card className="border-[#E5E2D9] bg-white col-span-2 lg:col-span-1">
          <CardContent className="p-3.5">
            <span className="text-[11px] font-medium text-slate-500 block">Engine &amp; Latency</span>
            <strong className="text-xs font-mono font-bold text-[#131E20] block truncate mt-1">
              {analysis?.provider ?? '—'}
            </strong>
            <span className="text-[10px] text-slate-500 block mt-0.5">
              {analysis?.cityForecast.modelUsed ?? '—'} · {analysis?.inferenceMs ?? 0}ms
            </span>
          </CardContent>
        </Card>
      </div>

      {/* Weekly Time-Series + Forecast Projection Chart */}
      {weekly.length > 0 && (
        <Card className="border-[#E5E2D9] bg-white shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold flex items-center gap-2 text-[#131E20]">
              <TrendingUp className="h-4 w-4 text-[#3468A1]" />
              Weekly Complaint Volume &amp; Projected Horizon
            </CardTitle>
            <CardDescription className="text-xs">
              Historical weekly counts (solid slate/blue) vs. {analysis?.cityForecast.modelUsed} projected weeks (dashed teal).
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-2">
            <div className="flex items-end gap-1.5 h-36 overflow-x-auto pb-1">
              {weekly.map((pt) => {
                const heightPct = Math.max(4, Math.round((pt.count / maxWeeklyVal) * 100));
                return (
                  <div key={pt.weekLabel} className="flex-1 min-w-[24px] flex flex-col items-center gap-1 h-full justify-end">
                    <span className="text-[9px] text-slate-600 font-semibold tabular-nums">{pt.count}</span>
                    <div
                      title={`Week ending ${pt.weekLabel}: ${pt.count}`}
                      className="w-full rounded-t bg-[#3468A1]/85 transition-all"
                      style={{ height: `${heightPct}%` }}
                    />
                    <span className="text-[8px] text-slate-500 truncate w-full text-center">
                      {pt.weekLabel.slice(5)}
                    </span>
                  </div>
                );
              })}
              {forecastWeeks.map((val, idx) => {
                const heightPct = Math.max(4, Math.round((val / maxWeeklyVal) * 100));
                return (
                  <div key={`fc-${idx}`} className="flex-1 min-w-[24px] flex flex-col items-center gap-1 h-full justify-end">
                    <span className="text-[9px] text-[#0D6E6E] font-bold tabular-nums">{Math.round(val)}</span>
                    <div
                      title={`Projected week +${idx + 1}: ${val.toFixed(1)}`}
                      className="w-full rounded-t border border-dashed border-[#0D6E6E] bg-[#0D6E6E]/20"
                      style={{ height: `${heightPct}%` }}
                    />
                    <span className="text-[8px] text-[#0D6E6E] font-semibold">+{idx + 1}w</span>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Explainable Ward-Category Risk Table */}
      <Card className="border-[#E5E2D9] bg-white shadow-xs overflow-hidden">
        <CardHeader className="pb-3 border-b border-slate-100">
          <CardTitle className="text-sm font-bold flex items-center gap-2 text-[#131E20]">
            <ShieldAlert className="h-4 w-4 text-rose-600" />
            Explainable Ward × Category Risk Scores ({analysis?.wardRisks.length ?? 0})
          </CardTitle>
          <CardDescription className="text-xs">
            Select any cohort row to inspect the exact 5 additive risk factors summing to the 0–100 score and natural-language reasons.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">Computing explainable civic risk scores...</div>
          ) : !analysis || analysis.wardRisks.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No complaints match the current window or filter. Try widening the lookback window.
            </div>
          ) : (
            <div className="divide-y divide-[#F2EFE6]">
              {analysis.wardRisks.map((row) => {
                const rowKey = `${row.ward}|||${row.category}`;
                const expanded = expandedKey === rowKey;
                return (
                  <div key={rowKey} className="bg-white">
                    <button
                      type="button"
                      onClick={() => setExpandedKey(expanded ? null : rowKey)}
                      aria-expanded={expanded}
                      className="w-full text-left px-4 py-3 hover:bg-[#F9F8F6] transition-colors flex flex-wrap items-center gap-3 text-xs"
                    >
                      <div className="min-w-[180px] flex-1">
                        <div className="font-bold text-[#131E20] flex flex-wrap items-center gap-1.5">
                          <MapPin className="h-3.5 w-3.5 text-[#3468A1] shrink-0" />
                          <span>{row.ward}</span>
                          <span className="text-slate-400">·</span>
                          <span className="font-semibold text-[#464440]">{row.category}</span>
                          {row.inActiveHotspot && (
                            <Badge className="bg-rose-50 text-rose-700 border-rose-200 border text-[9px] gap-0.5 py-0">
                              <Flame className="h-2.5 w-2.5" /> Hotspot
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{row.departmentName}</div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right">
                          <div className="font-mono font-bold text-[#131E20] tabular-nums">
                            {row.riskScore.toFixed(1)}/100
                          </div>
                          <div className="text-[10px] text-slate-500 tabular-nums">
                            {row.growthRatePct >= 0 ? `+${Math.round(row.growthRatePct)}%` : `${Math.round(row.growthRatePct)}%`} · {row.unresolvedCount} open
                          </div>
                        </div>
                        <div className="text-right min-w-[78px]">
                          <div className="font-mono font-semibold text-[#0D6E6E] tabular-nums">
                            ~{row.forecastNextHorizon} / {horizonDays}d
                          </div>
                          <div className="text-[10px] text-slate-500 tabular-nums">
                            [{row.forecastLower}–{row.forecastUpper}]
                          </div>
                        </div>
                        <Badge className={`border text-[10px] min-w-[72px] justify-center ${RISK_BADGE[row.riskLevel]}`}>
                          {row.riskLevel}
                        </Badge>
                        {expanded ? (
                          <ChevronUp className="h-4 w-4 text-slate-400" />
                        ) : (
                          <ChevronDown className="h-4 w-4 text-slate-400" />
                        )}
                      </div>
                    </button>

                    {expanded && (
                      <div className="px-4 pb-4 pt-1 bg-[#F9F8F6] border-t border-[#F2EFE6] grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                        {/* 5-Factor Additive Breakdown */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <h4 className="font-semibold text-[#131E20] flex items-center gap-1.5">
                              <Activity className="h-3.5 w-3.5 text-[#3468A1]" />
                              Risk Factor Breakdown (Sum = {row.riskScore.toFixed(1)})
                            </h4>
                            <Badge variant="outline" className={`text-[9px] border ${CONF_BADGE[row.confidenceLabel]}`}>
                              Data Confidence: {row.confidenceLabel.replace('_', ' ')}
                            </Badge>
                          </div>
                          <div className="space-y-2">
                            {row.factorBreakdown.map((factor) => {
                              const pct = factor.maxScore > 0 ? Math.min(100, (factor.score / factor.maxScore) * 100) : 0;
                              return (
                                <div key={factor.key} className="space-y-0.5">
                                  <div className="flex justify-between text-[11px]">
                                    <span className="font-medium text-[#131E20]">{factor.label}</span>
                                    <span className="font-mono text-slate-600 tabular-nums">
                                      {factor.score.toFixed(1)} / {factor.maxScore} · {factor.detail}
                                    </span>
                                  </div>
                                  <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                                    <div
                                      className="h-full rounded-full transition-all"
                                      style={{
                                        width: `${pct}%`,
                                        backgroundColor: FACTOR_COLORS[factor.key] || '#3468A1',
                                      }}
                                    />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        {/* Explainable Reasons */}
                        <div className="space-y-2">
                          <h4 className="font-semibold text-[#131E20]">Why {row.ward} is Flagged {row.riskLevel}</h4>
                          <ul className="space-y-1.5">
                            {row.reasons.map((reason, i) => (
                              <li
                                key={i}
                                className="rounded-lg border border-[#E5E2D9] bg-white px-2.5 py-1.5 text-[11px] text-slate-700 leading-snug"
                              >
                                • {reason}
                              </li>
                            ))}
                          </ul>
                          <div className="text-[10px] text-slate-500 pt-1">
                            Trend: <strong>{row.dominantTrend}</strong> · Forecast model: <code>{row.forecastModel}</code> · Reopened: <strong>{row.reopenedCount}</strong> · Recurring pairs (≤350m): <strong>{row.recurringProximityPairs}</strong>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Saved Snapshot History */}
      {snapshots.length > 0 && (
        <Card className="border-[#E5E2D9] bg-white shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold text-[#131E20]">Recent Saved Risk Snapshots</CardTitle>
            <CardDescription className="text-xs">Archived point-in-time assessments persisted in Neon Postgres.</CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-1 overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E5E2D9] text-slate-500">
                  <th className="py-1.5 pr-3">Run Key</th>
                  <th className="py-1.5 px-2">Ward</th>
                  <th className="py-1.5 px-2">Category</th>
                  <th className="py-1.5 px-2 text-right">Score</th>
                  <th className="py-1.5 px-2">Level</th>
                  <th className="py-1.5 px-2">Provider</th>
                  <th className="py-1.5 pl-2">Saved</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2EFE6]">
                {snapshots.slice(0, 10).map((s) => (
                  <tr key={s.id}>
                    <td className="py-1.5 pr-3 font-mono text-[11px] text-slate-600">{s.runKey}</td>
                    <td className="py-1.5 px-2 font-medium text-[#131E20]">{s.ward}</td>
                    <td className="py-1.5 px-2 text-slate-600">{s.category}</td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums">{s.riskScore.toFixed(1)}</td>
                    <td className="py-1.5 px-2">
                      <Badge className={`border text-[9px] ${RISK_BADGE[s.riskLevel] || RISK_BADGE.LOW}`}>
                        {s.riskLevel}
                      </Badge>
                    </td>
                    <td className="py-1.5 px-2 font-mono text-[10px] text-slate-500">{s.provider}</td>
                    <td className="py-1.5 pl-2 text-[10px] text-slate-500">
                      {new Date(s.computedAt).toLocaleString()}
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

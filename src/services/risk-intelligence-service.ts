import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { addAuditLog } from '@/lib/audit-store';
import prisma from '@/lib/prisma';
import { getMlServiceUrl } from '@/services/ai-intelligence-service';
import { calculateHaversineDistanceMeters } from '@/services/duplicate-service';
import { extractWardLabel } from '@/services/transparency-service';

export const RISK_ALLOWED_ROLES = ['SUPER_ADMIN', 'ADMIN', 'DEPARTMENT_HEAD'] as const;
export const TS_RISK_MODEL_VERSION = 'ts-risk-fallback-v1.0';
export const RISK_DISCLAIMER =
  'Complaint frequency, backlog pressure, and trend scores measure reporting patterns only; they do NOT directly prove physical infrastructure failure without field inspection.';

const CLOSED_STATUS_SET = new Set(['RESOLVED', 'CLOSED', 'REJECTED', 'DUPLICATE']);
const RECURRING_RADIUS_METERS = 350.0;

export const riskQuerySchema = z.object({
  lookbackDays: z.coerce.number().int().min(14).max(365).default(90),
  horizonDays: z.coerce.number().int().min(7).max(90).default(30),
  riskLevel: z.enum(['ALL', 'CRITICAL', 'HIGH', 'ELEVATED', 'LOW']).default('ALL'),
  departmentId: z.string().trim().min(1).max(128).optional(),
  ward: z.string().trim().min(1).max(120).optional(),
});

export interface RiskActorContext {
  id: string;
  name: string;
  role: string;
  departmentId?: string | null;
  municipalityId?: string | null;
}

export interface RiskRecordInput {
  id: string;
  ward: string;
  categoryName: string;
  departmentName: string;
  status: string;
  priority: string;
  reopenCount: number;
  latitude: number | null;
  longitude: number | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface RiskHotspotInput {
  label: string | null;
  centroidLatitude: number;
  centroidLongitude: number;
  radiusMeters: number;
}

const riskFactorSchema = z.object({
  key: z.string(),
  label: z.string(),
  score: z.number(),
  maxScore: z.number(),
  detail: z.string(),
});

const weeklyPointSchema = z.object({
  weekLabel: z.string(),
  count: z.number().int().nonnegative(),
});

const wardRiskSchema = z.object({
  ward: z.string(),
  category: z.string(),
  departmentName: z.string(),
  riskScore: z.number(),
  riskLevel: z.enum(['CRITICAL', 'HIGH', 'ELEVATED', 'LOW']),
  dominantTrend: z.enum(['SURGING', 'RISING', 'STABLE', 'DECLINING']),
  confidenceLabel: z.enum(['HIGH', 'MEDIUM', 'LOW_DATA']),
  totalComplaints: z.number().int().nonnegative(),
  recentWindowCount: z.number().int().nonnegative(),
  priorWindowCount: z.number().int().nonnegative(),
  growthRatePct: z.number(),
  unresolvedCount: z.number().int().nonnegative(),
  reopenedCount: z.number().int().nonnegative(),
  criticalHighCount: z.number().int().nonnegative(),
  recurringProximityPairs: z.number().int().nonnegative(),
  inActiveHotspot: z.boolean(),
  hotspotLabel: z.string().nullable(),
  forecastNextHorizon: z.number().int().nonnegative(),
  forecastLower: z.number().int().nonnegative(),
  forecastUpper: z.number().int().nonnegative(),
  forecastModel: z.string(),
  reasons: z.array(z.string()),
  factorBreakdown: z.array(riskFactorSchema),
  weeklySeries: z.array(weeklyPointSchema),
});

const pythonRiskResponseSchema = z.object({
  ok: z.boolean(),
  modelVersion: z.string(),
  provider: z.string(),
  disclaimer: z.string(),
  lookbackDays: z.number().int(),
  horizonDays: z.number().int(),
  compareWindowDays: z.number().int(),
  totalAnalyzed: z.number().int().nonnegative(),
  cohortCount: z.number().int().nonnegative(),
  criticalCount: z.number().int().nonnegative(),
  highCount: z.number().int().nonnegative(),
  elevatedCount: z.number().int().nonnegative(),
  lowCount: z.number().int().nonnegative(),
  recurringLocationCohorts: z.number().int().nonnegative(),
  wardRisks: z.array(wardRiskSchema),
  categorySummary: z.array(
    z.object({
      category: z.string(),
      total: z.number().int().nonnegative(),
      unresolved: z.number().int().nonnegative(),
      growthRatePct: z.number(),
      projectedNextHorizon: z.number().int().nonnegative(),
      forecastLower: z.number().int().nonnegative(),
      forecastUpper: z.number().int().nonnegative(),
    }),
  ),
  cityWeeklySeries: z.array(weeklyPointSchema),
  cityForecast: z.object({
    modelUsed: z.string(),
    forecastWeeklyRate: z.number(),
    forecastNextHorizon: z.number().int().nonnegative(),
    forecastLower: z.number().int().nonnegative(),
    forecastUpper: z.number().int().nonnegative(),
    predictedWeeks: z.array(z.number()),
    residualStd: z.number(),
  }),
  inferenceMs: z.number().int().nonnegative(),
});

export type RiskAnalysisResult = z.infer<typeof pythonRiskResponseSchema>;
export type WardRiskEntry = z.infer<typeof wardRiskSchema>;

function classifyRiskLevelTs(score: number): 'CRITICAL' | 'HIGH' | 'ELEVATED' | 'LOW' {
  if (score >= 72) return 'CRITICAL';
  if (score >= 52) return 'HIGH';
  if (score >= 32) return 'ELEVATED';
  return 'LOW';
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function forecastWeeklySeriesTs(weeklyCounts: number[], horizonDays: number) {
  const horizonWeeks = Math.max(1, horizonDays / 7);
  const stepsAhead = Math.max(1, Math.ceil(horizonWeeks));
  const n = weeklyCounts.length;
  const total = weeklyCounts.reduce((acc, v) => acc + v, 0);

  if (n < 3 || total < 2) {
    const baseRate = n > 0 ? total / n : 0;
    const est = Math.max(0, Math.round(baseRate * horizonWeeks));
    const spread = Math.max(1, Math.round(Math.sqrt(Math.max(est, 1))));
    return {
      modelUsed: 'sparse-baseline',
      forecastWeeklyRate: Math.round(baseRate * 1000) / 1000,
      forecastNextHorizon: est,
      forecastLower: Math.max(0, est - spread),
      forecastUpper: est + spread,
      predictedWeeks: Array.from({ length: stepsAhead }, () => Math.round(baseRate * 100) / 100),
      residualStd: 0.5,
    };
  }

  const recentLen = Math.min(4, n);
  const recentSlice = weeklyCounts.slice(n - recentLen);
  const recentMean = recentSlice.reduce((a, b) => a + b, 0) / recentLen;
  const priorSlice = weeklyCounts.slice(0, Math.max(1, n - recentLen));
  const priorMean = priorSlice.reduce((a, b) => a + b, 0) / priorSlice.length;
  const slope = (recentMean - priorMean) * 0.35;

  const predWeeks = Array.from({ length: stepsAhead }, (_, i) =>
    Math.round(Math.max(0, recentMean + slope * Math.pow(0.6, i)) * 1000) / 1000,
  );
  const fullWeeks = Math.floor(horizonWeeks);
  const frac = horizonWeeks - fullWeeks;
  let projectedExact = predWeeks.slice(0, fullWeeks).reduce((a, b) => a + b, 0);
  if (frac > 0 && predWeeks.length > fullWeeks) {
    projectedExact += predWeeks[fullWeeks] * frac;
  }

  const est = Math.max(0, Math.round(projectedExact));
  const meanAll = total / n;
  const variance = weeklyCounts.reduce((acc, v) => acc + (v - meanAll) ** 2, 0) / n;
  const residualStd = Math.max(Math.sqrt(variance), Math.sqrt(Math.max(recentMean, 0.5)) * 0.85);
  const band = Math.max(1, 1.28 * residualStd * Math.sqrt(horizonWeeks));

  return {
    modelUsed: 'damped-moving-avg',
    forecastWeeklyRate: Math.round((projectedExact / horizonWeeks) * 1000) / 1000,
    forecastNextHorizon: est,
    forecastLower: Math.max(0, Math.floor(projectedExact - band)),
    forecastUpper: Math.max(est, Math.ceil(projectedExact + band)),
    predictedWeeks: predWeeks,
    residualStd: Math.round(residualStd * 1000) / 1000,
  };
}

function computeSpatialRecurrenceTs(coords: Array<[number, number]>): { pairs: number; ratio: number } {
  const sample = coords.slice(0, 150);
  const n = sample.length;
  if (n < 2) return { pairs: 0, ratio: 0 };

  let pairs = 0;
  const hasNeighbor = new Array<boolean>(n).fill(false);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (
        calculateHaversineDistanceMeters(sample[i][0], sample[i][1], sample[j][0], sample[j][1]) <=
        RECURRING_RADIUS_METERS
      ) {
        pairs += 1;
        hasNeighbor[i] = true;
        hasNeighbor[j] = true;
      }
    }
  }
  const ratio = hasNeighbor.filter(Boolean).length / n;
  return { pairs, ratio };
}

/**
 * Pure TypeScript fallback mirroring `ml-service/app/risk_engine.py` math.
 * Always emits explicit reporting-vs-failure disclaimers and zero fabricated metrics.
 */
export function runTsRiskFallback(
  records: RiskRecordInput[],
  options: {
    hotspots?: RiskHotspotInput[];
    lookbackDays?: number;
    horizonDays?: number;
    now?: Date;
  } = {},
): RiskAnalysisResult {
  const started = Date.now();
  const refNow = options.now ?? new Date();
  const lookbackDays = Math.max(14, Math.min(365, options.lookbackDays ?? 90));
  const horizonDays = Math.max(7, Math.min(90, options.horizonDays ?? 30));

  const windowStartMs = refNow.getTime() - lookbackDays * 86_400_000;
  const compareDays = Math.min(30, Math.max(7, Math.floor(lookbackDays / 2)));
  const recentStartMs = refNow.getTime() - compareDays * 86_400_000;
  const priorStartMs = recentStartMs - compareDays * 86_400_000;
  const nWeeks = Math.max(2, Math.ceil(lookbackDays / 7));

  const weekLabels = Array.from({ length: nWeeks }, (_, i) => {
    const dt = new Date(refNow.getTime() - 7 * (nWeeks - i - 1) * 86_400_000);
    return dt.toISOString().slice(0, 10);
  });

  type CohortAgg = {
    ward: string;
    category: string;
    deptCounts: Map<string, number>;
    total: number;
    recent: number;
    prior: number;
    unresolved: number;
    reopened: number;
    critHigh: number;
    coords: Array<[number, number]>;
    weekly: number[];
  };

  const cohorts = new Map<string, CohortAgg>();
  const categoryMap = new Map<
    string,
    { total: number; unresolved: number; recent: number; prior: number; weekly: number[] }
  >();
  const cityWeekly = new Array<number>(nWeeks).fill(0);
  let totalAnalyzed = 0;

  for (const rec of records) {
    const ms = new Date(rec.createdAt).getTime();
    if (!Number.isFinite(ms) || ms < windowStartMs || ms > refNow.getTime() + 86_400_000) continue;
    totalAnalyzed += 1;

    const ward = (rec.ward || 'Unspecified').trim() || 'Unspecified';
    const category = (rec.categoryName || 'Uncategorized').trim() || 'Uncategorized';
    const dept = (rec.departmentName || 'General Triage').trim() || 'General Triage';
    const status = (rec.status || 'SUBMITTED').toUpperCase();
    const priority = (rec.priority || 'MEDIUM').toUpperCase();
    const isOpen = !CLOSED_STATUS_SET.has(status);
    const isCritHigh = priority === 'CRITICAL' || priority === 'HIGH';
    const isRecent = ms >= recentStartMs;
    const isPrior = ms >= priorStartMs && ms < recentStartMs;

    const daysAgo = Math.max(0, (refNow.getTime() - ms) / 86_400_000);
    const weekIdx = nWeeks - 1 - Math.min(nWeeks - 1, Math.floor(daysAgo / 7));
    cityWeekly[weekIdx] += 1;

    const key = `${ward}|||${category}`;
    let agg = cohorts.get(key);
    if (!agg) {
      agg = {
        ward,
        category,
        deptCounts: new Map(),
        total: 0,
        recent: 0,
        prior: 0,
        unresolved: 0,
        reopened: 0,
        critHigh: 0,
        coords: [],
        weekly: new Array<number>(nWeeks).fill(0),
      };
      cohorts.set(key, agg);
    }

    agg.total += 1;
    agg.deptCounts.set(dept, (agg.deptCounts.get(dept) ?? 0) + 1);
    if (isRecent) agg.recent += 1;
    if (isPrior) agg.prior += 1;
    if (isOpen) agg.unresolved += 1;
    if ((rec.reopenCount ?? 0) > 0) agg.reopened += 1;
    if (isCritHigh) agg.critHigh += 1;
    agg.weekly[weekIdx] += 1;
    if (
      typeof rec.latitude === 'number' &&
      typeof rec.longitude === 'number' &&
      (rec.latitude !== 0 || rec.longitude !== 0)
    ) {
      agg.coords.push([rec.latitude, rec.longitude]);
    }

    let cAgg = categoryMap.get(category);
    if (!cAgg) {
      cAgg = { total: 0, unresolved: 0, recent: 0, prior: 0, weekly: new Array<number>(nWeeks).fill(0) };
      categoryMap.set(category, cAgg);
    }
    cAgg.total += 1;
    if (isOpen) cAgg.unresolved += 1;
    if (isRecent) cAgg.recent += 1;
    if (isPrior) cAgg.prior += 1;
    cAgg.weekly[weekIdx] += 1;
  }

  const maxCohortTotal = Math.max(12, ...Array.from(cohorts.values()).map((c) => c.total));
  const hotspots = options.hotspots ?? [];
  const wardRisks: WardRiskEntry[] = [];

  for (const agg of cohorts.values()) {
    const deptName =
      Array.from(agg.deptCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'General Triage';
    const { pairs, ratio: recRatio } = computeSpatialRecurrenceTs(agg.coords);

    let inActiveHotspot = false;
    let hotspotLabel: string | null = null;
    if (agg.coords.length > 0 && hotspots.length > 0) {
      const cLat = agg.coords.reduce((s, p) => s + p[0], 0) / agg.coords.length;
      const cLng = agg.coords.reduce((s, p) => s + p[1], 0) / agg.coords.length;
      for (const hs of hotspots) {
        if (
          calculateHaversineDistanceMeters(cLat, cLng, hs.centroidLatitude, hs.centroidLongitude) <=
          Math.max(hs.radiusMeters, 300)
        ) {
          inActiveHotspot = true;
          hotspotLabel = hs.label || null;
          break;
        }
      }
    }

    const freqScore = round1(22 * Math.pow(Math.min(1, agg.total / maxCohortTotal), 0.9));
    const baseline = Math.max(agg.prior, 1);
    const growthPct = round1(((agg.recent - agg.prior) / baseline) * 100);
    let growthScore = 0;
    if (agg.recent > 0) {
      if (agg.prior === 0) {
        growthScore = round1(Math.min(24, 6 + agg.recent * 4.5));
      } else {
        const gRatio = (agg.recent - agg.prior) / baseline;
        growthScore = round1(Math.min(24, Math.max(0, (gRatio + 0.35) / 1.6) * 24));
      }
    }
    const openRatio = agg.unresolved / Math.max(agg.total, 1);
    const backlogScore = round1(Math.min(22, Math.min(12, agg.unresolved * 0.65) + Math.min(10, openRatio * 10)));
    const sevRatio = agg.critHigh / Math.max(agg.total, 1);
    const severityScore = round1(Math.min(18, Math.min(11, sevRatio * 11) + Math.min(7, agg.reopened * 1.4)));
    const spatialDensity = pairs > 0 ? Math.min(10, Math.pow(recRatio, 1.3) * 10) : 0;
    const spatialScore = round1(Math.min(14, spatialDensity + (inActiveHotspot ? 4 : 0)));

    const riskScore = round1(
      Math.min(100, Math.max(0, freqScore + growthScore + backlogScore + severityScore + spatialScore)),
    );
    const riskLevel = classifyRiskLevelTs(riskScore);

    let dominantTrend: 'SURGING' | 'RISING' | 'STABLE' | 'DECLINING' = 'STABLE';
    if (growthPct >= 50 && agg.recent >= 2) dominantTrend = 'SURGING';
    else if (growthPct >= 15 && agg.recent >= 2) dominantTrend = 'RISING';
    else if (growthPct <= -20) dominantTrend = 'DECLINING';

    const confidenceLabel: 'HIGH' | 'MEDIUM' | 'LOW_DATA' =
      agg.total >= 8 && nWeeks >= 6 ? 'HIGH' : agg.total >= 4 ? 'MEDIUM' : 'LOW_DATA';

    const reasons: string[] = [];
    if (dominantTrend === 'SURGING' || dominantTrend === 'RISING') {
      reasons.push(`Increasing complaint frequency (${growthPct >= 0 ? '+' : ''}${Math.round(growthPct)}% vs prior window: ${agg.prior} -> ${agg.recent}).`);
    } else if (dominantTrend === 'DECLINING') {
      reasons.push(`Recent reporting volume eased (${Math.round(growthPct)}% vs prior window: ${agg.prior} -> ${agg.recent}).`);
    }
    if (agg.unresolved >= 2) {
      reasons.push(`${agg.unresolved} unresolved complaint(s) remain open in backlog (${Math.round(openRatio * 100)}% open).`);
    } else if (agg.unresolved === 1) {
      reasons.push('1 unresolved complaint currently open.');
    }
    if (pairs >= 1) {
      reasons.push(`${pairs} recurring complaint pair(s) within 350m indicate repeated local reporting.`);
    }
    if (agg.reopened >= 1) {
      reasons.push(`${agg.reopened} previously reopened ticket(s) suggest possible incomplete repairs.`);
    }
    if (agg.critHigh >= 2) {
      reasons.push(`${agg.critHigh} complaint(s) flagged CRITICAL or HIGH severity.`);
    }
    if (inActiveHotspot) {
      reasons.push(`Overlaps active M3 DBSCAN hotspot (${hotspotLabel || 'Clustered Zone'}).`);
    }
    if (reasons.length === 0) {
      reasons.push('Steady low-volume reporting pattern within normal baseline range.');
    }

    const fc = forecastWeeklySeriesTs(agg.weekly, horizonDays);

    wardRisks.push({
      ward: agg.ward,
      category: agg.category,
      departmentName: deptName,
      riskScore,
      riskLevel,
      dominantTrend,
      confidenceLabel,
      totalComplaints: agg.total,
      recentWindowCount: agg.recent,
      priorWindowCount: agg.prior,
      growthRatePct: growthPct,
      unresolvedCount: agg.unresolved,
      reopenedCount: agg.reopened,
      criticalHighCount: agg.critHigh,
      recurringProximityPairs: pairs,
      inActiveHotspot,
      hotspotLabel,
      forecastNextHorizon: fc.forecastNextHorizon,
      forecastLower: fc.forecastLower,
      forecastUpper: fc.forecastUpper,
      forecastModel: fc.modelUsed,
      reasons,
      factorBreakdown: [
        { key: 'frequency', label: 'Historical Frequency', score: freqScore, maxScore: 22, detail: `${agg.total} total ticket(s)` },
        { key: 'growth', label: 'Recent Growth Momentum', score: growthScore, maxScore: 24, detail: `${agg.prior} -> ${agg.recent} (${growthPct >= 0 ? '+' : ''}${Math.round(growthPct)}%)` },
        { key: 'backlog', label: 'Unresolved Backlog', score: backlogScore, maxScore: 22, detail: `${agg.unresolved} open (${Math.round(openRatio * 100)}%)` },
        { key: 'severity', label: 'Severity & Reopens', score: severityScore, maxScore: 18, detail: `${agg.critHigh} high/crit, ${agg.reopened} reopened` },
        { key: 'spatial', label: 'Recurring Locations', score: spatialScore, maxScore: 14, detail: `${pairs} pair(s) ≤350m${inActiveHotspot ? ' + hotspot' : ''}` },
      ],
      weeklySeries: agg.weekly.map((count, i) => ({ weekLabel: weekLabels[i], count })),
    });
  }

  wardRisks.sort((a, b) => {
    if (b.riskScore !== a.riskScore) return b.riskScore - a.riskScore;
    if (b.forecastNextHorizon !== a.forecastNextHorizon) return b.forecastNextHorizon - a.forecastNextHorizon;
    return b.totalComplaints - a.totalComplaints;
  });

  const categorySummary = Array.from(categoryMap.entries())
    .map(([category, st]) => {
      const cFc = forecastWeeklySeriesTs(st.weekly, horizonDays);
      return {
        category,
        total: st.total,
        unresolved: st.unresolved,
        growthRatePct: round1(((st.recent - st.prior) / Math.max(st.prior, 1)) * 100),
        projectedNextHorizon: cFc.forecastNextHorizon,
        forecastLower: cFc.forecastLower,
        forecastUpper: cFc.forecastUpper,
      };
    })
    .sort((a, b) => b.projectedNextHorizon - a.projectedNextHorizon || b.total - a.total)
    .slice(0, 10);

  return {
    ok: true,
    modelVersion: TS_RISK_MODEL_VERSION,
    provider: 'ts-risk-fallback',
    disclaimer: RISK_DISCLAIMER,
    lookbackDays,
    horizonDays,
    compareWindowDays: compareDays,
    totalAnalyzed,
    cohortCount: wardRisks.length,
    criticalCount: wardRisks.filter((w) => w.riskLevel === 'CRITICAL').length,
    highCount: wardRisks.filter((w) => w.riskLevel === 'HIGH').length,
    elevatedCount: wardRisks.filter((w) => w.riskLevel === 'ELEVATED').length,
    lowCount: wardRisks.filter((w) => w.riskLevel === 'LOW').length,
    recurringLocationCohorts: wardRisks.filter((w) => w.recurringProximityPairs > 0).length,
    wardRisks,
    categorySummary,
    cityWeeklySeries: cityWeekly.map((count, i) => ({ weekLabel: weekLabels[i], count })),
    cityForecast: forecastWeeklySeriesTs(cityWeekly, horizonDays),
    inferenceMs: Math.max(1, Date.now() - started),
  };
}

async function callPythonRiskAnalyze(
  records: RiskRecordInput[],
  hotspots: RiskHotspotInput[],
  lookbackDays: number,
  horizonDays: number,
): Promise<RiskAnalysisResult | null> {
  const baseUrl = getMlServiceUrl();
  if (!baseUrl) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const secret = process.env.ML_SERVICE_SECRET?.trim();
    if (secret) headers.Authorization = `Bearer ${secret}`;

    const res = await fetch(`${baseUrl}/api/v1/risk/analyze`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({ records, hotspots, lookbackDays, horizonDays }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const parsed = pythonRiskResponseSchema.safeParse(json);
    if (!parsed.success || !parsed.data.ok) return null;
    return parsed.data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function resolveRiskScope(actor: RiskActorContext, requestedDeptId?: string) {
  if (!RISK_ALLOWED_ROLES.includes(actor.role as (typeof RISK_ALLOWED_ROLES)[number])) {
    return { ok: false as const, error: 'Forbidden: Only Admin or Department Head staff may access predictive risk intelligence.' };
  }
  const municipalityId = actor.role === 'SUPER_ADMIN' ? undefined : actor.municipalityId ?? undefined;
  const departmentId =
    actor.role === 'DEPARTMENT_HEAD' ? actor.departmentId ?? undefined : requestedDeptId || undefined;
  return { ok: true as const, municipalityId, departmentId };
}

export async function computeCivicRiskIntelligence(
  actor: RiskActorContext,
  params: {
    lookbackDays?: number;
    horizonDays?: number;
    departmentId?: string;
    riskLevel?: 'ALL' | 'CRITICAL' | 'HIGH' | 'ELEVATED' | 'LOW';
    ward?: string;
    persistSnapshot?: boolean;
  } = {},
) {
  const scope = resolveRiskScope(actor, params.departmentId);
  if (!scope.ok) {
    return { ok: false as const, statusCode: 403, error: scope.error };
  }

  const lookbackDays = Math.max(14, Math.min(365, params.lookbackDays ?? 90));
  const horizonDays = Math.max(7, Math.min(90, params.horizonDays ?? 30));
  const since = new Date(Date.now() - lookbackDays * 86_400_000);

  const where: Prisma.ComplaintWhereInput = { createdAt: { gte: since } };
  if (scope.municipalityId) where.municipalityId = scope.municipalityId;
  if (scope.departmentId) where.departmentId = scope.departmentId;

  const [rows, hotspotRows, recentSnapshots] = await Promise.all([
    prisma.complaint.findMany({
      where,
      take: 2500,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        status: true,
        priority: true,
        reopenCount: true,
        createdAt: true,
        resolvedAt: true,
        category: { select: { name: true } },
        department: { select: { name: true } },
        municipality: { select: { name: true, city: true, state: true } },
        location: { select: { latitude: true, longitude: true, address: true, ward: true } },
      },
    }),
    prisma.geoHotspotSnapshot.findMany({
      where: {
        ...(scope.municipalityId ? { municipalityId: scope.municipalityId } : {}),
        ...(scope.departmentId ? { departmentId: scope.departmentId } : {}),
      },
      orderBy: { computedAt: 'desc' },
      take: 25,
      select: {
        label: true,
        centroidLatitude: true,
        centroidLongitude: true,
        radiusMeters: true,
      },
    }),
    prisma.civicRiskSnapshot.findMany({
      where: {
        ...(scope.municipalityId ? { municipalityId: scope.municipalityId } : {}),
        ...(scope.departmentId ? { departmentId: scope.departmentId } : {}),
      },
      orderBy: [{ computedAt: 'desc' }, { riskScore: 'desc' }],
      take: 20,
      select: {
        id: true,
        runKey: true,
        ward: true,
        category: true,
        riskScore: true,
        riskLevel: true,
        forecastNextHorizon: true,
        provider: true,
        computedAt: true,
      },
    }),
  ]);

  const records: RiskRecordInput[] = rows.map((r) => ({
    id: r.id,
    ward: r.location?.ward?.trim() || extractWardLabel(r.location?.address, r.municipality),
    categoryName: r.category?.name?.trim() || 'Uncategorized',
    departmentName: r.department?.name?.trim() || 'General Triage',
    status: r.status,
    priority: r.priority || 'MEDIUM',
    reopenCount: r.reopenCount ?? 0,
    latitude: r.location?.latitude ?? null,
    longitude: r.location?.longitude ?? null,
    createdAt: r.createdAt.toISOString(),
    resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
  }));

  const hotspots: RiskHotspotInput[] = hotspotRows.map((h) => ({
    label: h.label,
    centroidLatitude: h.centroidLatitude,
    centroidLongitude: h.centroidLongitude,
    radiusMeters: h.radiusMeters,
  }));

  const pythonOut = await callPythonRiskAnalyze(records, hotspots, lookbackDays, horizonDays);
  const analysis = pythonOut ?? runTsRiskFallback(records, { hotspots, lookbackDays, horizonDays });

  let savedRunKey: string | null = null;
  let savedCount = 0;
  if (params.persistSnapshot && analysis.wardRisks.length > 0) {
    savedRunKey = `risk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const toPersist = analysis.wardRisks.slice(0, 25);
    await prisma.civicRiskSnapshot.createMany({
      data: toPersist.map((item) => ({
        runKey: savedRunKey!,
        municipalityId: scope.municipalityId ?? null,
        departmentId: scope.departmentId ?? null,
        ward: item.ward.slice(0, 120),
        category: item.category.slice(0, 120),
        departmentName: item.departmentName.slice(0, 120),
        modelVersion: analysis.modelVersion.slice(0, 64),
        provider: analysis.provider.slice(0, 48),
        riskScore: item.riskScore,
        riskLevel: item.riskLevel,
        lookbackDays: analysis.lookbackDays,
        horizonDays: analysis.horizonDays,
        totalComplaints: item.totalComplaints,
        recentWindowCount: item.recentWindowCount,
        priorWindowCount: item.priorWindowCount,
        growthRatePct: item.growthRatePct,
        unresolvedCount: item.unresolvedCount,
        reopenedCount: item.reopenedCount,
        criticalHighCount: item.criticalHighCount,
        recurringProximityPairs: item.recurringProximityPairs,
        inActiveHotspot: item.inActiveHotspot,
        forecastNextHorizon: item.forecastNextHorizon,
        forecastLower: item.forecastLower,
        forecastUpper: item.forecastUpper,
        dominantTrend: item.dominantTrend,
        confidenceLabel: item.confidenceLabel,
        reasonsJson: item.reasons as unknown as Prisma.InputJsonValue,
        factorBreakdownJson: item.factorBreakdown as unknown as Prisma.InputJsonValue,
        weeklySeriesJson: item.weeklySeries as unknown as Prisma.InputJsonValue,
        disclaimer: analysis.disclaimer,
        computedByUserId: actor.id,
      })),
    });
    savedCount = toPersist.length;

    await addAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      action: 'CIVIC_RISK_SNAPSHOT_CREATED',
      entityType: 'CivicRiskSnapshot',
      targetId: savedRunKey,
      targetName: savedRunKey,
      metadata: {
        savedCount,
        provider: analysis.provider,
        modelVersion: analysis.modelVersion,
        lookbackDays,
        horizonDays,
        criticalCount: analysis.criticalCount,
        highCount: analysis.highCount,
      },
    }).catch(() => {});
  }

  let filteredRisks = analysis.wardRisks;
  if (params.riskLevel && params.riskLevel !== 'ALL') {
    filteredRisks = filteredRisks.filter((w) => w.riskLevel === params.riskLevel);
  }
  if (params.ward?.trim()) {
    const q = params.ward.trim().toLowerCase();
    filteredRisks = filteredRisks.filter(
      (w) => w.ward.toLowerCase().includes(q) || w.category.toLowerCase().includes(q),
    );
  }

  return {
    ok: true as const,
    scope: {
      municipalityLocked: Boolean(scope.municipalityId),
      departmentId: scope.departmentId ?? null,
    },
    analysis: {
      ...analysis,
      wardRisks: filteredRisks,
    },
    savedSnapshot: savedRunKey ? { runKey: savedRunKey, count: savedCount } : null,
    recentSnapshots: recentSnapshots.map((s) => ({
      ...s,
      computedAt: s.computedAt.toISOString(),
    })),
  };
}

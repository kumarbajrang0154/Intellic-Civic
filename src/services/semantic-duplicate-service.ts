import { ComplaintStatus, DuplicateReviewStatus } from '@prisma/client';
import { z } from 'zod';
import { addAuditLog } from '@/lib/audit-store';
import { createNotification } from '@/lib/notifications-store';
import prisma from '@/lib/prisma';
import { sanitizeAiErrorMessage } from '@/services/gemini-service';
import {
  getMlServiceUrl,
  normalizeCivicConceptsTs,
} from '@/services/ai-intelligence-service';
import {
  ACTIVE_COMPLAINT_STATUS_LIST,
  DUPLICATE_ALLOWED_ROLES,
  DUPLICATE_MAX_GEO_DISTANCE_METERS,
  calculateHaversineDistanceMeters,
  computeTokenJaccardSimilarity,
  tokenizeForSimilarity,
} from '@/services/duplicate-service';

export const SEMANTIC_DUPLICATE_MODEL_VERSION = 'm2-semantic-multifactor-v1.0.0';
export const DEFAULT_DUPLICATE_THRESHOLD = 0.45;
export const DEFAULT_MAX_TEMPORAL_DAYS = 45;
export const MAX_SEMANTIC_DUPLICATE_RESULTS = 8;

const duplicateMatchSchema = z.object({
  id: z.string().nullable().optional(),
  ticketId: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  status: z.string().nullable().optional(),
  categoryId: z.string().nullable().optional(),
  categoryName: z.string().nullable().optional(),
  departmentId: z.string().nullable().optional(),
  departmentName: z.string().nullable().optional(),
  sameDepartment: z.boolean().default(false),
  categoryMatch: z.boolean().default(false),
  semanticScore: z.number(),
  lexicalScore: z.number(),
  geoScore: z.number().nullable().optional(),
  distanceMeters: z.number().nullable().optional(),
  temporalScore: z.number().nullable().optional(),
  hoursApart: z.number().nullable().optional(),
  similarityScore: z.number(),
  reasons: z.array(z.string()).default([]),
  cautions: z.array(z.string()).default([]),
  latitude: z.number().nullable().optional(),
  longitude: z.number().nullable().optional(),
  createdAt: z.string().nullable().optional(),
});

const clusterSuggestionSchema = z.object({
  canonicalTitle: z.string().nullable().optional(),
  recommendedPrimaryId: z.string().nullable().optional(),
  recommendedPrimaryTicketId: z.string().nullable().optional(),
  memberComplaintIds: z.array(z.string()).default([]),
  memberCount: z.number().int().nonnegative(),
  averageSimilarity: z.number(),
  centroidLatitude: z.number().nullable().optional(),
  centroidLongitude: z.number().nullable().optional(),
});

const mlDuplicateResponseSchema = z.object({
  ok: z.boolean(),
  modelVersion: z.string(),
  semanticBackend: z.string(),
  mode: z.string(),
  inferenceMs: z.number().int().nonnegative(),
  matches: z.array(duplicateMatchSchema),
  clusters: z.array(clusterSuggestionSchema).default([]),
});

export type MlDuplicateMatch = z.infer<typeof duplicateMatchSchema>;
export type MlClusterSuggestion = z.infer<typeof clusterSuggestionSchema>;

export interface SemanticDuplicateCandidatePayload {
  id?: string | null;
  ticketId?: string | null;
  title: string;
  description: string;
  status?: string | null;
  categoryId?: string | null;
  category?: string | null;
  departmentId?: string | null;
  departmentName?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  createdAt?: string | null;
}

export interface EnrichedDuplicateCandidate {
  complaintId: string;
  ticketId: string;
  title: string;
  status: string;
  categoryId: string | null;
  categoryName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  sameDepartment: boolean;
  categoryMatch: boolean;
  semanticScore: number;
  lexicalScore: number;
  geoScore: number | null;
  distanceMeters: number | null;
  temporalScore: number | null;
  hoursApart: number | null;
  similarityScore: number;
  reasons: string[];
  cautions: string[];
  reviewStatus: DuplicateReviewStatus;
  reviewNotes: string | null;
  reviewedAt: string | null;
  clusterId: string | null;
  clusterCode: string | null;
  createdAt: string | null;
}

export interface ComplaintClusterSummary {
  id: string;
  clusterCode: string;
  title: string;
  primaryComplaintId: string | null;
  categoryId: string | null;
  categoryName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  centroidLatitude: number | null;
  centroidLongitude: number | null;
  isActive: boolean;
  memberCount: number;
  members: Array<{
    id: string;
    ticketId: string;
    title: string;
    status: string;
    priority: string | null;
    createdAt: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

function parseDateSafe(val: string | Date | null | undefined): Date | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function computeGeoProximityScore(
  distanceMeters: number | null,
  maxDistanceMeters: number = DUPLICATE_MAX_GEO_DISTANCE_METERS,
): number | null {
  if (distanceMeters === null || !Number.isFinite(distanceMeters)) return null;
  if (maxDistanceMeters <= 0 || distanceMeters > maxDistanceMeters) return 0;
  const scale = Math.max(120, 0.35 * maxDistanceMeters);
  return Math.round(Math.exp(-Math.pow(distanceMeters / scale, 2)) * 10000) / 10000;
}

export function computeTemporalProximityScore(
  tsA: Date | null,
  tsB: Date | null,
  maxTemporalDays: number = DEFAULT_MAX_TEMPORAL_DAYS,
): { score: number | null; hoursApart: number | null } {
  if (!tsA || !tsB) return { score: null, hoursApart: null };
  const hoursApart = Math.round((Math.abs(tsA.getTime() - tsB.getTime()) / 3_600_000) * 100) / 100;
  const daysApart = hoursApart / 24;
  if (daysApart > maxTemporalDays) {
    return { score: 0, hoursApart };
  }
  const decay = Math.exp((-Math.LN2 * daysApart) / 14);
  return {
    score: Math.round(Math.max(0, Math.min(1, decay)) * 10000) / 10000,
    hoursApart,
  };
}

/**
 * Queries FastAPI Sentence-Transformer duplicate endpoint with strict timeout & validation.
 */
export async function callPythonDuplicateScorer(params: {
  query: SemanticDuplicateCandidatePayload;
  candidates: SemanticDuplicateCandidatePayload[];
  mode?: 'text_only' | 'text_category' | 'text_category_geo' | 'text_category_geo_time';
  threshold?: number;
  limit?: number;
  maxDistanceMeters?: number;
  maxTemporalDays?: number;
  timeoutMs?: number;
}) {
  const baseUrl = getMlServiceUrl();
  if (!baseUrl) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 12000);

  try {
    const secret = process.env.ML_SERVICE_SECRET?.trim();
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/v1/duplicates/score`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
      },
      body: JSON.stringify({
        query: params.query,
        candidates: params.candidates.slice(0, 80),
        mode: params.mode ?? 'text_category_geo_time',
        threshold: params.threshold ?? DEFAULT_DUPLICATE_THRESHOLD,
        limit: params.limit ?? MAX_SEMANTIC_DUPLICATE_RESULTS,
        maxDistanceMeters: params.maxDistanceMeters ?? DUPLICATE_MAX_GEO_DISTANCE_METERS,
        maxTemporalDays: params.maxTemporalDays ?? DEFAULT_MAX_TEMPORAL_DAYS,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      console.warn(`[SemanticDuplicate] Python scorer HTTP ${res.status}`);
      return null;
    }
    const json = await res.json();
    const parsed = mlDuplicateResponseSchema.safeParse(json);
    if (!parsed.success) {
      console.warn('[SemanticDuplicate] Invalid Python duplicate response schema');
      return null;
    }
    return parsed.data;
  } catch (err) {
    console.warn('[SemanticDuplicate] Python scorer fallback triggered:', sanitizeAiErrorMessage(err));
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * TypeScript multi-signal fallback using Hinglish civic concept expansion, character+word overlap,
 * category matching, Gaussian Haversine distance, and temporal half-life decay.
 */
export function scoreCandidatesWithTsFallback(params: {
  query: SemanticDuplicateCandidatePayload;
  candidates: SemanticDuplicateCandidatePayload[];
  threshold?: number;
  limit?: number;
  maxDistanceMeters?: number;
  maxTemporalDays?: number;
}) {
  const start = Date.now();
  const threshold = params.threshold ?? DEFAULT_DUPLICATE_THRESHOLD;
  const maxDist = params.maxDistanceMeters ?? DUPLICATE_MAX_GEO_DISTANCE_METERS;
  const maxDays = params.maxTemporalDays ?? DEFAULT_MAX_TEMPORAL_DAYS;
  const limit = Math.min(25, Math.max(1, params.limit ?? MAX_SEMANTIC_DUPLICATE_RESULTS));

  const qRaw = `${params.query.title} ${params.query.description}`.trim();
  const qNorm = normalizeCivicConceptsTs(qRaw);
  const qNormTokens = tokenizeForSimilarity(qNorm);
  const qTs = parseDateSafe(params.query.createdAt) ?? new Date();
  const qCatId = (params.query.categoryId || '').trim().toLowerCase();
  const qCatName = (params.query.category || '').trim().toLowerCase();
  const qDept = (params.query.departmentId || '').trim().toLowerCase();

  const matches: MlDuplicateMatch[] = [];

  for (const cand of params.candidates) {
    if (params.query.id && cand.id && params.query.id === cand.id) continue;

    const cRaw = `${cand.title} ${cand.description}`.trim();
    const cNorm = normalizeCivicConceptsTs(cRaw);
    const cNormTokens = tokenizeForSimilarity(cNorm);

    const rawLex = computeTokenJaccardSimilarity(qRaw, cRaw);

    let normInter = 0;
    qNormTokens.forEach((tok) => {
      if (cNormTokens.has(tok)) normInter += 1;
    });
    const normDice =
      qNormTokens.size > 0 && cNormTokens.size > 0
        ? (2 * normInter) / (qNormTokens.size + cNormTokens.size)
        : 0;
    const normOverlap =
      qNormTokens.size > 0 && cNormTokens.size > 0
        ? normInter / Math.min(qNormTokens.size, cNormTokens.size)
        : 0;
    const conceptBlend = 0.55 * normDice + 0.45 * normOverlap;
    const semanticApprox = Math.round(Math.min(1, Math.max(rawLex, conceptBlend)) * 10000) / 10000;

    const cCatId = (cand.categoryId || '').trim().toLowerCase();
    const cCatName = (cand.category || '').trim().toLowerCase();
    const cDept = (cand.departmentId || '').trim().toLowerCase();
    let categoryKnown = false;
    let categoryMatch = false;
    if (qCatId && cCatId) {
      categoryKnown = true;
      categoryMatch = qCatId === cCatId;
    } else if (qCatName && cCatName) {
      categoryKnown = true;
      categoryMatch = qCatName === cCatName;
    }
    const deptMatch = Boolean(qDept && cDept && qDept === cDept);
    const catSignal = categoryMatch ? 1 : deptMatch ? 0.75 : categoryKnown ? 0 : 0.5;

    let distanceMeters: number | null = null;
    if (
      typeof params.query.latitude === 'number' &&
      typeof params.query.longitude === 'number' &&
      typeof cand.latitude === 'number' &&
      typeof cand.longitude === 'number'
    ) {
      distanceMeters =
        Math.round(
          calculateHaversineDistanceMeters(
            params.query.latitude,
            params.query.longitude,
            cand.latitude,
            cand.longitude,
          ) * 100,
        ) / 100;
    }

    const geoScore = computeGeoProximityScore(distanceMeters, maxDist);
    const { score: temporalScore, hoursApart } = computeTemporalProximityScore(
      qTs,
      parseDateSafe(cand.createdAt),
      maxDays,
    );

    let combined: number;
    if (semanticApprox < 0.22) {
      combined = semanticApprox * 0.5;
    } else {
      const weighted: Array<[number, number]> = [
        [0.56, semanticApprox],
        [0.09, catSignal],
      ];
      if (geoScore !== null) weighted.push([0.23, geoScore]);
      if (temporalScore !== null) weighted.push([0.12, temporalScore]);
      const denom = weighted.reduce((acc, [w]) => acc + w, 0);
      combined = weighted.reduce((acc, [w, v]) => acc + w * v, 0) / denom;

      if (distanceMeters !== null && distanceMeters > maxDist) combined *= 0.3;
      if (hoursApart !== null && hoursApart / 24 > maxDays) combined *= 0.38;
      if (categoryKnown && !categoryMatch && !deptMatch) combined *= 0.62;
    }

    combined = Math.round(Math.max(0, Math.min(1, combined)) * 10000) / 10000;
    if (combined < threshold) continue;

    const reasons: string[] = [];
    const cautions: string[] = [];
    if (semanticApprox >= 0.55) {
      reasons.push(`Normalized concept match (${Math.round(semanticApprox * 100)}%)`);
    }
    if (rawLex >= 0.3) {
      reasons.push(`Shared keywords (${Math.round(rawLex * 100)}%)`);
    }
    if (categoryMatch || deptMatch) {
      reasons.push('Same civic issue category/department');
    } else if (categoryKnown) {
      cautions.push('Different complaint category');
    }
    if (distanceMeters !== null) {
      if (distanceMeters <= maxDist) {
        reasons.push(`Nearby location (${Math.round(distanceMeters)}m apart)`);
      } else {
        cautions.push(`Distant location (${(distanceMeters / 1000).toFixed(2)} km apart)`);
      }
    }
    if (hoursApart !== null && hoursApart <= 72) {
      reasons.push(`Reported within ${Math.max(1, Math.round(hoursApart))}h window`);
    }

    matches.push({
      id: cand.id ?? null,
      ticketId: cand.ticketId ?? null,
      title: cand.title,
      status: cand.status ?? null,
      categoryId: cand.categoryId ?? null,
      categoryName: cand.category ?? null,
      departmentId: cand.departmentId ?? null,
      departmentName: cand.departmentName ?? null,
      sameDepartment: deptMatch,
      categoryMatch,
      semanticScore: semanticApprox,
      lexicalScore: Math.round(rawLex * 10000) / 10000,
      geoScore,
      distanceMeters,
      temporalScore,
      hoursApart,
      similarityScore: combined,
      reasons,
      cautions,
      latitude: cand.latitude ?? null,
      longitude: cand.longitude ?? null,
      createdAt: cand.createdAt ?? null,
    });
  }

  matches.sort((a, b) => b.similarityScore - a.similarityScore);
  const top = matches.slice(0, limit);

  const clusters: MlClusterSuggestion[] = [];
  const strong = top.filter((m) => m.similarityScore >= 0.56);
  if (strong.length > 0) {
    const lats = [params.query.latitude, ...strong.map((m) => m.latitude)].filter(
      (v): v is number => typeof v === 'number',
    );
    const lngs = [params.query.longitude, ...strong.map((m) => m.longitude)].filter(
      (v): v is number => typeof v === 'number',
    );
    clusters.push({
      canonicalTitle: strong[0].title || params.query.title,
      recommendedPrimaryId: strong[0].id ?? null,
      recommendedPrimaryTicketId: strong[0].ticketId ?? null,
      memberComplaintIds: strong.map((m) => m.id).filter((id): id is string => Boolean(id)),
      memberCount: strong.length + (params.query.id ? 1 : 0),
      averageSimilarity:
        Math.round((strong.reduce((acc, m) => acc + m.similarityScore, 0) / strong.length) * 10000) / 10000,
      centroidLatitude: lats.length ? lats.reduce((a, b) => a + b, 0) / lats.length : null,
      centroidLongitude: lngs.length ? lngs.reduce((a, b) => a + b, 0) / lngs.length : null,
    });
  }

  return {
    ok: true,
    modelVersion: `${SEMANTIC_DUPLICATE_MODEL_VERSION}-ts-fallback`,
    semanticBackend: 'ts-multifactor-fallback',
    mode: 'text_category_geo_time',
    inferenceMs: Math.max(1, Date.now() - start),
    matches: top,
    clusters,
  };
}

/**
 * Shared scoring entry point trying Python Sentence-Transformer engine first,
 * falling back cleanly to TypeScript multi-signal scoring if Python ML is offline.
 */
export async function scoreSemanticDuplicates(params: {
  query: SemanticDuplicateCandidatePayload;
  candidates: SemanticDuplicateCandidatePayload[];
  threshold?: number;
  limit?: number;
  maxDistanceMeters?: number;
  maxTemporalDays?: number;
}) {
  if (params.candidates.length === 0) {
    return {
      ok: true,
      modelVersion: SEMANTIC_DUPLICATE_MODEL_VERSION,
      semanticBackend: 'none',
      mode: 'text_category_geo_time',
      inferenceMs: 0,
      matches: [] as MlDuplicateMatch[],
      clusters: [] as MlClusterSuggestion[],
    };
  }

  const pyRes = await callPythonDuplicateScorer(params);
  if (pyRes) {
    return pyRes;
  }

  return scoreCandidatesWithTsFallback(params);
}

/**
 * Upserts top detected semantic matches into `duplicate_matches` while preserving
 * any existing human review status (CONFIRMED_DUPLICATE / LINKED_RELATED / DISMISSED).
 */
export async function persistDuplicateMatches(
  complaintId: string,
  matches: MlDuplicateMatch[],
  modelVersion: string,
  semanticBackend: string,
): Promise<void> {
  const persistable = matches.filter((m) => Boolean(m.id) && m.id !== complaintId);
  if (persistable.length === 0) return;

  for (const m of persistable) {
    const matchedId = m.id!;
    const explanationJson = {
      semanticBackend,
      reasons: m.reasons,
      cautions: m.cautions,
      hoursApart: m.hoursApart ?? null,
    };

    try {
      await prisma.duplicateMatch.upsert({
        where: {
          complaintId_matchedComplaintId: {
            complaintId,
            matchedComplaintId: matchedId,
          },
        },
        update: {
          similarityScore: m.similarityScore,
          semanticScore: m.semanticScore,
          lexicalScore: m.lexicalScore,
          categoryMatch: m.categoryMatch,
          geoScore: m.geoScore ?? null,
          geoDistanceMeters: m.distanceMeters ?? null,
          temporalScore: m.temporalScore ?? null,
          modelVersion,
          explanationJson,
        },
        create: {
          complaintId,
          matchedComplaintId: matchedId,
          similarityScore: m.similarityScore,
          semanticScore: m.semanticScore,
          lexicalScore: m.lexicalScore,
          categoryMatch: m.categoryMatch,
          geoScore: m.geoScore ?? null,
          geoDistanceMeters: m.distanceMeters ?? null,
          temporalScore: m.temporalScore ?? null,
          modelVersion,
          reviewStatus: DuplicateReviewStatus.PENDING_REVIEW,
          explanationJson,
        },
      });
    } catch {
      // Non-fatal if candidate was concurrently deleted or schema pending
    }
  }
}

export async function generateClusterCode(): Promise<string> {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `CLU-${stamp}-${rand}`;
}

/**
 * Fetches full persisted + live duplicate candidates and cluster info for staff review.
 * Never leaks citizen PII (omits citizen name/mobile/email and street address).
 */
export async function getComplaintDuplicatesAndCluster(
  complaintId: string,
  actor: { id?: string; role: string; departmentId?: string | null; municipalityId?: string | null },
  opts?: { refresh?: boolean; threshold?: number; limit?: number },
): Promise<
  | { ok: false; statusCode: 403 | 404; error: string }
  | {
      ok: true;
      target: {
        id: string;
        ticketId: string;
        title: string;
        status: ComplaintStatus;
        departmentId: string | null;
        clusterId: string | null;
      };
      duplicates: EnrichedDuplicateCandidate[];
      cluster: ComplaintClusterSummary | null;
      clusters: MlClusterSuggestion[];
      semanticBackend: string;
      modelVersion: string;
      inferenceMs: number;
    }
> {
  if (!DUPLICATE_ALLOWED_ROLES.includes(actor.role as (typeof DUPLICATE_ALLOWED_ROLES)[number])) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Forbidden: insufficient permissions to inspect duplicate candidates',
    };
  }

  const target = await prisma.complaint.findUnique({
    where: { id: complaintId },
    select: {
      id: true,
      ticketId: true,
      title: true,
      description: true,
      status: true,
      categoryId: true,
      departmentId: true,
      municipalityId: true,
      clusterId: true,
      createdAt: true,
      category: { select: { name: true } },
      department: { select: { name: true } },
      location: { select: { latitude: true, longitude: true } },
      duplicateMatches: {
        orderBy: { similarityScore: 'desc' },
        take: 15,
        include: {
          matchedComplaint: {
            select: {
              id: true,
              ticketId: true,
              title: true,
              status: true,
              categoryId: true,
              departmentId: true,
              clusterId: true,
              createdAt: true,
              category: { select: { name: true } },
              department: { select: { name: true } },
              cluster: { select: { clusterCode: true } },
            },
          },
        },
      },
      cluster: {
        include: {
          category: { select: { id: true, name: true } },
          department: { select: { id: true, name: true } },
          complaints: {
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              ticketId: true,
              title: true,
              status: true,
              priority: true,
              createdAt: true,
            },
          },
        },
      },
    },
  });

  if (!target) {
    return { ok: false, statusCode: 404, error: 'Complaint not found' };
  }

  if (actor.role === 'DEPARTMENT_HEAD') {
    if (!actor.departmentId || (target.departmentId && target.departmentId !== actor.departmentId)) {
      return { ok: false, statusCode: 403, error: 'Forbidden: complaint belongs to another department' };
    }
  }

  let semanticBackend = 'persisted-cache';
  let modelVersion = SEMANTIC_DUPLICATE_MODEL_VERSION;
  let inferenceMs = 0;
  let clusterSuggestions: MlClusterSuggestion[] = [];

  const shouldScan = opts?.refresh === true || target.duplicateMatches.length === 0;
  if (shouldScan) {
    const candidateWhere: Record<string, unknown> = {
      id: { not: target.id },
      status: { in: ACTIVE_COMPLAINT_STATUS_LIST },
    };
    if (actor.role === 'DEPARTMENT_HEAD' && actor.departmentId) {
      candidateWhere.departmentId = actor.departmentId;
    } else if (target.municipalityId) {
      candidateWhere.municipalityId = target.municipalityId;
    }

    const candidates = await prisma.complaint.findMany({
      where: candidateWhere,
      orderBy: { createdAt: 'desc' },
      take: 80,
      select: {
        id: true,
        ticketId: true,
        title: true,
        description: true,
        status: true,
        categoryId: true,
        departmentId: true,
        createdAt: true,
        category: { select: { name: true } },
        department: { select: { name: true } },
        location: { select: { latitude: true, longitude: true } },
      },
    });

    const scored = await scoreSemanticDuplicates({
      query: {
        id: target.id,
        ticketId: target.ticketId,
        title: target.title,
        description: target.description,
        status: target.status,
        categoryId: target.categoryId,
        category: target.category?.name ?? null,
        departmentId: target.departmentId,
        departmentName: target.department?.name ?? null,
        latitude: target.location?.latitude ?? null,
        longitude: target.location?.longitude ?? null,
        createdAt: target.createdAt.toISOString(),
      },
      candidates: candidates.map((c) => ({
        id: c.id,
        ticketId: c.ticketId,
        title: c.title,
        description: c.description,
        status: c.status,
        categoryId: c.categoryId,
        category: c.category?.name ?? null,
        departmentId: c.departmentId,
        departmentName: c.department?.name ?? null,
        latitude: c.location?.latitude ?? null,
        longitude: c.location?.longitude ?? null,
        createdAt: c.createdAt.toISOString(),
      })),
      threshold: opts?.threshold ?? DEFAULT_DUPLICATE_THRESHOLD,
      limit: opts?.limit ?? MAX_SEMANTIC_DUPLICATE_RESULTS,
    });

    semanticBackend = scored.semanticBackend;
    modelVersion = scored.modelVersion;
    inferenceMs = scored.inferenceMs;
    clusterSuggestions = scored.clusters;

    await persistDuplicateMatches(target.id, scored.matches, scored.modelVersion, scored.semanticBackend);
  }

  // Re-read persisted rows so reviewStatus & cluster linkages are fresh
  const freshMatches = await prisma.duplicateMatch.findMany({
    where: { complaintId: target.id },
    orderBy: { similarityScore: 'desc' },
    take: opts?.limit ?? MAX_SEMANTIC_DUPLICATE_RESULTS,
    include: {
      matchedComplaint: {
        select: {
          id: true,
          ticketId: true,
          title: true,
          status: true,
          categoryId: true,
          departmentId: true,
          clusterId: true,
          createdAt: true,
          category: { select: { name: true } },
          department: { select: { name: true } },
          cluster: { select: { clusterCode: true } },
        },
      },
    },
  });

  const duplicates: EnrichedDuplicateCandidate[] = freshMatches.map((row) => {
    const exp = (row.explanationJson && typeof row.explanationJson === 'object' ? row.explanationJson : {}) as Record<
      string,
      any
    >;
    if (exp.semanticBackend && semanticBackend === 'persisted-cache') {
      semanticBackend = String(exp.semanticBackend);
    }
    if (row.modelVersion) {
      modelVersion = row.modelVersion;
    }

    return {
      complaintId: row.matchedComplaint.id,
      ticketId: row.matchedComplaint.ticketId,
      title: row.matchedComplaint.title,
      status: row.matchedComplaint.status,
      categoryId: row.matchedComplaint.categoryId ?? null,
      categoryName: row.matchedComplaint.category?.name ?? null,
      departmentId: row.matchedComplaint.departmentId ?? null,
      departmentName: row.matchedComplaint.department?.name ?? null,
      sameDepartment: Boolean(
        target.departmentId &&
          row.matchedComplaint.departmentId &&
          target.departmentId === row.matchedComplaint.departmentId,
      ),
      categoryMatch: row.categoryMatch,
      semanticScore: row.semanticScore ?? row.similarityScore,
      lexicalScore: row.lexicalScore ?? 0,
      geoScore: row.geoScore ?? null,
      distanceMeters: row.geoDistanceMeters ?? null,
      temporalScore: row.temporalScore ?? null,
      hoursApart: typeof exp.hoursApart === 'number' ? exp.hoursApart : null,
      similarityScore: row.similarityScore,
      reasons: Array.isArray(exp.reasons) ? exp.reasons : [],
      cautions: Array.isArray(exp.cautions) ? exp.cautions : [],
      reviewStatus: row.reviewStatus,
      reviewNotes: row.reviewNotes ?? null,
      reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
      clusterId: row.matchedComplaint.clusterId ?? null,
      clusterCode: row.matchedComplaint.cluster?.clusterCode ?? null,
      createdAt: row.matchedComplaint.createdAt.toISOString(),
    };
  });

  const cluster: ComplaintClusterSummary | null = target.cluster
    ? {
        id: target.cluster.id,
        clusterCode: target.cluster.clusterCode,
        title: target.cluster.title,
        primaryComplaintId: target.cluster.primaryComplaintId ?? null,
        categoryId: target.cluster.categoryId ?? null,
        categoryName: target.cluster.category?.name ?? null,
        departmentId: target.cluster.departmentId ?? null,
        departmentName: target.cluster.department?.name ?? null,
        centroidLatitude: target.cluster.centroidLatitude ?? null,
        centroidLongitude: target.cluster.centroidLongitude ?? null,
        isActive: target.cluster.isActive,
        memberCount: target.cluster.complaints.length,
        members: target.cluster.complaints.map((m) => ({
          id: m.id,
          ticketId: m.ticketId,
          title: m.title,
          status: m.status,
          priority: m.priority ?? null,
          createdAt: m.createdAt.toISOString(),
        })),
        createdAt: target.cluster.createdAt.toISOString(),
        updatedAt: target.cluster.updatedAt.toISOString(),
      }
    : null;

  return {
    ok: true,
    target: {
      id: target.id,
      ticketId: target.ticketId,
      title: target.title,
      status: target.status,
      departmentId: target.departmentId,
      clusterId: target.clusterId ?? null,
    },
    duplicates,
    cluster,
    clusters: clusterSuggestions,
    semanticBackend,
    modelVersion,
    inferenceMs,
  };
}

/**
 * Officer / Department Head / Admin human review workflow:
 * - LINK_RELATED: groups both tickets inside a shared ComplaintCluster without rejecting either ticket.
 * - CONFIRM_DUPLICATE: groups inside cluster + marks match CONFIRMED_DUPLICATE (+ optional explicit status=DUPLICATE).
 * - DISMISS: marks candidate pair DISMISSED so it stays suppressed from active duplicate queues.
 */
export async function reviewDuplicateMatchDecision(params: {
  complaintId: string;
  matchedComplaintId: string;
  action: 'LINK_RELATED' | 'CONFIRM_DUPLICATE' | 'DISMISS';
  notes?: string;
  markTargetAsDuplicate?: boolean;
  clusterTitle?: string;
  actor: { id: string; name?: string; role: string; departmentId?: string | null };
}): Promise<
  | { ok: false; statusCode: 400 | 403 | 404; error: string }
  | { ok: true; reviewStatus: DuplicateReviewStatus; clusterId: string | null; clusterCode: string | null }
> {
  if (!DUPLICATE_ALLOWED_ROLES.includes(params.actor.role as (typeof DUPLICATE_ALLOWED_ROLES)[number])) {
    return { ok: false, statusCode: 403, error: 'Forbidden: insufficient permissions to review duplicate matches.' };
  }
  if (params.complaintId === params.matchedComplaintId) {
    return { ok: false, statusCode: 400, error: 'A complaint cannot be matched with itself.' };
  }

  const [target, matched] = await Promise.all([
    prisma.complaint.findUnique({
      where: { id: params.complaintId },
      include: { location: { select: { latitude: true, longitude: true } } },
    }),
    prisma.complaint.findUnique({
      where: { id: params.matchedComplaintId },
      include: { location: { select: { latitude: true, longitude: true } } },
    }),
  ]);

  if (!target || !matched) {
    return { ok: false, statusCode: 404, error: 'Complaint or matched candidate not found.' };
  }

  if (params.actor.role === 'DEPARTMENT_HEAD') {
    if (
      !params.actor.departmentId ||
      (target.departmentId && target.departmentId !== params.actor.departmentId)
    ) {
      return { ok: false, statusCode: 403, error: 'Forbidden: complaint belongs to another department.' };
    }
  }

  const nextReviewStatus: DuplicateReviewStatus =
    params.action === 'CONFIRM_DUPLICATE'
      ? DuplicateReviewStatus.CONFIRMED_DUPLICATE
      : params.action === 'LINK_RELATED'
      ? DuplicateReviewStatus.LINKED_RELATED
      : DuplicateReviewStatus.DISMISSED;

  const now = new Date();
  let clusterId: string | null = matched.clusterId ?? target.clusterId ?? null;
  let clusterCode: string | null = null;

  await prisma.$transaction(async (tx) => {
    if (params.action === 'LINK_RELATED' || params.action === 'CONFIRM_DUPLICATE') {
      if (!clusterId) {
        const primary = matched.createdAt <= target.createdAt ? matched : target;
        const lats = [target.location?.latitude, matched.location?.latitude].filter(
          (v): v is number => typeof v === 'number',
        );
        const lngs = [target.location?.longitude, matched.location?.longitude].filter(
          (v): v is number => typeof v === 'number',
        );
        const code = await generateClusterCode();
        const createdCluster = await tx.complaintCluster.create({
          data: {
            clusterCode: code,
            title: params.clusterTitle?.trim() || primary.title,
            primaryComplaintId: primary.id,
            categoryId: primary.categoryId ?? target.categoryId ?? null,
            departmentId: primary.departmentId ?? target.departmentId ?? null,
            municipalityId: primary.municipalityId ?? target.municipalityId ?? null,
            centroidLatitude: lats.length ? lats.reduce((a, b) => a + b, 0) / lats.length : null,
            centroidLongitude: lngs.length ? lngs.reduce((a, b) => a + b, 0) / lngs.length : null,
            createdByUserId: params.actor.id,
          },
        });
        clusterId = createdCluster.id;
        clusterCode = createdCluster.clusterCode;
      } else {
        const existingCluster = await tx.complaintCluster.findUnique({
          where: { id: clusterId },
          select: { clusterCode: true },
        });
        clusterCode = existingCluster?.clusterCode ?? null;
      }

      await tx.complaint.updateMany({
        where: { id: { in: [target.id, matched.id] } },
        data: { clusterId },
      });

      if (
        params.action === 'CONFIRM_DUPLICATE' &&
        params.markTargetAsDuplicate &&
        target.status !== ComplaintStatus.RESOLVED &&
        target.status !== ComplaintStatus.CLOSED
      ) {
        await tx.complaint.update({
          where: { id: target.id },
          data: {
            status: ComplaintStatus.DUPLICATE,
            statusHistory: {
              create: {
                fromStatus: target.status,
                toStatus: ComplaintStatus.DUPLICATE,
                changedByUserId: params.actor.id,
                notes:
                  params.notes?.trim() ||
                  `Confirmed duplicate of #${matched.ticketId} (${clusterCode || 'clustered issue'}).`,
              },
            },
          },
        });
      }
    }

    const existingMatch = await tx.duplicateMatch.findUnique({
      where: {
        complaintId_matchedComplaintId: {
          complaintId: target.id,
          matchedComplaintId: matched.id,
        },
      },
    });

    if (existingMatch) {
      await tx.duplicateMatch.update({
        where: { id: existingMatch.id },
        data: {
          reviewStatus: nextReviewStatus,
          reviewedByUserId: params.actor.id,
          reviewedAt: now,
          reviewNotes: params.notes?.trim() || null,
        },
      });
    } else {
      await tx.duplicateMatch.create({
        data: {
          complaintId: target.id,
          matchedComplaintId: matched.id,
          similarityScore: 0.75,
          modelVersion: SEMANTIC_DUPLICATE_MODEL_VERSION,
          reviewStatus: nextReviewStatus,
          reviewedByUserId: params.actor.id,
          reviewedAt: now,
          reviewNotes: params.notes?.trim() || 'Reviewed and linked manually by staff.',
        },
      });
    }
  });

  if (params.action === 'LINK_RELATED' || params.action === 'CONFIRM_DUPLICATE') {
    await createNotification({
      complaintId: target.id,
      recipientUserId: target.citizenId,
      type: 'STATUS_CHANGED',
      message:
        params.action === 'CONFIRM_DUPLICATE' && params.markTargetAsDuplicate
          ? `Your complaint #${target.ticketId} was linked to active issue cluster ${clusterCode || ''} (primary ticket #${matched.ticketId}).`
          : `Your complaint #${target.ticketId} has been linked to related neighborhood issue cluster ${clusterCode || ''} alongside #${matched.ticketId}.`,
    }).catch(() => {});
  }

  await addAuditLog({
    actorId: params.actor.id,
    actorName: params.actor.name || 'Staff Reviewer',
    action: `DUPLICATE_${params.action}`,
    entityType: 'Complaint',
    targetId: target.id,
    targetName: target.ticketId,
    metadata: {
      matchedComplaintId: matched.id,
      matchedTicketId: matched.ticketId,
      reviewStatus: nextReviewStatus,
      clusterId,
      clusterCode,
      markTargetAsDuplicate: Boolean(params.markTargetAsDuplicate),
      notes: params.notes ?? null,
    },
  }).catch(() => {});

  return {
    ok: true,
    reviewStatus: nextReviewStatus,
    clusterId,
    clusterCode,
  };
}

/**
 * Citizen pre-submit helper: checks active neighborhood/semantic candidates safely (zero PII),
 * calling Python Sentence-Transformer first and falling back cleanly to TS scoring.
 */
export async function checkPreSubmitSemanticDuplicates(input: {
  title: string;
  description: string;
  categoryId?: string;
  latitude?: number | null;
  longitude?: number | null;
}) {
  const candidates = await prisma.complaint.findMany({
    where: {
      status: { in: ACTIVE_COMPLAINT_STATUS_LIST },
    },
    orderBy: { createdAt: 'desc' },
    take: 80,
    select: {
      id: true,
      ticketId: true,
      title: true,
      description: true,
      status: true,
      categoryId: true,
      departmentId: true,
      clusterId: true,
      createdAt: true,
      category: { select: { name: true } },
      department: { select: { name: true } },
      cluster: { select: { id: true, clusterCode: true, title: true } },
      location: { select: { latitude: true, longitude: true, address: true } },
    },
  });

  const scored = await scoreSemanticDuplicates({
    query: {
      title: input.title,
      description: input.description,
      categoryId: input.categoryId ?? null,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      createdAt: new Date().toISOString(),
    },
    candidates: candidates.map((c) => ({
      id: c.id,
      ticketId: c.ticketId,
      title: c.title,
      description: c.description,
      status: c.status,
      categoryId: c.categoryId,
      category: c.category?.name ?? null,
      departmentId: c.departmentId,
      departmentName: c.department?.name ?? null,
      latitude: c.location?.latitude ?? null,
      longitude: c.location?.longitude ?? null,
      createdAt: c.createdAt.toISOString(),
    })),
    threshold: 0.45,
    limit: 3,
  });

  const candidateById = new Map(candidates.map((c) => [c.id, c]));
  const potentialDuplicates = scored.matches
    .filter((m) => m.id && candidateById.has(m.id))
    .map((m) => {
      const raw = candidateById.get(m.id!)!;
      return {
        id: raw.id,
        ticketId: raw.ticketId,
        title: raw.title,
        description: raw.description,
        status: raw.status,
        address: raw.location?.address ?? undefined,
        similarityScore: Math.round(m.similarityScore * 100) / 100,
        semanticScore: Math.round(m.semanticScore * 100) / 100,
        distanceMeters: m.distanceMeters ?? null,
        hoursApart: m.hoursApart ?? null,
        categoryMatch: m.categoryMatch,
        reasons: m.reasons,
        cautions: m.cautions,
        clusterId: raw.cluster?.id ?? null,
        clusterCode: raw.cluster?.clusterCode ?? null,
        clusterTitle: raw.cluster?.title ?? null,
        createdAt: raw.createdAt.toISOString(),
      };
    });

  return {
    matched: potentialDuplicates.length > 0,
    semanticBackend: scored.semanticBackend,
    modelVersion: scored.modelVersion,
    inferenceMs: scored.inferenceMs,
    potentialDuplicates,
  };
}

/**
 * Citizen-initiated safe link on complaint creation (never drops the new complaint;
 * joins or creates a cluster alongside the citizen-selected existing ticket).
 */
export async function linkNewComplaintToRelatedIssue(params: {
  newComplaintId: string;
  relatedComplaintId?: string | null;
  clusterId?: string | null;
  citizenId: string;
}): Promise<void> {
  if (!params.relatedComplaintId && !params.clusterId) return;

  try {
    const newComp = await prisma.complaint.findUnique({
      where: { id: params.newComplaintId },
      include: { location: { select: { latitude: true, longitude: true } } },
    });
    if (!newComp) return;

    let targetClusterId = params.clusterId ?? null;
    let related = params.relatedComplaintId
      ? await prisma.complaint.findUnique({
          where: { id: params.relatedComplaintId },
          include: { location: { select: { latitude: true, longitude: true } } },
        })
      : null;

    if (!targetClusterId && related) {
      targetClusterId = related.clusterId ?? null;
    }

    await prisma.$transaction(async (tx) => {
      if (!targetClusterId && related) {
        const lats = [newComp.location?.latitude, related.location?.latitude].filter(
          (v): v is number => typeof v === 'number',
        );
        const lngs = [newComp.location?.longitude, related.location?.longitude].filter(
          (v): v is number => typeof v === 'number',
        );
        const createdCluster = await tx.complaintCluster.create({
          data: {
            clusterCode: await generateClusterCode(),
            title: related.title,
            primaryComplaintId: related.id,
            categoryId: related.categoryId ?? newComp.categoryId ?? null,
            departmentId: related.departmentId ?? newComp.departmentId ?? null,
            municipalityId: related.municipalityId ?? newComp.municipalityId ?? null,
            centroidLatitude: lats.length ? lats.reduce((a, b) => a + b, 0) / lats.length : null,
            centroidLongitude: lngs.length ? lngs.reduce((a, b) => a + b, 0) / lngs.length : null,
            createdByUserId: params.citizenId,
          },
        });
        targetClusterId = createdCluster.id;
        await tx.complaint.update({
          where: { id: related.id },
          data: { clusterId: targetClusterId },
        });
      }

      if (targetClusterId) {
        await tx.complaint.update({
          where: { id: newComp.id },
          data: { clusterId: targetClusterId },
        });
      }

      if (related && related.id !== newComp.id) {
        await tx.duplicateMatch.upsert({
          where: {
            complaintId_matchedComplaintId: {
              complaintId: newComp.id,
              matchedComplaintId: related.id,
            },
          },
          update: {
            reviewStatus: DuplicateReviewStatus.LINKED_RELATED,
            reviewNotes: 'Citizen linked complaint alongside related active issue during submission.',
          },
          create: {
            complaintId: newComp.id,
            matchedComplaintId: related.id,
            similarityScore: 0.78,
            modelVersion: SEMANTIC_DUPLICATE_MODEL_VERSION,
            reviewStatus: DuplicateReviewStatus.LINKED_RELATED,
            reviewNotes: 'Citizen linked complaint alongside related active issue during submission.',
            explanationJson: {
              semanticBackend: 'citizen-linked',
              reasons: ['Citizen confirmed related neighborhood incident during filing'],
              cautions: [],
            },
          },
        });
      }
    });
  } catch (err) {
    console.warn('[SemanticDuplicate] Non-fatal cluster link warning:', sanitizeAiErrorMessage(err));
  }
}

/**
 * Admin / Dept Head Cluster & Pending Duplicate Queue Listing (non-PII).
 */
export async function listDuplicateClustersForStaff(actor: {
  role: string;
  departmentId?: string | null;
  municipalityId?: string | null;
}) {
  if (!DUPLICATE_ALLOWED_ROLES.includes(actor.role as (typeof DUPLICATE_ALLOWED_ROLES)[number])) {
    return { ok: false as const, statusCode: 403, error: 'Forbidden' };
  }

  const clusterWhere: Record<string, unknown> = { isActive: true };
  const matchWhere: Record<string, unknown> = {
    reviewStatus: DuplicateReviewStatus.PENDING_REVIEW,
    similarityScore: { gte: DEFAULT_DUPLICATE_THRESHOLD },
  };

  if (actor.role === 'DEPARTMENT_HEAD' && actor.departmentId) {
    clusterWhere.departmentId = actor.departmentId;
    matchWhere.complaint = { departmentId: actor.departmentId };
  } else if (actor.role === 'ADMIN' && actor.municipalityId) {
    clusterWhere.municipalityId = actor.municipalityId;
    matchWhere.complaint = { municipalityId: actor.municipalityId };
  }

  const [clusters, pendingMatches] = await Promise.all([
    prisma.complaintCluster.findMany({
      where: clusterWhere,
      orderBy: { updatedAt: 'desc' },
      take: 40,
      include: {
        category: { select: { id: true, name: true } },
        department: { select: { id: true, name: true } },
        complaints: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            ticketId: true,
            title: true,
            status: true,
            priority: true,
            createdAt: true,
          },
        },
      },
    }),
    prisma.duplicateMatch.findMany({
      where: matchWhere,
      orderBy: { similarityScore: 'desc' },
      take: 40,
      include: {
        complaint: {
          select: {
            id: true,
            ticketId: true,
            title: true,
            status: true,
            createdAt: true,
            department: { select: { name: true } },
          },
        },
        matchedComplaint: {
          select: {
            id: true,
            ticketId: true,
            title: true,
            status: true,
            createdAt: true,
            department: { select: { name: true } },
          },
        },
      },
    }),
  ]);

  return {
    ok: true as const,
    clusters: clusters.map((c) => ({
      id: c.id,
      clusterCode: c.clusterCode,
      title: c.title,
      primaryComplaintId: c.primaryComplaintId ?? null,
      categoryId: c.categoryId ?? null,
      categoryName: c.category?.name ?? null,
      departmentId: c.departmentId ?? null,
      departmentName: c.department?.name ?? null,
      centroidLatitude: c.centroidLatitude ?? null,
      centroidLongitude: c.centroidLongitude ?? null,
      isActive: c.isActive,
      memberCount: c.complaints.length,
      members: c.complaints.map((m) => ({
        id: m.id,
        ticketId: m.ticketId,
        title: m.title,
        status: m.status,
        priority: m.priority ?? null,
        createdAt: m.createdAt.toISOString(),
      })),
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    })),
    pendingMatches: pendingMatches.map((m) => {
      const exp = (m.explanationJson && typeof m.explanationJson === 'object' ? m.explanationJson : {}) as Record<
        string,
        any
      >;
      return {
        id: m.id,
        similarityScore: m.similarityScore,
        semanticScore: m.semanticScore ?? m.similarityScore,
        lexicalScore: m.lexicalScore ?? 0,
        categoryMatch: m.categoryMatch,
        geoDistanceMeters: m.geoDistanceMeters ?? null,
        temporalScore: m.temporalScore ?? null,
        reviewStatus: m.reviewStatus,
        reasons: Array.isArray(exp.reasons) ? exp.reasons : [],
        cautions: Array.isArray(exp.cautions) ? exp.cautions : [],
        complaint: {
          id: m.complaint.id,
          ticketId: m.complaint.ticketId,
          title: m.complaint.title,
          status: m.complaint.status,
          departmentName: m.complaint.department?.name ?? null,
          createdAt: m.complaint.createdAt.toISOString(),
        },
        matchedComplaint: {
          id: m.matchedComplaint.id,
          ticketId: m.matchedComplaint.ticketId,
          title: m.matchedComplaint.title,
          status: m.matchedComplaint.status,
          departmentName: m.matchedComplaint.department?.name ?? null,
          createdAt: m.matchedComplaint.createdAt.toISOString(),
        },
        createdAt: m.createdAt.toISOString(),
      };
    }),
  };
}

import { AiPredictionEventType, ComplaintStatus, PriorityLevel } from '@prisma/client';
import { z } from 'zod';
import { addAuditLog } from '@/lib/audit-store';
import prisma from '@/lib/prisma';
import {
  classifyComplaintRouting,
  DEFAULT_CATEGORIES,
  detectTextLanguage,
  sanitizeAiErrorMessage,
  translateComplaintTextsWithAi,
  type CategoryInfo,
} from '@/services/ai-provider';

export const DEFAULT_ML_SERVICE_URL = 'http://127.0.0.1:8001';

export function getMlServiceUrl(): string | null {
  const raw = process.env.ML_SERVICE_URL?.trim();
  if (raw === 'disabled' || raw === 'off' || raw === 'false') {
    return null;
  }
  return raw || DEFAULT_ML_SERVICE_URL;
}

export const mlAnalyzeResponseSchema = z.object({
  categoryName: z.string().min(1),
  departmentName: z.string().min(1),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  confidenceScore: z.number().min(0).max(1),
  priorityConfidence: z.number().min(0).max(1).optional(),
  needsManualTriage: z.boolean().optional(),
  needsDepartmentConfirmation: z.boolean().optional(),
  detectedLanguage: z.object({
    code: z.string().min(2).max(10),
    label: z.string(),
    script: z.string().optional(),
    isCodeMixed: z.boolean().optional(),
    confidence: z.number().optional(),
    matchedMarkers: z.array(z.string()).optional(),
  }),
  summary: z.string().min(1),
  explanation: z.object({
    reasoning: z.string(),
    categoryFactors: z
      .array(
        z.object({
          token: z.string(),
          impact: z.number(),
          direction: z.enum(['supports', 'opposes']),
        }),
      )
      .optional(),
    priorityReasons: z.array(z.string()).optional(),
    prioritySignals: z
      .array(
        z.object({
          code: z.string(),
          severity: z.string(),
          reason: z.string(),
          matchedTerms: z.array(z.string()).optional(),
        }),
      )
      .optional(),
    runnerUp: z
      .object({
        category: z.string(),
        confidence: z.number(),
      })
      .nullable()
      .optional(),
  }),
  categoryProbabilities: z.record(z.string(), z.number()).optional(),
  model: z.object({
    name: z.string(),
    version: z.string(),
    provider: z.string(),
    inferenceMs: z.number().int().nonnegative(),
  }),
});

export type MlAnalyzeResponse = z.infer<typeof mlAnalyzeResponseSchema>;

export interface DepartmentInfo {
  id: string;
  name: string;
}

export interface IntelligenceAnalysisResult {
  categoryId: string | null;
  departmentId: string | null;
  recommendedDepartmentId: string | null;
  categoryName: string | null;
  departmentName: string | null;
  priority: PriorityLevel | null;
  confidenceScore: number;
  priorityConfidence: number;
  needsManualTriage: boolean;
  needsDepartmentConfirmation: boolean;
  language: string;
  languageLabel: string;
  isCodeMixed: boolean;
  titleEn: string | null;
  descriptionEn: string | null;
  summary: string;
  explanation: MlAnalyzeResponse['explanation'];
  modelName: string;
  modelVersion: string;
  provider: 'python-ml' | 'gemini' | 'groq' | 'fallback';
  inferenceMs: number;
  fallbackTriggered: boolean;
  categoryProbabilities?: Record<string, number>;
}

export interface MlEngineHealthStatus {
  ok: boolean;
  url: string | null;
  model: string | null;
  version: string | null;
  duplicateVersion?: string | null;
  duplicateBackend?: string | null;
  duplicateEmbedderCached?: boolean;
  duplicateEmbedderLoaded?: boolean;
  visionVersion?: string | null;
  visionWeightsCached?: boolean;
  visionModelLoaded?: boolean;
  rssMb: number | null;
  latencyMs: number;
  error?: string;
}

export const CIVIC_CONCEPT_EXPANSIONS: Array<[string, string]> = [
  ['sadak', 'road street asphalt'],
  ['sarak', 'road street asphalt'],
  ['gaddha', 'pothole road crater'],
  ['gadda', 'pothole road crater'],
  ['khadda', 'pothole pit'],
  ['paani bhar', 'waterlogging flooded stagnation'],
  ['pani bhar', 'waterlogging flooded stagnation'],
  ['paani', 'water pipeline drainage'],
  ['pani', 'water pipeline drainage'],
  ['baarish', 'rainwater monsoon flood'],
  ['barish', 'rainwater monsoon flood'],
  ['naala', 'drainage sewer storm'],
  ['naali', 'drainage gutter'],
  ['nala', 'drainage sewer'],
  ['nali', 'drainage gutter'],
  ['kachra', 'garbage waste trash'],
  ['kooda', 'garbage waste trash'],
  ['kuda', 'garbage waste trash'],
  ['gandagi', 'garbage filth sanitation'],
  ['badbu', 'foul odor stench'],
  ['safai', 'sanitation cleaning garbage'],
  ['bijli', 'electricity power voltage'],
  ['taar', 'electric wire cable'],
  ['khamba', 'electric pole streetlight'],
  ['batti', 'streetlight lamp'],
  ['machhar', 'mosquito vector health'],
  ['kabza', 'encroachment illegal footpath'],
  ['atikraman', 'encroachment illegal'],
  ['theru', 'street road'],
  ['salai', 'road street asphalt'],
  ['thanni', 'water pipeline'],
  ['kuppai', 'garbage waste trash'],
  ['vilakku', 'streetlight lamp'],
  ['saakkadai', 'drainage sewer'],
  ['kuzhi', 'pothole road crater'],
];

/**
 * Expands Hinglish/Tanglish civic keywords into canonical English terms while keeping
 * original text intact, enabling shared offline triage & semantic similarity fallbacks.
 */
export function normalizeCivicConceptsTs(text: string): string {
  const lowered = (text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!lowered) return '';
  const extras: string[] = [];
  for (const [term, expansion] of CIVIC_CONCEPT_EXPANSIONS) {
    if (lowered.includes(term)) {
      extras.push(expansion);
    }
  }
  return extras.length > 0 ? `${lowered} ${extras.join(' ')}` : lowered;
}

const HINGLISH_STOP_MARKERS = new Set([
  'ke',
  'ki',
  'ka',
  'ko',
  'se',
  'hai',
  'hain',
  'par',
  'mein',
  'aur',
  'nahi',
  'bahut',
  'bada',
  'paas',
  'raha',
  'rahi',
  'jata',
  'paani',
  'baarish',
  'sadak',
  'gaddha',
  'kachra',
  'naala',
  'bijli',
]);

const TAXONOMY_ALIASES: Record<string, string[]> = {
  'roads & infrastructure': ['roads', 'road', 'infrastructure', 'pothole', 'public works', 'cat-roads'],
  'water supply & sanitation': ['water', 'drainage', 'sewer', 'pipeline', 'cat-water'],
  'sanitation & solid waste': ['sanitation', 'solid waste', 'garbage', 'waste', 'cat-sanitation'],
  'electricity & streetlights': ['electricity', 'streetlight', 'power', 'cat-electricity'],
  'health & public sanitation': ['health', 'mosquito', 'hygiene', 'toilet'],
  'urban planning & encroachment': ['urban planning', 'encroachment', 'illegal construction', 'park'],
};

function normalizeLabel(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function resolveDbCategoryAndDepartment(
  predictedCategoryName: string,
  predictedDepartmentName: string,
  availableCategories: CategoryInfo[],
  availableDepartments: DepartmentInfo[],
): {
  category: CategoryInfo | null;
  departmentId: string | null;
  departmentName: string | null;
} {
  const normCat = predictedCategoryName.toLowerCase().trim();
  const normDept = predictedDepartmentName.toLowerCase().trim();
  const aliases = TAXONOMY_ALIASES[normCat] || [normalizeLabel(normCat)];

  let matchedCategory =
    availableCategories.find((c) => c.name.toLowerCase().trim() === normCat) ||
    availableCategories.find((c) => c.id.toLowerCase() === normCat) ||
    availableCategories.find((c) => {
      const target = c.name.toLowerCase();
      return aliases.some((a) => target.includes(a) || a.includes(normalizeLabel(target)));
    }) ||
    null;

  let matchedDepartment =
    availableDepartments.find((d) => d.name.toLowerCase().trim() === normDept) ||
    availableDepartments.find((d) => {
      const target = d.name.toLowerCase();
      return aliases.some((a) => target.includes(a));
    }) ||
    null;

  if (!matchedDepartment && matchedCategory?.departmentId) {
    matchedDepartment = availableDepartments.find((d) => d.id === matchedCategory!.departmentId) || null;
  }

  return {
    category: matchedCategory,
    departmentId: matchedDepartment?.id || matchedCategory?.departmentId || null,
    departmentName: matchedDepartment?.name || matchedCategory?.department || predictedDepartmentName,
  };
}

/**
 * Queries the local Python FastAPI Scikit-learn ML Engine cleanly with strict timeout & validation.
 */
export async function callPythonMlTriage(params: {
  title: string;
  description: string;
  languageHint?: string;
  timeoutMs?: number;
}): Promise<MlAnalyzeResponse | null> {
  const baseUrl = getMlServiceUrl();
  if (!baseUrl) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 3500);

  try {
    const secret = process.env.ML_SERVICE_SECRET?.trim();
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/v1/triage/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
      },
      body: JSON.stringify({
        title: params.title,
        description: params.description,
        language_hint: params.languageHint ?? null,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      return null;
    }

    const json = await res.json();
    const parsed = mlAnalyzeResponseSchema.safeParse(json);
    if (!parsed.success) {
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkMlEngineHealth(): Promise<MlEngineHealthStatus> {
  const baseUrl = getMlServiceUrl();
  if (!baseUrl) {
    return {
      ok: false,
      url: null,
      model: null,
      version: null,
      rssMb: null,
      latencyMs: 0,
      error: 'ML_SERVICE_URL is disabled',
    };
  }

  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);

  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return {
        ok: false,
        url: baseUrl,
        model: null,
        version: null,
        rssMb: null,
        latencyMs,
        error: `ML service returned HTTP ${res.status}`,
      };
    }
    const json = await res.json();
    return {
      ok: Boolean(json?.ok),
      url: baseUrl,
      model: json?.model ?? null,
      version: json?.version ?? null,
      duplicateVersion: json?.duplicateVersion ?? null,
      duplicateBackend: json?.duplicateBackend ?? null,
      duplicateEmbedderCached: Boolean(json?.duplicateEmbedderCached),
      duplicateEmbedderLoaded: Boolean(json?.duplicateEmbedderLoaded),
      visionVersion: json?.visionVersion ?? null,
      visionWeightsCached: Boolean(json?.visionWeightsCached),
      visionModelLoaded: Boolean(json?.visionModelLoaded),
      rssMb: typeof json?.rssMb === 'number' ? json.rssMb : null,
      latencyMs,
    };
  } catch (err: any) {
    return {
      ok: false,
      url: baseUrl,
      model: null,
      version: null,
      rssMb: null,
      latencyMs: Date.now() - start,
      error: sanitizeAiErrorMessage(err).message,
    };
  } finally {
    clearTimeout(timer);
  }
}

function detectCodeMixedLanguageTs(text: string, hintLang?: string): {
  code: string;
  label: string;
  isCodeMixed: boolean;
} {
  const unicodeDetected = detectTextLanguage(text, hintLang);
  if (unicodeDetected !== 'en') {
    const labels: Record<string, string> = {
      hi: 'Hindi',
      ta: 'Tamil',
      te: 'Telugu',
      kn: 'Kannada',
      ml: 'Malayalam',
      bn: 'Bengali',
      gu: 'Gujarati',
      pa: 'Punjabi',
      or: 'Odia',
    };
    return {
      code: unicodeDetected,
      label: labels[unicodeDetected] || unicodeDetected.toUpperCase(),
      isCodeMixed: false,
    };
  }

  const tokens = (text.toLowerCase().match(/[a-z]+/g) || []);
  const hits = new Set(tokens.filter((t) => HINGLISH_STOP_MARKERS.has(t)));
  if (hits.size >= 2) {
    return { code: 'hi', label: 'Hindi (Hinglish)', isCodeMixed: true };
  }
  return { code: 'en', label: 'English', isCodeMixed: false };
}

function runDeterministicTsIntelligence(
  title: string,
  description: string,
  hintLang: string | undefined,
  availableCategories: CategoryInfo[],
  availableDepartments: DepartmentInfo[],
): IntelligenceAnalysisResult {
  const start = Date.now();
  const full = `${title} ${description}`.toLowerCase();
  const lang = detectCodeMixedLanguageTs(`${title} ${description}`, hintLang);

  let categoryName = 'Roads & Infrastructure';
  let matchedTerms: string[] = [];

  const rules: Array<{ cat: string; terms: string[] }> = [
    {
      cat: 'Electricity & Streetlights',
      terms: ['live wire', 'electric wire', 'transformer', 'spark', 'streetlight', 'street light', 'bijli', 'taar', 'khamba', 'batti', 'voltage', 'blackout', 'vilakku'],
    },
    {
      cat: 'Roads & Infrastructure',
      terms: ['pothole', 'gaddha', 'gadda', 'khadda', 'sadak', 'road', 'footpath', 'bridge', 'manhole', 'asphalt', 'tarmac', 'kuzhi', 'salai'],
    },
    {
      cat: 'Water Supply & Sanitation',
      terms: ['water supply', 'pipeline', 'pipe leak', 'drain', 'naala', 'naali', 'sewer', 'gutter', 'contaminated water', 'drinking water', 'saakkadai', 'thanni'],
    },
    {
      cat: 'Sanitation & Solid Waste',
      terms: ['garbage', 'waste', 'trash', 'dumpster', 'kachra', 'kooda', 'kuda', 'gandagi', 'kuppai', 'safai', 'carcass'],
    },
    {
      cat: 'Health & Public Sanitation',
      terms: ['mosquito', 'dengue', 'machhar', 'fogging', 'public toilet', 'shauchalaya', 'hygiene', 'kosu'],
    },
    {
      cat: 'Urban Planning & Encroachment',
      terms: ['encroach', 'kabza', 'atikraman', 'illegal construction', 'unauthorized', 'hoarding', 'billboard'],
    },
  ];

  let bestHits: string[] = [];
  for (const r of rules) {
    const hits = r.terms.filter((t) => full.includes(t));
    if (hits.length > bestHits.length) {
      bestHits = hits;
      categoryName = r.cat;
    }
  }
  matchedTerms = bestHits;

  const isCritical = ['live wire', 'electric wire', 'spark', 'open manhole', 'collapse', 'gas leak', 'contaminated', 'fire', 'taar toot', 'chingari'].some((k) =>
    full.includes(k),
  );
  const isHigh =
    ['school', 'hospital', 'paani bhar', 'waterlog', 'flood', 'baarish', 'bahut bada', 'deep pothole', 'sewer', 'overflow', 'days'].some((k) =>
      full.includes(k),
    );

  const priority: PriorityLevel = isCritical
    ? PriorityLevel.CRITICAL
    : isHigh
    ? PriorityLevel.HIGH
    : matchedTerms.length > 0
    ? PriorityLevel.MEDIUM
    : PriorityLevel.LOW;

  const resolved = resolveDbCategoryAndDepartment(
    categoryName,
    categoryName,
    availableCategories,
    availableDepartments,
  );

  const hasMatch = matchedTerms.length > 0;
  const conf = hasMatch ? Math.min(0.65, 0.35 + matchedTerms.length * 0.08) : 0.25;
  const summary = hasMatch
    ? `Detected ${categoryName} issue (${matchedTerms.slice(0, 3).join(', ')}); evaluated as ${priority} priority.`
    : `Civic complaint requires staff triage review (${priority} priority).`;

  return {
    categoryId: hasMatch ? resolved.category?.id ?? null : null,
    departmentId: hasMatch ? resolved.departmentId : null,
    recommendedDepartmentId: resolved.departmentId,
    categoryName: resolved.category?.name ?? (hasMatch ? categoryName : null),
    departmentName: resolved.departmentName,
    priority: hasMatch ? priority : null,
    confidenceScore: hasMatch ? conf : 0,
    priorityConfidence: hasMatch ? 0.65 : 0.3,
    needsManualTriage: !hasMatch || conf < 0.48,
    needsDepartmentConfirmation: hasMatch && conf >= 0.48 && conf < 0.72,
    language: lang.code,
    languageLabel: lang.label,
    isCodeMixed: lang.isCodeMixed,
    titleEn: null,
    descriptionEn: null,
    summary,
    explanation: {
      reasoning: hasMatch
        ? `Fallback rule-based triage matched civic signals (${matchedTerms.join(', ')}) routing to ${categoryName} at ${priority} priority.`
        : 'AI services unavailable and no definitive keyword match found; flagged for manual staff triage.',
      categoryFactors: matchedTerms.map((t) => ({ token: t, impact: 0.25, direction: 'supports' as const })),
      priorityReasons: isCritical
        ? ['Critical civic hazard signal detected in text.']
        : isHigh
        ? ['High-impact zone or severe disruption cue detected in text.']
        : ['Default priority assigned by deterministic fallback heuristic.'],
      prioritySignals: [],
      runnerUp: null,
    },
    modelName: 'TS Deterministic Fallback',
    modelVersion: 'm1-ts-fallback-v1',
    provider: 'fallback',
    inferenceMs: Math.max(1, Date.now() - start),
    fallbackTriggered: true,
  };
}

/**
 * Executes the integrated Module 1 Intelligence Pipeline:
 * 1. Explicit `mockAiProvider === 'fallback'` hook (for failover E2E honesty tests)
 * 2. Local Python FastAPI Scikit-learn + Linear SHAP engine (`ml-service/`)
 *    + optional Gemini/Groq English translation for non-English inputs
 * 3. External LLM failover (`classifyComplaintRouting`: Gemini -> Groq) when ML service is offline
 * 4. Deterministic TS multilingual fallback if neither ML service nor LLM keys succeed
 */
export async function analyzeComplaintIntelligence(params: {
  title: string;
  description: string;
  hintLang?: string;
  imageUrl?: string | null;
  userSelectedCategoryId?: string | null;
  mockAiProvider?: string;
  availableCategories?: CategoryInfo[];
  availableDepartments?: DepartmentInfo[];
}): Promise<IntelligenceAnalysisResult> {
  const categories = params.availableCategories?.length ? params.availableCategories : DEFAULT_CATEGORIES;
  const departments = params.availableDepartments || [];

  if (params.mockAiProvider === 'fallback') {
    const lang = detectCodeMixedLanguageTs(`${params.title} ${params.description}`, params.hintLang);
    return {
      categoryId: null,
      departmentId: null,
      recommendedDepartmentId: null,
      categoryName: null,
      departmentName: null,
      priority: PriorityLevel.MEDIUM,
      confidenceScore: 0,
      priorityConfidence: 0,
      needsManualTriage: true,
      needsDepartmentConfirmation: false,
      language: lang.code,
      languageLabel: lang.label,
      isCodeMixed: lang.isCodeMixed,
      titleEn: null,
      descriptionEn: null,
      summary: 'Manual triage required (AI fallback mode triggered).',
      explanation: {
        reasoning: 'Fallback provider used for manual triage.',
        categoryFactors: [],
        priorityReasons: ['Defaulted to MEDIUM priority pending manual triage.'],
        prioritySignals: [],
        runnerUp: null,
      },
      modelName: 'Fallback',
      modelVersion: 'm1-fallback-v1',
      provider: 'fallback',
      inferenceMs: 1,
      fallbackTriggered: true,
    };
  }

  // Try Python Scikit-learn ML engine first (zero paid API dependency, <15ms CPU inference)
  const mlRes = await callPythonMlTriage({
    title: params.title,
    description: params.description,
    languageHint: params.hintLang,
  });

  if (mlRes) {
    const resolved = resolveDbCategoryAndDepartment(
      mlRes.categoryName,
      mlRes.departmentName,
      categories,
      departments,
    );

    let titleEn: string | null = null;
    let descriptionEn: string | null = null;
    if (mlRes.detectedLanguage.code !== 'en') {
      try {
        const trans = await translateComplaintTextsWithAi({
          title: params.title,
          description: params.description,
          targetLanguage: 'en',
        });
        if (!trans.fallbackTriggered) {
          titleEn = trans.titleTranslated;
          descriptionEn = trans.descriptionTranslated;
        }
      } catch {
        // Optional EN translation must never fail ML classification
      }
    }

    const needsManual = Boolean(mlRes.needsManualTriage) || (!resolved.category && !resolved.departmentId);
    const needsConfirm = Boolean(mlRes.needsDepartmentConfirmation) && !needsManual;

    return {
      categoryId: resolved.category?.id ?? null,
      departmentId: resolved.departmentId,
      recommendedDepartmentId: resolved.departmentId,
      categoryName: resolved.category?.name ?? mlRes.categoryName,
      departmentName: resolved.departmentName,
      priority: mlRes.priority as PriorityLevel,
      confidenceScore: mlRes.confidenceScore,
      priorityConfidence: mlRes.priorityConfidence ?? mlRes.confidenceScore,
      needsManualTriage: needsManual,
      needsDepartmentConfirmation: needsConfirm,
      language: mlRes.detectedLanguage.code,
      languageLabel: mlRes.detectedLanguage.label,
      isCodeMixed: Boolean(mlRes.detectedLanguage.isCodeMixed),
      titleEn,
      descriptionEn,
      summary: mlRes.summary,
      explanation: mlRes.explanation,
      modelName: mlRes.model.name,
      modelVersion: mlRes.model.version,
      provider: 'python-ml',
      inferenceMs: mlRes.model.inferenceMs,
      fallbackTriggered: false,
      categoryProbabilities: mlRes.categoryProbabilities,
    };
  }

  // Secondary failover: Existing Gemini -> Groq LLM router if configured
  const llmStart = Date.now();
  const llmRes = await classifyComplaintRouting(
    params.description,
    params.title,
    categories,
    params.hintLang,
    params.userSelectedCategoryId ? null : params.imageUrl,
  );

  if (llmRes.provider !== 'fallback' && !llmRes.fallbackTriggered) {
    const matchedCat = categories.find((c) => c.id === llmRes.category) || null;
    const deptId = matchedCat?.departmentId || null;
    const deptName = departments.find((d) => d.id === deptId)?.name || matchedCat?.department || null;
    const langInfo = detectCodeMixedLanguageTs(`${params.title} ${params.description}`, llmRes.language || params.hintLang);
    const prio = (llmRes.priority || 'MEDIUM') as PriorityLevel;
    const conf = typeof llmRes.confidence === 'number' ? llmRes.confidence : 0.7;

    return {
      categoryId: matchedCat?.id ?? null,
      departmentId: deptId,
      recommendedDepartmentId: deptId,
      categoryName: matchedCat?.name ?? null,
      departmentName: deptName,
      priority: prio,
      confidenceScore: conf,
      priorityConfidence: conf,
      needsManualTriage: Boolean(llmRes.needsManualTriage) || !matchedCat,
      needsDepartmentConfirmation: Boolean(matchedCat) && conf < 0.72,
      language: llmRes.language || langInfo.code,
      languageLabel: langInfo.label,
      isCodeMixed: langInfo.isCodeMixed,
      titleEn: llmRes.titleEn ?? null,
      descriptionEn: llmRes.descriptionEn ?? null,
      summary: `[${prio}] ${llmRes.titleEn || params.title}: ${(llmRes.reasoning || '').slice(0, 140)}`.trim(),
      explanation: {
        reasoning: llmRes.reasoning || 'Classified via LLM triage failover.',
        categoryFactors: [],
        priorityReasons: [`LLM assessed priority as ${prio}.`],
        prioritySignals: [],
        runnerUp: null,
      },
      modelName: llmRes.provider === 'groq' ? 'Groq LLM Failover' : 'Gemini LLM Failover',
      modelVersion: 'm1-llm-failover-v1',
      provider: llmRes.provider === 'groq' ? 'groq' : 'gemini',
      inferenceMs: Math.max(1, Date.now() - llmStart),
      fallbackTriggered: false,
    };
  }

  // Final offline deterministic fallback when both Python ML & external LLM keys are unavailable
  return runDeterministicTsIntelligence(
    params.title,
    params.description,
    params.hintLang,
    categories,
    departments,
  );
}

export async function appendAiPredictionHistory(params: {
  complaintId: string;
  eventType: AiPredictionEventType;
  modelName: string;
  modelVersion: string;
  provider: string;
  suggestedCategoryId?: string | null;
  suggestedDepartmentId?: string | null;
  suggestedPriority?: PriorityLevel | null;
  confidenceScore?: number | null;
  detectedLanguage?: string | null;
  summary?: string | null;
  explanationJson?: any;
  actorUserId?: string | null;
  notes?: string | null;
  inferenceMs?: number | null;
}) {
  try {
    return await prisma.aiPredictionHistory.create({
      data: {
        complaintId: params.complaintId,
        eventType: params.eventType,
        modelName: params.modelName,
        modelVersion: params.modelVersion,
        provider: params.provider,
        suggestedCategoryId: params.suggestedCategoryId ?? null,
        suggestedDepartmentId: params.suggestedDepartmentId ?? null,
        suggestedPriority: params.suggestedPriority ?? null,
        confidenceScore: params.confidenceScore ?? null,
        detectedLanguage: params.detectedLanguage ?? null,
        summary: params.summary ?? null,
        explanationJson: params.explanationJson ?? undefined,
        actorUserId: params.actorUserId ?? null,
        notes: params.notes ?? null,
        inferenceMs: params.inferenceMs ?? null,
      },
    });
  } catch (err: any) {
    if (err?.code === 'P2021') {
      return null;
    }
    throw err;
  }
}

export interface StaffActor {
  id: string;
  name: string;
  role: string;
  departmentId?: string | null;
  municipalityId?: string | null;
}

export async function getComplaintAiHistory(complaintId: string, actor: StaffActor) {
  const complaint = await prisma.complaint.findUnique({
    where: { id: complaintId },
    select: {
      id: true,
      ticketId: true,
      departmentId: true,
      municipalityId: true,
      assignedFieldWorkerId: true,
      aiRecommendedDepartmentId: true,
      language: true,
      titleEn: true,
      descriptionEn: true,
      aiPrediction: {
        include: {
          suggestedCategory: { select: { id: true, name: true } },
          suggestedDepartment: { select: { id: true, name: true } },
          overriddenByUser: { select: { id: true, name: true, role: true } },
        },
      },
      aiPredictionHistories: {
        include: {
          actorUser: { select: { id: true, name: true, role: true } },
        },
        orderBy: { createdAt: 'desc' },
      },
    },
  });

  if (!complaint) {
    return { ok: false as const, status: 404, message: 'Complaint not found.' };
  }

  if (actor.role !== 'SUPER_ADMIN' && actor.municipalityId && complaint.municipalityId && actor.municipalityId !== complaint.municipalityId) {
    return { ok: false as const, status: 403, message: 'Forbidden: Cross-municipality access denied.' };
  }
  if (actor.role === 'DEPARTMENT_OFFICER' && actor.departmentId && complaint.departmentId && actor.departmentId !== complaint.departmentId) {
    return { ok: false as const, status: 403, message: 'Forbidden: Cross-department access denied.' };
  }
  if (actor.role === 'FIELD_WORKER' && complaint.assignedFieldWorkerId !== actor.id) {
    return { ok: false as const, status: 403, message: 'Forbidden: Ticket not assigned to this worker.' };
  }

  return {
    ok: true as const,
    status: 200,
    data: {
      complaintId: complaint.id,
      ticketId: complaint.ticketId,
      language: complaint.language,
      aiRecommendedDepartmentId: complaint.aiRecommendedDepartmentId,
      aiPrediction: complaint.aiPrediction,
      history: complaint.aiPredictionHistories,
    },
  };
}

export async function reanalyzeComplaintIntelligence(
  complaintId: string,
  actor: StaffActor,
  reason?: string,
) {
  const complaint = await prisma.complaint.findUnique({
    where: { id: complaintId },
    include: {
      images: { take: 1, orderBy: { uploadedAt: 'asc' } },
      aiPrediction: true,
    },
  });

  if (!complaint) {
    return { ok: false as const, status: 404, message: 'Complaint not found.' };
  }

  if (actor.role !== 'SUPER_ADMIN' && actor.municipalityId && complaint.municipalityId && actor.municipalityId !== complaint.municipalityId) {
    return { ok: false as const, status: 403, message: 'Forbidden: Cross-municipality access denied.' };
  }

  const [dbCategories, dbDepartments] = await Promise.all([
    prisma.category.findMany({ include: { department: true } }),
    prisma.department.findMany({ select: { id: true, name: true } }),
  ]);

  const categories: CategoryInfo[] = dbCategories.map((c) => ({
    id: c.id,
    name: c.name,
    description: c.description,
    department: c.department?.name,
    departmentId: c.departmentId,
  }));

  const analysis = await analyzeComplaintIntelligence({
    title: complaint.title,
    description: complaint.description,
    hintLang: complaint.language ?? undefined,
    imageUrl: complaint.images[0]?.imageUrl ?? null,
    availableCategories: categories,
    availableDepartments: dbDepartments,
  });

  const existingRaw =
    complaint.aiPrediction?.rawResponse && typeof complaint.aiPrediction.rawResponse === 'object'
      ? (complaint.aiPrediction.rawResponse as Record<string, any>)
      : {};

  const rawPayload = {
    ...existingRaw,
    needsManualTriage: analysis.needsManualTriage,
    needsDepartmentConfirmation: analysis.needsDepartmentConfirmation,
    provider: analysis.provider,
    modelName: analysis.modelName,
    modelVersion: analysis.modelVersion,
    languageLabel: analysis.languageLabel,
    isCodeMixed: analysis.isCodeMixed,
    summary: analysis.summary,
    explanation: analysis.explanation,
    aiRouting: {
      category: analysis.categoryId,
      department: analysis.recommendedDepartmentId,
      priority: analysis.priority,
      confidence: analysis.confidenceScore,
      reasoning: analysis.explanation.reasoning,
      provider: analysis.provider,
    },
  };

  await prisma.complaint.update({
    where: { id: complaint.id },
    data: {
      aiRecommendedDepartmentId: analysis.recommendedDepartmentId ?? complaint.aiRecommendedDepartmentId,
      language: analysis.language || complaint.language,
      titleEn: complaint.titleEn ?? analysis.titleEn,
      descriptionEn: complaint.descriptionEn ?? analysis.descriptionEn,
    },
  });

  const updatedPrediction = await prisma.aiPrediction.upsert({
    where: { complaintId: complaint.id },
    create: {
      complaintId: complaint.id,
      suggestedCategoryId: analysis.categoryId,
      suggestedDepartmentId: analysis.recommendedDepartmentId,
      suggestedPriority: analysis.priority,
      confidenceScore: analysis.confidenceScore,
      suggestedSummary: analysis.summary,
      detectedLanguage: analysis.language,
      modelVersion: analysis.modelVersion,
      explanationJson: analysis.explanation as any,
      inferenceMs: analysis.inferenceMs,
      isRejected: false,
      rawResponse: rawPayload,
    },
    update: {
      suggestedCategoryId: analysis.categoryId,
      suggestedDepartmentId: analysis.recommendedDepartmentId,
      suggestedPriority: analysis.priority,
      confidenceScore: analysis.confidenceScore,
      suggestedSummary: analysis.summary,
      detectedLanguage: analysis.language,
      modelVersion: analysis.modelVersion,
      explanationJson: analysis.explanation as any,
      inferenceMs: analysis.inferenceMs,
      isRejected: false,
      rawResponse: rawPayload,
    },
    include: {
      suggestedCategory: { select: { id: true, name: true } },
      suggestedDepartment: { select: { id: true, name: true } },
    },
  });

  const historyEntry = await appendAiPredictionHistory({
    complaintId: complaint.id,
    eventType: AiPredictionEventType.REANALYZED,
    modelName: analysis.modelName,
    modelVersion: analysis.modelVersion,
    provider: analysis.provider,
    suggestedCategoryId: analysis.categoryId,
    suggestedDepartmentId: analysis.recommendedDepartmentId,
    suggestedPriority: analysis.priority,
    confidenceScore: analysis.confidenceScore,
    detectedLanguage: analysis.language,
    summary: analysis.summary,
    explanationJson: analysis.explanation,
    actorUserId: actor.id,
    notes: reason?.trim() || `On-demand AI re-analysis executed by ${actor.name}.`,
    inferenceMs: analysis.inferenceMs,
  });

  await addAuditLog({
    actorId: actor.id,
    actorName: actor.name,
    action: 'AI_COMPLAINT_REANALYZED',
    entityType: 'Complaint',
    targetId: complaint.id,
    targetName: complaint.ticketId,
    metadata: {
      provider: analysis.provider,
      modelVersion: analysis.modelVersion,
      confidenceScore: analysis.confidenceScore,
      priority: analysis.priority,
    },
  }).catch(() => {});

  return {
    ok: true as const,
    status: 200,
    data: {
      analysis,
      aiPrediction: updatedPrediction,
      historyEntry,
    },
  };
}

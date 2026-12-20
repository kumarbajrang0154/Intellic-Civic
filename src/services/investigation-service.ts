import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { addAuditLog } from '@/lib/audit-store';
import prisma from '@/lib/prisma';
import {
  getMlServiceUrl,
  normalizeCivicConceptsTs,
} from '@/services/ai-intelligence-service';
import {
  calculateHaversineDistanceMeters,
  computeTokenJaccardSimilarity,
  tokenizeForSimilarity,
} from '@/services/duplicate-service';
import { extractWardLabel } from '@/services/transparency-service';

export const INVESTIGATION_ALLOWED_ROLES = [
  'SUPER_ADMIN',
  'ADMIN',
  'DEPARTMENT_HEAD',
  'DEPARTMENT_OFFICER',
] as const;

export const TS_INVESTIGATION_MODEL_VERSION = 'ts-rag-investigation-v1.0';
const RESOLVED_STATUS_SET = new Set(['RESOLVED', 'CLOSED']);
const ACTIVE_STATUS_SET = new Set([
  'SUBMITTED',
  'AI_PROCESSING',
  'PENDING_DEPT_REVIEW',
  'ASSIGNED',
  'IN_PROGRESS',
]);

export const generateInvestigationSchema = z.object({
  maxCases: z.coerce.number().int().min(1).max(12).default(6),
  nearbyRadiusMeters: z.coerce.number().min(100).max(10000).default(1500),
});

export const reviewInvestigationSchema = z.object({
  briefId: z.string().trim().min(1).max(128).optional(),
  checkedItemIds: z.array(z.string().trim().min(1).max(64)).max(40).optional(),
  reviewStatus: z.enum(['PENDING_REVIEW', 'ACCEPTED', 'MODIFIED', 'REJECTED']).optional(),
  confirmedRootCause: z.string().trim().max(1500).nullable().optional(),
  reviewerNotes: z.string().trim().max(1500).nullable().optional(),
  helpfulnessRating: z.coerce.number().int().min(1).max(5).nullable().optional(),
});

export interface InvestigationActorContext {
  id: string;
  name: string;
  role: string;
  departmentId?: string | null;
  municipalityId?: string | null;
}

export interface InvestigationCandidateInput {
  id: string;
  ticketId: string;
  title: string;
  description: string;
  status: string;
  priority?: string | null;
  categoryName?: string | null;
  departmentName?: string | null;
  ward?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  resolutionNotes?: string | null;
  turnaroundHours?: number | null;
  feedbackRating?: number | null;
  reopenCount?: number;
  createdAt?: string | null;
  resolvedAt?: string | null;
}

export interface InvestigationQueryInput {
  id: string;
  ticketId: string;
  title: string;
  description: string;
  categoryName?: string | null;
  departmentName?: string | null;
  ward?: string | null;
  priority?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  createdAt?: string | null;
  visionClasses: string[];
  visionBlurry: boolean;
  visionPoorLighting: boolean;
  isInHotspot: boolean;
  hotspotLabel: string | null;
}

export interface RetrievedCaseItem {
  id: string;
  ticketId: string;
  title: string;
  status: string;
  priority?: string | null;
  categoryName?: string | null;
  departmentName?: string | null;
  ward?: string | null;
  similarityScore: number;
  semanticScore: number;
  categoryMatch: boolean;
  distanceMeters: number | null;
  isResolved: boolean;
  resolutionNotes: string | null;
  turnaroundHours: number | null;
  feedbackRating: number | null;
  reopenCount: number;
  createdAt: string | null;
  resolvedAt: string | null;
}

export interface PossibleRootCauseItem {
  cause: string;
  confidenceTier: string;
  basis: string;
  verificationStep: string;
  confirmed: boolean;
  statusLabel: string;
}

export interface InvestigationChecklistItem {
  id: string;
  category: string;
  priority: string;
  step: string;
  rationale: string;
  checked: boolean;
}

export interface ResolutionRecommendationItem {
  source: 'HISTORICAL_CASE' | 'STANDARD_SOP';
  citedTicketId: string | null;
  similarityScore: number | null;
  text: string;
}

const pythonAssistResponseSchema = z.object({
  ok: z.boolean(),
  modelVersion: z.string(),
  retrievalBackend: z.string(),
  synthesisProvider: z.string(),
  playbookKey: z.string(),
  playbookLabel: z.string(),
  similarCaseCount: z.number().int().nonnegative(),
  resolvedCaseCount: z.number().int().nonnegative(),
  nearbyCount: z.number().int().nonnegative(),
  retrievedCases: z.array(
    z.object({
      id: z.string(),
      ticketId: z.string(),
      title: z.string(),
      status: z.string(),
      priority: z.string().nullable().optional(),
      categoryName: z.string().nullable().optional(),
      departmentName: z.string().nullable().optional(),
      ward: z.string().nullable().optional(),
      similarityScore: z.number(),
      semanticScore: z.number(),
      categoryMatch: z.boolean(),
      distanceMeters: z.number().nullable(),
      isResolved: z.boolean(),
      resolutionNotes: z.string().nullable(),
      turnaroundHours: z.number().nullable().optional(),
      feedbackRating: z.number().nullable().optional(),
      reopenCount: z.number().int().default(0),
      createdAt: z.string().nullable().optional(),
      resolvedAt: z.string().nullable().optional(),
    }),
  ),
  nearbyComplaints: z.array(
    z.object({
      id: z.string(),
      ticketId: z.string(),
      title: z.string(),
      status: z.string(),
      priority: z.string().nullable().optional(),
      categoryName: z.string().nullable().optional(),
      departmentName: z.string().nullable().optional(),
      ward: z.string().nullable().optional(),
      similarityScore: z.number(),
      semanticScore: z.number(),
      categoryMatch: z.boolean(),
      distanceMeters: z.number().nullable(),
      isResolved: z.boolean(),
      resolutionNotes: z.string().nullable(),
      turnaroundHours: z.number().nullable().optional(),
      feedbackRating: z.number().nullable().optional(),
      reopenCount: z.number().int().default(0),
      createdAt: z.string().nullable().optional(),
      resolvedAt: z.string().nullable().optional(),
    }),
  ),
  possibleRootCauses: z.array(
    z.object({
      cause: z.string(),
      confidenceTier: z.string(),
      basis: z.string(),
      verificationStep: z.string(),
      confirmed: z.boolean(),
      statusLabel: z.string(),
    }),
  ),
  investigationChecklist: z.array(
    z.object({
      id: z.string(),
      category: z.string(),
      priority: z.string(),
      step: z.string(),
      rationale: z.string(),
      checked: z.boolean().default(false),
    }),
  ),
  resolutionRecommendations: z.array(
    z.object({
      source: z.enum(['HISTORICAL_CASE', 'STANDARD_SOP']),
      citedTicketId: z.string().nullable(),
      similarityScore: z.number().nullable(),
      text: z.string(),
    }),
  ),
  groundingCheck: z.object({
    allCitedTicketsValid: z.boolean(),
    zeroHistoricalCases: z.boolean(),
  }),
  evidenceNote: z.string(),
  inferenceMs: z.number().int().nonnegative(),
});

type ParsedAssistOutput = z.infer<typeof pythonAssistResponseSchema>;

interface TsPlaybookSpec {
  label: string;
  keywords: string[];
  possibleCauses: Array<{
    cause: string;
    confidenceTier: string;
    basis: string;
    verificationStep: string;
  }>;
  checklist: Array<{
    id: string;
    category: string;
    priority: string;
    step: string;
    rationale: string;
  }>;
  sopRecommendations: string[];
}

const TS_PLAYBOOKS: Record<string, TsPlaybookSpec> = {
  drainage_flooding: {
    label: 'Drainage & Waterlogging Investigation',
    keywords: ['drain', 'drainage', 'sewer', 'naala', 'naali', 'nala', 'gutter', 'flood', 'waterlog', 'paani bhar', 'culvert', 'overflow', 'stormwater', 'manhole'],
    possibleCauses: [
      {
        cause: 'Silt, plastic waste, or construction debris obstructing stormwater grate or main line',
        confidenceTier: 'LIKELY',
        basis: 'Frequent cause of localized waterlogging and slow drain outflow.',
        verificationStep: 'Inspect nearest catch-basin grate safely for silt or plastic obstruction.',
      },
      {
        cause: 'Collapsed or cracked underground drain culvert / sewer pipe segment',
        confidenceTier: 'MODERATE',
        basis: 'Plausible if pooling persists after surface grate clearance.',
        verificationStep: 'Check road subsidence and flow continuity between consecutive manholes.',
      },
    ],
    checklist: [
      { id: 'drn-1', category: 'SAFETY', priority: 'REQUIRED', step: 'Cordon open manholes or slippery flooded carriageway before inspection.', rationale: 'Prevents pedestrian and traffic accidents.' },
      { id: 'drn-2', category: 'SITE_INSPECTION', priority: 'REQUIRED', step: 'Inspect upstream and downstream catch basins to isolate the blocked segment.', rationale: 'Confirms local vs trunk-line obstruction.' },
      { id: 'drn-3', category: 'DIAGNOSTIC', priority: 'REQUIRED', step: 'Record water depth, odor (sewage vs rainwater), and affected width.', rationale: 'Differentiates stormwater clog from sewer backflow.' },
      { id: 'drn-4', category: 'EVIDENCE', priority: 'REQUIRED', step: 'Capture clear BEFORE/DURING photos of the choked inlet and flow path.', rationale: 'Supports post-clearance verification.' },
    ],
    sopRecommendations: [
      'Clear inlet grating and mechanically desilt to the nearest free-flowing downstream manhole.',
      'Flush with high-pressure jetting unit if flow remains slow after manual desilting.',
    ],
  },
  road_pothole: {
    label: 'Road Damage & Pothole Investigation',
    keywords: ['pothole', 'crater', 'gaddha', 'gadda', 'khadda', 'road', 'asphalt', 'sadak', 'pit', 'sinkhole', 'curb', 'crack'],
    possibleCauses: [
      {
        cause: 'Sub-base water ingress weakening compacted aggregate beneath asphalt',
        confidenceTier: 'LIKELY',
        basis: 'Water pooling accelerates crater growth under vehicle loads.',
        verificationStep: 'Inspect cavity moisture and check nearby drain grates for blockage.',
      },
      {
        cause: 'Improperly compacted utility trench backfill',
        confidenceTier: 'MODERATE',
        basis: 'Typical when depressions follow straight trench outlines.',
        verificationStep: 'Check cut geometry and recent excavation permits.',
      },
    ],
    checklist: [
      { id: 'rd-1', category: 'SAFETY', priority: 'REQUIRED', step: 'Place reflective cones ahead of crater sightline.', rationale: 'Prevents two-wheeler and vehicle damage.' },
      { id: 'rd-2', category: 'DIAGNOSTIC', priority: 'REQUIRED', step: 'Measure crater dimensions to estimate patch material volume.', rationale: 'Avoids partial under-filled patching.' },
      { id: 'rd-3', category: 'EVIDENCE', priority: 'REQUIRED', step: 'Photograph pothole with scale reference and surrounding road context.', rationale: 'Enables objective before/after repair check.' },
    ],
    sopRecommendations: [
      'Square-cut loose edges, clear standing water, apply tack coat, and compact hot/cold-mix patch.',
      'Coordinate drainage/water-leak repair first if active seepage exists beneath the patch.',
    ],
  },
  garbage_sanitation: {
    label: 'Solid Waste & Sanitation Investigation',
    keywords: ['garbage', 'trash', 'waste', 'dump', 'kachra', 'kooda', 'litter', 'bin', 'dustbin', 'rotting', 'sanitation'],
    possibleCauses: [
      {
        cause: 'Missed scheduled collection trip or vehicle outage on route',
        confidenceTier: 'LIKELY',
        basis: 'Triggers abrupt overflow around roadside bins.',
        verificationStep: 'Verify assigned collection vehicle log for past 72 hours.',
      },
      {
        cause: 'Chronic open-dumping corner lacking sufficient covered bin capacity',
        confidenceTier: 'MODERATE',
        basis: 'Common around vacant plots and market peripheries.',
        verificationStep: 'Inspect distance to nearest active community bin.',
      },
    ],
    checklist: [
      { id: 'gb-1', category: 'SAFETY', priority: 'REQUIRED', step: 'Wear protective gloves/mask and inspect for sharps or medical waste.', rationale: 'Protects sanitation staff safety.' },
      { id: 'gb-2', category: 'DIAGNOSTIC', priority: 'REQUIRED', step: 'Estimate waste volume and segregate C&D rubble from organic/domestic waste.', rationale: 'Matches correct collection vehicle.' },
      { id: 'gb-3', category: 'EVIDENCE', priority: 'REQUIRED', step: 'Capture full pile before and swept disinfected ground after.', rationale: 'Verifies complete clearance.' },
    ],
    sopRecommendations: [
      'Dispatch matched tipper/compactor and disinfect wet organic waste spots after clearance.',
    ],
  },
  water_supply: {
    label: 'Water Supply & Pipeline Investigation',
    keywords: ['water', 'pipeline', 'pipe', 'leak', 'paani', 'pani', 'tap', 'pressure', 'contaminated', 'muddy', 'burst', 'valve'],
    possibleCauses: [
      {
        cause: 'Joint leak, corrosion crack, or excavation damage on distribution line',
        confidenceTier: 'LIKELY',
        basis: 'Common cause of low pressure or street seepage.',
        verificationStep: 'Inspect valve chambers and damp soil spots along pipe alignment.',
      },
      {
        cause: 'Cross-contamination from adjacent leaking sewer during low pressure',
        confidenceTier: 'MODERATE',
        basis: 'Plausible when foul odor or brownish drinking water is reported.',
        verificationStep: 'Collect chlorine/turbidity sample immediately and check adjacent sewer lines.',
      },
    ],
    checklist: [
      { id: 'wt-1', category: 'SAFETY', priority: 'REQUIRED', step: 'Issue non-potable/boil-water advisory if odor or discoloration is reported.', rationale: 'Protects public health.' },
      { id: 'wt-2', category: 'DIAGNOSTIC', priority: 'REQUIRED', step: 'Test tap pressure and collect water sample for clarity/chlorine check.', rationale: 'Separates local fault from main contamination.' },
      { id: 'wt-3', category: 'SITE_INSPECTION', priority: 'REQUIRED', step: 'Inspect nearest sluice valve and exposed joints for seepage.', rationale: 'Pinpoints exact repair location.' },
    ],
    sopRecommendations: [
      'Isolate valve, clamp/replace damaged joint, disinfect, and flush until water runs clear.',
    ],
  },
  streetlight_electrical: {
    label: 'Streetlight & Electrical Safety Investigation',
    keywords: ['streetlight', 'street light', 'lamp', 'light', 'bulb', 'pole', 'wire', 'spark', 'shock', 'electricity', 'bijli', 'dark', 'blackout', 'cable'],
    possibleCauses: [
      {
        cause: 'Tripped MCB, blown fuse, or faulty timer/contactor in zonal feeder pillar',
        confidenceTier: 'LIKELY',
        basis: 'Causes consecutive multi-pole outages.',
        verificationStep: 'Inspect pillar MCB and timer relay with insulated PPE.',
      },
      {
        cause: 'Exposed cable insulation or failed single LED driver',
        confidenceTier: 'MODERATE',
        basis: 'Consistent with localized flicker or sparking complaint.',
        verificationStep: 'De-energize circuit before checking earthing and pole connections.',
      },
    ],
    checklist: [
      { id: 'el-1', category: 'SAFETY', priority: 'REQUIRED', step: 'De-energize feeder and cordon exposed wires/leaning poles immediately.', rationale: 'Prevents electrocution hazard.' },
      { id: 'el-2', category: 'DIAGNOSTIC', priority: 'REQUIRED', step: 'Count dark poles to distinguish single fixture vs feeder outage.', rationale: 'Guides crew equipment dispatch.' },
      { id: 'el-3', category: 'EVIDENCE', priority: 'REQUIRED', step: 'Record pole stencil ID and post-repair night illumination photo.', rationale: 'Supports asset log tracking.' },
    ],
    sopRecommendations: [
      'Secure hazardous wiring first; replace failed driver/fuse/MCB and verify illumination.',
    ],
  },
  encroachment_structural: {
    label: 'Encroachment & Structural Damage Investigation',
    keywords: ['encroach', 'illegal', 'footpath', 'wall', 'collapse', 'barrier', 'crack', 'building', 'sidewalk', 'curb', 'railing'],
    possibleCauses: [
      {
        cause: 'Unauthorized structure or material storage obstructing public right-of-way',
        confidenceTier: 'LIKELY',
        basis: 'Blocks pedestrian movement or drainage channels.',
        verificationStep: 'Verify site boundary against approved municipal ROW map.',
      },
      {
        cause: 'Weathering or impact-related concrete/structural damage',
        confidenceTier: 'MODERATE',
        basis: 'Causes spalled surfaces or loose debris.',
        verificationStep: 'Inspect structural crack width and safety stability.',
      },
    ],
    checklist: [
      { id: 'en-1', category: 'SAFETY', priority: 'REQUIRED', step: 'Cordon loose debris, cracked walls, or broken railings.', rationale: 'Protects pedestrian safety.' },
      { id: 'en-2', category: 'SITE_INSPECTION', priority: 'REQUIRED', step: 'Verify right-of-way map before enforcement or notice.', rationale: 'Confirms legal boundary.' },
    ],
    sopRecommendations: [
      'Escalate unstable structures to structural engineers and follow notice protocol for encroachments.',
    ],
  },
  general_civic: {
    label: 'General Civic Complaint Investigation',
    keywords: [],
    possibleCauses: [
      {
        cause: 'Localized service disruption requiring direct site inspection',
        confidenceTier: 'LOW',
        basis: 'Insufficient domain signals to narrow automatically.',
        verificationStep: 'Inspect location and interview reporter or nearby residents.',
      },
    ],
    checklist: [
      { id: 'gen-1', category: 'SAFETY', priority: 'REQUIRED', step: 'Check immediate safety risks on arrival.', rationale: 'Safety precedes repair.' },
      { id: 'gen-2', category: 'SITE_INSPECTION', priority: 'REQUIRED', step: 'Verify asset condition, severity, and responsible department.', rationale: 'Confirms jurisdiction.' },
      { id: 'gen-3', category: 'EVIDENCE', priority: 'REQUIRED', step: 'Upload clear BEFORE/AFTER inspection photos.', rationale: 'Maintains audit trail.' },
    ],
    sopRecommendations: [
      'Confirm owning department, dispatch crew, and record concrete resolution notes.',
    ],
  },
};

export function detectInvestigationPlaybookTs(
  text: string,
  categoryName = '',
  visionClasses: string[] = [],
): string {
  const combined = normalizeCivicConceptsTs(`${text} ${categoryName}`).toLowerCase();
  let bestKey = 'general_civic';
  let bestHits = 0;

  for (const [key, spec] of Object.entries(TS_PLAYBOOKS)) {
    if (key === 'general_civic') continue;
    const hits = spec.keywords.reduce((acc, kw) => (combined.includes(kw) ? acc + 1 : acc), 0);
    if (hits > bestHits) {
      bestHits = hits;
      bestKey = key;
    }
  }

  if (bestKey === 'general_civic' && visionClasses.length > 0) {
    const first = visionClasses[0].toLowerCase();
    if (first === 'pothole') return 'road_pothole';
    if (first === 'garbage_accumulation') return 'garbage_sanitation';
    if (first === 'infrastructure_damage') return 'encroachment_structural';
  }
  return bestKey;
}

/**
 * Pure TypeScript grounded retrieval fallback when Python FastAPI is unreachable.
 * Never fabricates historical tickets or unverified confirmed causes.
 */
export function runTsInvestigationFallback(
  query: InvestigationQueryInput,
  candidates: InvestigationCandidateInput[],
  options: { maxCases?: number; nearbyRadiusMeters?: number } = {},
): ParsedAssistOutput {
  const started = Date.now();
  const maxCases = Math.max(1, Math.min(12, options.maxCases ?? 6));
  const nearbyRadiusMeters = options.nearbyRadiusMeters ?? 1500;

  const playbookKey = detectInvestigationPlaybookTs(
    `${query.title} ${query.description}`,
    query.categoryName || '',
    query.visionClasses,
  );
  const playbook = TS_PLAYBOOKS[playbookKey] ?? TS_PLAYBOOKS.general_civic;

  const qNorm = normalizeCivicConceptsTs(`${query.title} ${query.description}`);
  const qTokens = tokenizeForSimilarity(qNorm);
  const qCat = (query.categoryName || '').trim().toLowerCase();

  const validCandidates = candidates.filter((c) => c.id !== query.id);
  const scored: RetrievedCaseItem[] = [];
  const nearby: RetrievedCaseItem[] = [];

  for (const cand of validCandidates) {
    const cNorm = normalizeCivicConceptsTs(`${cand.title} ${cand.description}`);
    const jaccard = computeTokenJaccardSimilarity(qNorm, cNorm);
    const cTokens = tokenizeForSimilarity(cNorm);
    let overlap = 0;
    qTokens.forEach((tok) => {
      if (cTokens.has(tok)) overlap += 1;
    });
    const dice = qTokens.size + cTokens.size > 0 ? (2 * overlap) / (qTokens.size + cTokens.size) : 0;
    const semSim = Math.min(1, Math.max(jaccard, dice));

    const cCat = (cand.categoryName || '').trim().toLowerCase();
    const catMatch = Boolean(qCat && cCat && qCat === cCat);
    let distM: number | null = null;
    if (
      typeof query.latitude === 'number' &&
      typeof query.longitude === 'number' &&
      typeof cand.latitude === 'number' &&
      typeof cand.longitude === 'number' &&
      (query.latitude !== 0 || query.longitude !== 0) &&
      (cand.latitude !== 0 || cand.longitude !== 0)
    ) {
      distM = Number(
        calculateHaversineDistanceMeters(query.latitude, query.longitude, cand.latitude, cand.longitude).toFixed(1),
      );
    }

    const status = (cand.status || 'SUBMITTED').toUpperCase();
    const isResolved = RESOLVED_STATUS_SET.has(status);
    const resNotes = cand.resolutionNotes?.trim() || null;
    const reopenCount = cand.reopenCount ?? 0;
    const rating = cand.feedbackRating ?? null;

    const geoBoost =
      distM !== null && distM <= nearbyRadiusMeters
        ? Math.max(0, 1 - distM / nearbyRadiusMeters) * 0.14
        : 0;
    const catBoost = catMatch ? 0.16 : 0;
    let qualAdj = 0;
    if (isResolved && resNotes) {
      qualAdj += rating !== null && rating >= 4 && reopenCount === 0 ? 0.08 : 0.04;
    }
    if (reopenCount > 0 || (rating !== null && rating <= 2)) {
      qualAdj -= 0.06;
    }

    const combined = Number(
      Math.max(0, Math.min(1, 0.72 * semSim + catBoost + geoBoost + qualAdj)).toFixed(4),
    );

    const item: RetrievedCaseItem = {
      id: cand.id,
      ticketId: cand.ticketId,
      title: cand.title,
      status,
      priority: cand.priority ?? null,
      categoryName: cand.categoryName ?? null,
      departmentName: cand.departmentName ?? null,
      ward: cand.ward ?? null,
      similarityScore: combined,
      semanticScore: Number(semSim.toFixed(4)),
      categoryMatch: catMatch,
      distanceMeters: distM,
      isResolved,
      resolutionNotes: resNotes,
      turnaroundHours: cand.turnaroundHours ?? null,
      feedbackRating: rating,
      reopenCount,
      createdAt: cand.createdAt ?? null,
      resolvedAt: cand.resolvedAt ?? null,
    };

    if (combined >= 0.25 || (catMatch && distM !== null && distM <= 800)) {
      scored.push(item);
    }
    if (distM !== null && distM <= nearbyRadiusMeters) {
      nearby.push(item);
    }
  }

  scored.sort((a, b) => {
    const aRes = a.isResolved && a.resolutionNotes ? 1 : 0;
    const bRes = b.isResolved && b.resolutionNotes ? 1 : 0;
    if (bRes !== aRes) return bRes - aRes;
    return b.similarityScore - a.similarityScore;
  });
  const retrievedCases = scored.slice(0, maxCases);

  nearby.sort((a, b) => (a.distanceMeters ?? 1e9) - (b.distanceMeters ?? 1e9));
  const nearbyOut = nearby.slice(0, 8);
  const resolvedWithNotes = retrievedCases.filter((c) => c.isResolved && c.resolutionNotes);
  const nearbyActive = nearbyOut.filter((c) => ACTIVE_STATUS_SET.has(c.status));
  const reopenedMatches = retrievedCases.filter((c) => c.reopenCount > 0);

  const checklist: InvestigationChecklistItem[] = playbook.checklist.map((item) => ({
    ...item,
    checked: false,
  }));
  if (query.isInHotspot) {
    checklist.push({
      id: 'ctx-hotspot',
      category: 'COORDINATION',
      priority: 'REQUIRED',
      step: `Coordinate ward-level sweep: complaint lies inside active DBSCAN hotspot (${query.hotspotLabel || 'Clustered Zone'}).`,
      rationale: 'Multiple geotagged tickets in this hotspot suggest a potential shared corridor issue.',
      checked: false,
    });
  }
  if (query.visionBlurry || query.visionPoorLighting) {
    checklist.push({
      id: 'ctx-cv-quality',
      category: 'EVIDENCE',
      priority: 'REQUIRED',
      step: 'Capture a sharper, well-lit inspection photo (intake image flagged blurry or poor exposure by OpenCV).',
      rationale: 'Ensures reliable before/after repair verification.',
      checked: false,
    });
  }
  if (query.visionClasses.length > 0) {
    checklist.push({
      id: 'ctx-cv-verify',
      category: 'SITE_INSPECTION',
      priority: 'RECOMMENDED',
      step: `Confirm field extent of CV-detected hazard(s): ${Array.from(new Set(query.visionClasses)).join(', ')}.`,
      rationale: 'Human officer must confirm automated visual detections on site.',
      checked: false,
    });
  }
  if (nearbyActive.length > 0) {
    checklist.push({
      id: 'ctx-nearby',
      category: 'COORDINATION',
      priority: 'RECOMMENDED',
      step: `Cross-check ${nearbyActive.length} active nearby complaint(s) within ${Math.round(nearbyRadiusMeters)}m for joint crew dispatch.`,
      rationale: 'Prevents redundant dispatches or incomplete spot repairs.',
      checked: false,
    });
  }
  if (reopenedMatches.length > 0) {
    const ids = reopenedMatches.slice(0, 2).map((c) => c.ticketId).join(', ');
    checklist.push({
      id: 'ctx-reopen',
      category: 'DIAGNOSTIC',
      priority: 'REQUIRED',
      step: `Review prior reopened case(s) (${ids}) to avoid repeating an incomplete repair method.`,
      rationale: 'Similar ticket(s) required rework after prior closure.',
      checked: false,
    });
  }

  const recommendations: ResolutionRecommendationItem[] = [];
  for (const hc of resolvedWithNotes.slice(0, 3)) {
    const ratingStr = hc.feedbackRating ? ` · Citizen rating ${hc.feedbackRating}/5` : '';
    const reopenWarn = hc.reopenCount > 0 ? ' [Caution: reopened previously]' : '';
    recommendations.push({
      source: 'HISTORICAL_CASE',
      citedTicketId: hc.ticketId,
      similarityScore: hc.similarityScore,
      text: `Reference ${hc.ticketId} (${Math.round(hc.similarityScore * 100)}% match${ratingStr}): ${(hc.resolutionNotes || '').slice(0, 260)}${reopenWarn}`,
    });
  }
  for (const sop of playbook.sopRecommendations) {
    recommendations.push({
      source: 'STANDARD_SOP',
      citedTicketId: null,
      similarityScore: null,
      text: sop,
    });
  }

  const validIds = new Set(validCandidates.map((c) => c.ticketId));
  const allCitedValid = recommendations.every(
    (r) => r.citedTicketId === null || validIds.has(r.citedTicketId),
  );

  return {
    ok: true,
    modelVersion: TS_INVESTIGATION_MODEL_VERSION,
    retrievalBackend: 'ts-rag-fallback',
    synthesisProvider: 'grounded-template',
    playbookKey,
    playbookLabel: playbook.label,
    similarCaseCount: retrievedCases.length,
    resolvedCaseCount: resolvedWithNotes.length,
    nearbyCount: nearbyOut.length,
    retrievedCases,
    nearbyComplaints: nearbyOut,
    possibleRootCauses: playbook.possibleCauses.map((c) => ({
      ...c,
      confirmed: false,
      statusLabel: 'POSSIBLE (UNCONFIRMED)',
    })),
    investigationChecklist: checklist,
    resolutionRecommendations: recommendations,
    groundingCheck: {
      allCitedTicketsValid: allCitedValid,
      zeroHistoricalCases: retrievedCases.length === 0,
    },
    evidenceNote:
      retrievedCases.length > 0 || nearbyOut.length > 0
        ? `Retrieved ${retrievedCases.length} similar record(s) (${resolvedWithNotes.length} resolved with notes) and ${nearbyOut.length} nearby record(s) within ${Math.round(nearbyRadiusMeters)}m.`
        : 'No matching historical or nearby complaints found in the current database scope. Checklist uses standard SOP templates only.',
    inferenceMs: Math.max(1, Date.now() - started),
  };
}

export function authorizeStaffInvestigationAccess(
  complaint: {
    departmentId: string | null;
    municipalityId: string | null;
    assignment: { departmentOfficerId: string } | null;
  },
  actor: InvestigationActorContext,
): { allowed: true } | { allowed: false; error: string } {
  if (!INVESTIGATION_ALLOWED_ROLES.includes(actor.role as (typeof INVESTIGATION_ALLOWED_ROLES)[number])) {
    return {
      allowed: false,
      error: 'Forbidden: Only Admin, Department Head, or Department Officer staff may access investigation briefs.',
    };
  }
  if (actor.role === 'SUPER_ADMIN') {
    return { allowed: true };
  }
  if (actor.municipalityId && complaint.municipalityId && actor.municipalityId !== complaint.municipalityId) {
    return { allowed: false, error: 'Forbidden: Cross-municipality complaint access denied.' };
  }
  if (actor.role === 'DEPARTMENT_HEAD') {
    if (actor.departmentId && complaint.departmentId && actor.departmentId !== complaint.departmentId) {
      return { allowed: false, error: 'Forbidden: Complaint belongs to another department.' };
    }
    return { allowed: true };
  }
  if (actor.role === 'DEPARTMENT_OFFICER') {
    const assigned = complaint.assignment?.departmentOfficerId === actor.id;
    const sameDept = Boolean(actor.departmentId && complaint.departmentId === actor.departmentId);
    if (!assigned && !sameDept) {
      return { allowed: false, error: 'Forbidden: Complaint belongs to another department or officer.' };
    }
  }
  return { allowed: true };
}

async function callPythonInvestigationAssist(
  query: InvestigationQueryInput,
  candidates: InvestigationCandidateInput[],
  options: { maxCases: number; nearbyRadiusMeters: number },
): Promise<ParsedAssistOutput | null> {
  const baseUrl = getMlServiceUrl();
  if (!baseUrl) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const secret = process.env.ML_SERVICE_SECRET?.trim();
    if (secret) {
      headers.Authorization = `Bearer ${secret}`;
    }

    const res = await fetch(`${baseUrl}/api/v1/investigation/assist`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        query,
        candidates,
        maxCases: options.maxCases,
        nearbyRadiusMeters: options.nearbyRadiusMeters,
      }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const parsed = pythonAssistResponseSchema.safeParse(json);
    if (!parsed.success || !parsed.data.ok) return null;
    return parsed.data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function serializeBrief(row: any) {
  return {
    id: row.id,
    complaintId: row.complaintId,
    modelVersion: row.modelVersion,
    retrievalBackend: row.retrievalBackend,
    synthesisProvider: row.synthesisProvider,
    playbookKey: row.playbookKey,
    similarCaseCount: row.similarCaseCount,
    resolvedCaseCount: row.resolvedCaseCount,
    nearbyCount: row.nearbyCount,
    inActiveHotspot: row.inActiveHotspot,
    hotspotLabel: row.hotspotLabel,
    retrievedCases: Array.isArray(row.retrievedCasesJson) ? row.retrievedCasesJson : [],
    nearbyComplaints: Array.isArray(row.nearbyComplaintsJson) ? row.nearbyComplaintsJson : [],
    possibleRootCauses: Array.isArray(row.possibleCausesJson) ? row.possibleCausesJson : [],
    investigationChecklist: Array.isArray(row.checklistJson) ? row.checklistJson : [],
    resolutionRecommendations: Array.isArray(row.recommendationsJson) ? row.recommendationsJson : [],
    departmentContext: row.departmentContextJson ?? null,
    reviewStatus: row.reviewStatus,
    confirmedRootCause: row.confirmedRootCause ?? null,
    reviewerNotes: row.reviewerNotes ?? null,
    helpfulnessRating: row.helpfulnessRating ?? null,
    reviewedByUserId: row.reviewedByUserId ?? null,
    reviewedAt: row.reviewedAt ? new Date(row.reviewedAt).toISOString() : null,
    inferenceMs: row.inferenceMs ?? null,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

export async function getLatestComplaintInvestigationBrief(
  complaintId: string,
  actor: InvestigationActorContext,
) {
  const complaint = await prisma.complaint.findUnique({
    where: { id: complaintId },
    select: {
      id: true,
      ticketId: true,
      departmentId: true,
      municipalityId: true,
      assignment: { select: { departmentOfficerId: true } },
      investigationBriefs: {
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  });

  if (!complaint) {
    return { ok: false as const, statusCode: 404, error: 'Complaint not found.' };
  }

  const access = authorizeStaffInvestigationAccess(complaint, actor);
  if (!access.allowed) {
    return { ok: false as const, statusCode: 403, error: access.error };
  }

  const latest = complaint.investigationBriefs[0] ?? null;
  return {
    ok: true as const,
    complaintId: complaint.id,
    ticketId: complaint.ticketId,
    brief: latest ? serializeBrief(latest) : null,
  };
}

export async function generateComplaintInvestigationBrief(
  complaintId: string,
  actor: InvestigationActorContext,
  options: { maxCases?: number; nearbyRadiusMeters?: number } = {},
) {
  const maxCases = options.maxCases ?? 6;
  const nearbyRadiusMeters = options.nearbyRadiusMeters ?? 1500;

  const complaint = await prisma.complaint.findUnique({
    where: { id: complaintId },
    select: {
      id: true,
      ticketId: true,
      title: true,
      titleEn: true,
      description: true,
      descriptionEn: true,
      priority: true,
      status: true,
      departmentId: true,
      municipalityId: true,
      createdAt: true,
      category: { select: { id: true, name: true } },
      department: { select: { id: true, name: true } },
      municipality: { select: { name: true, city: true, state: true } },
      location: { select: { latitude: true, longitude: true, address: true, ward: true } },
      assignment: { select: { departmentOfficerId: true } },
      imageVisionAnalyses: {
        orderBy: { analyzedAt: 'desc' },
        take: 5,
        select: {
          predictedClass: true,
          isBlurry: true,
          isPoorLighting: true,
        },
      },
    },
  });

  if (!complaint) {
    return { ok: false as const, statusCode: 404, error: 'Complaint not found.' };
  }

  const access = authorizeStaffInvestigationAccess(complaint, actor);
  if (!access.allowed) {
    return { ok: false as const, statusCode: 403, error: access.error };
  }

  const wardLabel =
    complaint.location?.ward?.trim() ||
    extractWardLabel(complaint.location?.address, complaint.municipality);

  // Pull strictly anonymized historical + nearby candidates in the same municipality.
  // Query resolved history and active/recent tickets separately so PostgreSQL DESC NULLS FIRST
  // can never starve resolved complaints out of the retrieval window.
  const baseCandidateWhere: Prisma.ComplaintWhereInput = {
    id: { not: complaint.id },
  };
  if (complaint.municipalityId) {
    baseCandidateWhere.municipalityId = complaint.municipalityId;
  }

  const candidateSelect = {
    id: true,
    ticketId: true,
    title: true,
    titleEn: true,
    description: true,
    descriptionEn: true,
    status: true,
    priority: true,
    resolutionNotes: true,
    reopenCount: true,
    createdAt: true,
    resolvedAt: true,
    category: { select: { name: true } },
    department: { select: { name: true } },
    municipality: { select: { name: true, city: true, state: true } },
    location: { select: { latitude: true, longitude: true, address: true, ward: true } },
    feedback: { select: { rating: true } },
  } satisfies Prisma.ComplaintSelect;

  const [resolvedCandidateRows, activeCandidateRows, deptStatsRows, latestHotspots] = await Promise.all([
    prisma.complaint.findMany({
      where: {
        ...baseCandidateWhere,
        status: { in: ['RESOLVED', 'CLOSED'] },
      },
      take: 120,
      orderBy: [{ resolvedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      select: candidateSelect,
    }),
    prisma.complaint.findMany({
      where: {
        ...baseCandidateWhere,
        status: { notIn: ['RESOLVED', 'CLOSED'] },
      },
      take: 100,
      orderBy: [{ createdAt: 'desc' }],
      select: candidateSelect,
    }),
    complaint.departmentId
      ? prisma.complaint.findMany({
          where: { departmentId: complaint.departmentId },
          take: 500,
          select: {
            status: true,
            reopenCount: true,
            createdAt: true,
            resolvedAt: true,
          },
        })
      : Promise.resolve([]),
    complaint.location
      ? prisma.geoHotspotSnapshot.findMany({
          where: complaint.municipalityId ? { municipalityId: complaint.municipalityId } : undefined,
          orderBy: { computedAt: 'desc' },
          take: 20,
          select: {
            label: true,
            centroidLatitude: true,
            centroidLongitude: true,
            radiusMeters: true,
          },
        })
      : Promise.resolve([]),
  ]);

  const candidateRows = [...resolvedCandidateRows, ...activeCandidateRows];

  let inActiveHotspot = false;
  let hotspotLabel: string | null = null;
  if (complaint.location && latestHotspots.length > 0) {
    for (const hs of latestHotspots) {
      const dist = calculateHaversineDistanceMeters(
        complaint.location.latitude,
        complaint.location.longitude,
        hs.centroidLatitude,
        hs.centroidLongitude,
      );
      if (dist <= Math.max(hs.radiusMeters, 300)) {
        inActiveHotspot = true;
        hotspotLabel = hs.label;
        break;
      }
    }
  }

  const visionClasses = Array.from(
    new Set(
      complaint.imageVisionAnalyses
        .map((v) => v.predictedClass)
        .filter((v): v is string => Boolean(v)),
    ),
  );
  const visionBlurry = complaint.imageVisionAnalyses.some((v) => v.isBlurry);
  const visionPoorLighting = complaint.imageVisionAnalyses.some((v) => v.isPoorLighting);

  const queryPayload: InvestigationQueryInput = {
    id: complaint.id,
    ticketId: complaint.ticketId,
    title: complaint.titleEn || complaint.title,
    description: complaint.descriptionEn || complaint.description,
    categoryName: complaint.category?.name ?? null,
    departmentName: complaint.department?.name ?? null,
    ward: wardLabel,
    priority: complaint.priority ?? null,
    latitude: complaint.location?.latitude ?? null,
    longitude: complaint.location?.longitude ?? null,
    createdAt: complaint.createdAt.toISOString(),
    visionClasses,
    visionBlurry,
    visionPoorLighting,
    isInHotspot: inActiveHotspot,
    hotspotLabel,
  };

  const candidatesPayload: InvestigationCandidateInput[] = candidateRows.map((c) => {
    const turnaround =
      c.resolvedAt && c.createdAt
        ? Number(Math.max(0, (c.resolvedAt.getTime() - c.createdAt.getTime()) / 3_600_000).toFixed(1))
        : null;
    return {
      id: c.id,
      ticketId: c.ticketId,
      title: c.titleEn || c.title,
      description: (c.descriptionEn || c.description).slice(0, 1200),
      status: c.status,
      priority: c.priority ?? null,
      categoryName: c.category?.name ?? null,
      departmentName: c.department?.name ?? null,
      ward: c.location?.ward?.trim() || extractWardLabel(c.location?.address, c.municipality),
      latitude: c.location?.latitude ?? null,
      longitude: c.location?.longitude ?? null,
      resolutionNotes: c.resolutionNotes ?? null,
      turnaroundHours: turnaround,
      feedbackRating: c.feedback?.rating ?? null,
      reopenCount: c.reopenCount ?? 0,
      createdAt: c.createdAt.toISOString(),
      resolvedAt: c.resolvedAt ? c.resolvedAt.toISOString() : null,
    };
  });

  // Department workload & historical context (real DB aggregate)
  const deptOpen = deptStatsRows.filter((r) => ACTIVE_STATUS_SET.has(r.status)).length;
  const deptResolvedRows = deptStatsRows.filter((r) => RESOLVED_STATUS_SET.has(r.status) && r.resolvedAt);
  const deptReopened = deptStatsRows.filter((r) => (r.reopenCount ?? 0) > 0).length;
  const deptAvgHours =
    deptResolvedRows.length > 0
      ? Number(
          (
            deptResolvedRows.reduce(
              (acc, r) => acc + Math.max(0, (r.resolvedAt!.getTime() - r.createdAt.getTime()) / 3_600_000),
              0,
            ) / deptResolvedRows.length
          ).toFixed(1),
        )
      : null;

  const departmentContext = {
    departmentId: complaint.department?.id ?? null,
    departmentName: complaint.department?.name ?? 'Unassigned',
    openCount: deptOpen,
    resolvedCount: deptResolvedRows.length,
    reopenedCount: deptReopened,
    avgTurnaroundHours: deptAvgHours,
    ward: wardLabel,
  };

  const pythonOut = await callPythonInvestigationAssist(queryPayload, candidatesPayload, {
    maxCases,
    nearbyRadiusMeters,
  });
  const assistOut =
    pythonOut ?? runTsInvestigationFallback(queryPayload, candidatesPayload, { maxCases, nearbyRadiusMeters });

  const persisted = await prisma.investigationBrief.create({
    data: {
      complaintId: complaint.id,
      modelVersion: assistOut.modelVersion.slice(0, 64),
      retrievalBackend: assistOut.retrievalBackend.slice(0, 48),
      synthesisProvider: assistOut.synthesisProvider.slice(0, 48),
      playbookKey: assistOut.playbookKey.slice(0, 64),
      similarCaseCount: assistOut.similarCaseCount,
      resolvedCaseCount: assistOut.resolvedCaseCount,
      nearbyCount: assistOut.nearbyCount,
      inActiveHotspot,
      hotspotLabel: hotspotLabel ? hotspotLabel.slice(0, 160) : null,
      retrievedCasesJson: assistOut.retrievedCases as unknown as Prisma.InputJsonValue,
      nearbyComplaintsJson: assistOut.nearbyComplaints as unknown as Prisma.InputJsonValue,
      possibleCausesJson: assistOut.possibleRootCauses as unknown as Prisma.InputJsonValue,
      checklistJson: assistOut.investigationChecklist as unknown as Prisma.InputJsonValue,
      recommendationsJson: assistOut.resolutionRecommendations as unknown as Prisma.InputJsonValue,
      departmentContextJson: departmentContext as unknown as Prisma.InputJsonValue,
      reviewStatus: 'PENDING_REVIEW',
      generatedByUserId: actor.id,
      inferenceMs: assistOut.inferenceMs,
    },
  });

  await addAuditLog({
    actorId: actor.id,
    actorName: actor.name,
    action: 'INVESTIGATION_BRIEF_GENERATED',
    entityType: 'Complaint',
    targetId: complaint.id,
    targetName: complaint.ticketId,
    metadata: {
      briefId: persisted.id,
      retrievalBackend: assistOut.retrievalBackend,
      playbookKey: assistOut.playbookKey,
      similarCaseCount: assistOut.similarCaseCount,
      nearbyCount: assistOut.nearbyCount,
      allCitedTicketsValid: assistOut.groundingCheck.allCitedTicketsValid,
    },
  }).catch(() => {});

  return {
    ok: true as const,
    brief: serializeBrief(persisted),
    evidenceNote: assistOut.evidenceNote,
    groundingCheck: assistOut.groundingCheck,
    playbookLabel: assistOut.playbookLabel,
  };
}

export async function reviewComplaintInvestigationBrief(
  complaintId: string,
  actor: InvestigationActorContext,
  input: z.infer<typeof reviewInvestigationSchema>,
) {
  const complaint = await prisma.complaint.findUnique({
    where: { id: complaintId },
    select: {
      id: true,
      ticketId: true,
      departmentId: true,
      municipalityId: true,
      assignment: { select: { departmentOfficerId: true } },
      investigationBriefs: {
        orderBy: { createdAt: 'desc' },
        take: 10,
      },
    },
  });

  if (!complaint) {
    return { ok: false as const, statusCode: 404, error: 'Complaint not found.' };
  }

  const access = authorizeStaffInvestigationAccess(complaint, actor);
  if (!access.allowed) {
    return { ok: false as const, statusCode: 403, error: access.error };
  }

  const target = input.briefId
    ? complaint.investigationBriefs.find((b) => b.id === input.briefId)
    : complaint.investigationBriefs[0];
  if (!target) {
    return {
      ok: false as const,
      statusCode: 404,
      error: 'No investigation brief exists yet for this complaint. Generate one first.',
    };
  }

  let updatedChecklist = Array.isArray(target.checklistJson)
    ? (target.checklistJson as unknown as InvestigationChecklistItem[])
    : [];

  if (Array.isArray(input.checkedItemIds)) {
    const checkedSet = new Set(input.checkedItemIds);
    updatedChecklist = updatedChecklist.map((item) => ({
      ...item,
      checked: checkedSet.has(item.id),
    }));
  }

  const hasDecisionChange =
    input.reviewStatus !== undefined ||
    input.confirmedRootCause !== undefined ||
    input.reviewerNotes !== undefined ||
    input.helpfulnessRating !== undefined;

  const updated = await prisma.investigationBrief.update({
    where: { id: target.id },
    data: {
      checklistJson: updatedChecklist as unknown as Prisma.InputJsonValue,
      ...(input.reviewStatus !== undefined ? { reviewStatus: input.reviewStatus } : {}),
      ...(input.confirmedRootCause !== undefined ? { confirmedRootCause: input.confirmedRootCause } : {}),
      ...(input.reviewerNotes !== undefined ? { reviewerNotes: input.reviewerNotes } : {}),
      ...(input.helpfulnessRating !== undefined ? { helpfulnessRating: input.helpfulnessRating } : {}),
      ...(hasDecisionChange ? { reviewedByUserId: actor.id, reviewedAt: new Date() } : {}),
    },
  });

  if (hasDecisionChange) {
    await addAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      action: 'INVESTIGATION_BRIEF_REVIEWED',
      entityType: 'Complaint',
      targetId: complaint.id,
      targetName: complaint.ticketId,
      metadata: {
        briefId: updated.id,
        reviewStatus: updated.reviewStatus,
        helpfulnessRating: updated.helpfulnessRating,
        hasConfirmedRootCause: Boolean(updated.confirmedRootCause),
      },
    }).catch(() => {});
  }

  return {
    ok: true as const,
    brief: serializeBrief(updated),
  };
}

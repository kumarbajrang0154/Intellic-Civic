import prisma from '@/lib/prisma';
import { AiPredictionEventType, ComplaintStatus, PriorityLevel, EvidenceStage, UserRole, Prisma } from '@prisma/client';
import { addAuditLog } from '@/lib/audit-store';
import { getDefaultMunicipality } from '@/lib/staff-dept-store';
import {
  verifyComplaintPhoto,
  type CategoryInfo,
} from '@/services/gemini-service';
import {
  analyzeComplaintIntelligence,
  appendAiPredictionHistory,
} from '@/services/ai-intelligence-service';
import {
  submitComplaintFeedback,
  reopenCitizenComplaint,
} from '@/services/complaint-loop-service';
import {
  checkPreSubmitSemanticDuplicates,
  linkNewComplaintToRelatedIssue,
} from '@/services/semantic-duplicate-service';
import { extractWardLabel } from '@/services/transparency-service';
import {
  analyzeImageWithPythonCv,
  buildSafeImagePreview,
} from '@/services/vision-intelligence-service';

export interface ComplaintCategory {
  id: string;
  name: string;
  description: string;
  departmentId: string;
  icon?: string;
}

export interface ComplaintLocation {
  address?: string;
  ward?: string;
  latitude: number;
  longitude: number;
}

export interface ComplaintEvidence {
  id: string;
  imageUrl: string;
  stage?: 'BEFORE' | 'DURING' | 'AFTER';
  uploadedAt: string;
}

export interface StatusHistoryItem {
  id: string;
  fromStatus?: string;
  toStatus: string;
  changedAt: string;
  changedByUser?: {
    name: string;
  };
  notes?: string;
}

export interface ComplaintFeedback {
  id: string;
  rating: number;
  comment?: string;
  createdAt: string;
}

export interface PotentialDuplicate {
  id: string;
  ticketId: string;
  title: string;
  description: string;
  status?: string;
  address?: string;
  similarityScore: number;
  semanticScore?: number;
  distanceMeters?: number | null;
  hoursApart?: number | null;
  categoryMatch?: boolean;
  reasons?: string[];
  cautions?: string[];
  clusterId?: string | null;
  clusterCode?: string | null;
  clusterTitle?: string | null;
  createdAt: string;
}

export interface Complaint {
  id: string;
  ticketId: string;
  title: string;
  description: string;
  language?: string | null;
  titleEn?: string | null;
  descriptionEn?: string | null;
  status: 'SUBMITTED' | 'AI_PROCESSING' | 'PENDING_DEPT_REVIEW' | 'ASSIGNED' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED' | 'REJECTED' | 'DUPLICATE';
  priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  needsTriage?: boolean;
  categoryId?: string;
  category?: ComplaintCategory | null;
  originalCategoryId?: string;
  originalCategory?: ComplaintCategory | null;
  departmentId?: string;
  department?: { id: string; name: string } | null;
  aiRecommendedDepartmentId?: string;
  aiRecommendedDepartment?: { id: string; name: string } | null;
  clusterId?: string | null;
  cluster?: {
    id: string;
    clusterCode: string;
    title: string;
    primaryComplaintId?: string | null;
  } | null;
  municipalityId?: string;
  location?: ComplaintLocation | null;
  evidence: ComplaintEvidence[];
  statusHistory: StatusHistoryItem[];
  feedback?: ComplaintFeedback | null;
  citizenId: string;
  citizenName?: string;
  citizenMobile?: string;
  citizen?: { id: string; name: string; email?: string | null; mobileNumber?: string | null } | null;
  assignment?: {
    assignedAt: string;
    departmentOfficer?: { id: string; name: string; email?: string | null } | null;
  } | null;
  assignedFieldWorkerId?: string | null;
  assignedFieldWorker?: { id: string; name: string } | null;
  readyForReview?: boolean;
  fieldWorkerRemarks?: string;
  isVoiceInput?: boolean;
  voiceTranscript?: string;
  reopenCount?: number;
  reopenedAt?: string;
  reopenReason?: string;
  resolutionNotes?: string;
  voteCount?: number;
  hasVoted?: boolean;
  escalatedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  closedAt?: string;
  clientRequestId?: string | null;
  capturedAt?: string | null;
  aiPrediction?: {
    id?: string;
    suggestedCategoryId?: string | null;
    suggestedCategory?: { id: string; name: string } | null;
    suggestedDepartmentId?: string | null;
    suggestedDepartment?: { id: string; name: string } | null;
    suggestedPriority?: string | null;
    confidenceScore?: number | null;
    isRejected?: boolean;
    suggestedSummary?: string | null;
    detectedLanguage?: string | null;
    modelVersion?: string | null;
    explanationJson?: any;
    overriddenByUserId?: string | null;
    overriddenByUser?: { id: string; name: string; role?: string | null } | null;
    overriddenAt?: string | null;
    overrideReason?: string | null;
    inferenceMs?: number | null;
    createdAt?: string | null;
    history?: Array<{
      id: string;
      eventType: string;
      modelName: string;
      modelVersion: string;
      provider: string;
      suggestedCategoryId?: string | null;
      suggestedDepartmentId?: string | null;
      suggestedPriority?: string | null;
      confidenceScore?: number | null;
      detectedLanguage?: string | null;
      summary?: string | null;
      explanationJson?: any;
      actorUserId?: string | null;
      actorUser?: { id: string; name: string; role?: string | null } | null;
      notes?: string | null;
      inferenceMs?: number | null;
      createdAt: string;
    }>;
    rawResponse?: {
      recommendation?: string;
      statusMessage?: string;
      needsManualTriage?: boolean;
      [key: string]: any;
    };
  } | null;
}

export const DEFAULT_CATEGORIES: ComplaintCategory[] = [
  {
    id: 'cat-sanitation',
    name: 'Sanitation & Solid Waste',
    description: 'Garbage collection, street cleaning, overflow dumpsters, waste disposal.',
    departmentId: 'dept_solid_waste',
    icon: 'Trash2',
  },
  {
    id: 'cat-roads',
    name: 'Roads & Infrastructure',
    description: 'Potholes, broken footpaths, damaged bridges, missing manhole covers.',
    departmentId: 'dept_roads_infra',
    icon: 'Construction',
  },
  {
    id: 'cat-water',
    name: 'Water Supply & Sanitation',
    description: 'Pipeline leaks, contaminated water supply, low pressure, drainage blockage.',
    departmentId: 'dept_water_sanitation',
    icon: 'Droplets',
  },
  {
    id: 'cat-electricity',
    name: 'Electricity & Streetlights',
    description: 'Non-functional streetlights, dangerous loose wiring, transformer spark.',
    departmentId: 'dept_electricity_lights',
    icon: 'Zap',
  },
];

export async function listCategories(): Promise<ComplaintCategory[]> {
  const cats = await prisma.category.findMany();
  if (cats.length === 0) return DEFAULT_CATEGORIES;
  return cats.map((c) => ({
    id: c.id,
    name: c.name,
    description: c.description,
    departmentId: c.departmentId,
    icon: DEFAULT_CATEGORIES.find((d) => d.id === c.id)?.icon || 'FileText',
  }));
}

export function generateTicketId(): string {
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randomNum = Math.floor(1000 + Math.random() * 9000);
  return `INC-${dateStr}-${randomNum}`;
}

const AI_PREDICTION_INCLUDE = {
  include: {
    suggestedCategory: { select: { id: true, name: true } },
    suggestedDepartment: { select: { id: true, name: true } },
    overriddenByUser: { select: { id: true, name: true, role: true } },
  },
};

const DEFAULT_INCLUDE = {
  citizen: true,
  category: true,
  department: true,
  aiRecommendedDepartment: true,
  cluster: { select: { id: true, clusterCode: true, title: true, primaryComplaintId: true } },
  assignedFieldWorker: true,
  assignment: {
    include: {
      departmentOfficer: { select: { id: true, name: true, email: true } },
    },
  },
  location: true,
  images: true,
  evidence: true,
  statusHistory: {
    include: {
      changedByUser: true,
    },
    orderBy: { changedAt: 'asc' as const },
  },
  feedback: true,
  aiPrediction: AI_PREDICTION_INCLUDE,
  aiPredictionHistories: {
    include: {
      actorUser: { select: { id: true, name: true, role: true } },
    },
    orderBy: { createdAt: 'desc' as const },
    take: 10,
  },
};

const CREATE_INCLUDE = {
  citizen: true,
  category: true,
  department: true,
  aiRecommendedDepartment: true,
  cluster: { select: { id: true, clusterCode: true, title: true, primaryComplaintId: true } },
  location: true,
  images: true,
  aiPrediction: AI_PREDICTION_INCLUDE,
  aiPredictionHistories: {
    include: {
      actorUser: { select: { id: true, name: true, role: true } },
    },
    orderBy: { createdAt: 'desc' as const },
    take: 10,
  },
};

function formatComplaint(raw: any): Complaint {
  const evidenceList: ComplaintEvidence[] = [];

  // Include images uploaded by citizen
  if (Array.isArray(raw.images)) {
    raw.images.forEach((img: any) => {
      evidenceList.push({
        id: img.id,
        imageUrl: img.imageUrl,
        stage: 'BEFORE',
        uploadedAt: img.uploadedAt instanceof Date ? img.uploadedAt.toISOString() : new Date(img.uploadedAt).toISOString(),
      });
    });
  }

  // Include repair evidence uploaded by field worker
  if (Array.isArray(raw.evidence)) {
    raw.evidence.forEach((ev: any) => {
      evidenceList.push({
        id: ev.id,
        imageUrl: ev.imageUrl,
        stage: ev.stage,
        uploadedAt: ev.uploadedAt instanceof Date ? ev.uploadedAt.toISOString() : new Date(ev.uploadedAt).toISOString(),
      });
    });
  }

  const statusHistory: StatusHistoryItem[] = Array.isArray(raw.statusHistory)
    ? raw.statusHistory.map((sh: any) => ({
        id: sh.id,
        fromStatus: sh.fromStatus || undefined,
        toStatus: sh.toStatus,
        changedAt: sh.changedAt instanceof Date ? sh.changedAt.toISOString() : new Date(sh.changedAt).toISOString(),
        changedByUser: sh.changedByUser ? { name: sh.changedByUser.name } : undefined,
        notes: sh.notes || undefined,
      }))
    : [];

  const feedback: ComplaintFeedback | null = raw.feedback
    ? {
        id: raw.feedback.id,
        rating: raw.feedback.rating,
        comment: raw.feedback.comment || undefined,
        createdAt: raw.feedback.createdAt instanceof Date ? raw.feedback.createdAt.toISOString() : new Date(raw.feedback.createdAt).toISOString(),
      }
    : null;

  return {
    id: raw.id,
    ticketId: raw.ticketId,
    title: raw.title,
    description: raw.description,
    language: raw.language ?? null,
    titleEn: raw.titleEn ?? null,
    descriptionEn: raw.descriptionEn ?? null,
    status: raw.status,
    priority: raw.priority || 'MEDIUM',
    needsTriage: Boolean(!raw.categoryId || !raw.departmentId || (raw.aiPrediction?.rawResponse as any)?.needsManualTriage),
    categoryId: raw.categoryId || undefined,
    category: raw.category
      ? {
          id: raw.category.id,
          name: raw.category.name,
          description: raw.category.description,
          departmentId: raw.category.departmentId,
          icon: DEFAULT_CATEGORIES.find((d) => d.id === raw.category.id)?.icon || 'FileText',
        }
      : null,
    originalCategoryId: raw.originalCategoryId || undefined,
    originalCategory: raw.originalCategoryId
      ? (raw.originalCategoryId === raw.categoryId && raw.category
          ? {
              id: raw.category.id,
              name: raw.category.name,
              description: raw.category.description,
              departmentId: raw.category.departmentId,
              icon: DEFAULT_CATEGORIES.find((d) => d.id === raw.category.id)?.icon || 'FileText',
            }
          : DEFAULT_CATEGORIES.find((d) => d.id === raw.originalCategoryId) || null)
      : null,
    departmentId: raw.departmentId || undefined,
    department: raw.department ? { id: raw.department.id, name: raw.department.name } : null,
    aiRecommendedDepartmentId: raw.aiRecommendedDepartmentId || undefined,
    aiRecommendedDepartment: raw.aiRecommendedDepartment
      ? { id: raw.aiRecommendedDepartment.id, name: raw.aiRecommendedDepartment.name }
      : null,
    clusterId: raw.clusterId ?? null,
    cluster: raw.cluster
      ? {
          id: raw.cluster.id,
          clusterCode: raw.cluster.clusterCode,
          title: raw.cluster.title,
          primaryComplaintId: raw.cluster.primaryComplaintId ?? null,
        }
      : null,
    municipalityId: raw.municipalityId || undefined,
    location: raw.location
      ? {
          latitude: raw.location.latitude,
          longitude: raw.location.longitude,
          address: raw.location.address || undefined,
          ward: raw.location.ward || undefined,
        }
      : null,
    evidence: evidenceList,
    statusHistory,
    feedback,
    citizenId: raw.citizenId,
    citizenName: raw.citizen?.name || 'Citizen User',
    citizenMobile: raw.citizen?.mobileNumber || undefined,
    citizen: raw.citizen
      ? {
          id: raw.citizen.id,
          name: raw.citizen.name,
          email: raw.citizen.email ?? null,
          mobileNumber: raw.citizen.mobileNumber ?? null,
        }
      : null,
    assignment: raw.assignment
      ? {
          assignedAt:
            raw.assignment.assignedAt instanceof Date
              ? raw.assignment.assignedAt.toISOString()
              : new Date(raw.assignment.assignedAt).toISOString(),
          departmentOfficer: raw.assignment.departmentOfficer
            ? {
                id: raw.assignment.departmentOfficer.id,
                name: raw.assignment.departmentOfficer.name,
                email: raw.assignment.departmentOfficer.email ?? null,
              }
            : null,
        }
      : null,
    assignedFieldWorkerId: raw.assignedFieldWorkerId || null,
    assignedFieldWorker: raw.assignedFieldWorker
      ? { id: raw.assignedFieldWorker.id, name: raw.assignedFieldWorker.name }
      : null,
    readyForReview: Boolean(raw.readyForReview),
    fieldWorkerRemarks: raw.fieldWorkerRemarks || undefined,
    isVoiceInput: Boolean(raw.isVoiceInput),
    voiceTranscript: raw.voiceTranscript || undefined,
    reopenCount: raw.reopenCount || 0,
    reopenedAt: raw.reopenedAt ? (raw.reopenedAt instanceof Date ? raw.reopenedAt.toISOString() : new Date(raw.reopenedAt).toISOString()) : undefined,
    reopenReason: raw.reopenReason || undefined,
    resolutionNotes: raw.resolutionNotes || undefined,
    voteCount: typeof raw.voteCount === 'number' ? raw.voteCount : 0,
    hasVoted: Array.isArray(raw.votes) ? raw.votes.length > 0 : undefined,
    escalatedAt: raw.escalatedAt ? (raw.escalatedAt instanceof Date ? raw.escalatedAt.toISOString() : new Date(raw.escalatedAt).toISOString()) : null,
    createdAt: raw.createdAt instanceof Date ? raw.createdAt.toISOString() : new Date(raw.createdAt).toISOString(),
    updatedAt: raw.updatedAt instanceof Date ? raw.updatedAt.toISOString() : new Date(raw.updatedAt).toISOString(),
    resolvedAt: raw.resolvedAt ? (raw.resolvedAt instanceof Date ? raw.resolvedAt.toISOString() : new Date(raw.resolvedAt).toISOString()) : undefined,
    closedAt: raw.closedAt ? (raw.closedAt instanceof Date ? raw.closedAt.toISOString() : new Date(raw.closedAt).toISOString()) : undefined,
    clientRequestId: raw.clientRequestId ?? null,
    capturedAt: raw.capturedAt ? (raw.capturedAt instanceof Date ? raw.capturedAt.toISOString() : new Date(raw.capturedAt).toISOString()) : null,
    aiPrediction: raw.aiPrediction
      ? {
          id: raw.aiPrediction.id,
          suggestedCategoryId: raw.aiPrediction.suggestedCategoryId ?? null,
          suggestedCategory: raw.aiPrediction.suggestedCategory
            ? { id: raw.aiPrediction.suggestedCategory.id, name: raw.aiPrediction.suggestedCategory.name }
            : null,
          suggestedDepartmentId: raw.aiPrediction.suggestedDepartmentId ?? null,
          suggestedDepartment: raw.aiPrediction.suggestedDepartment
            ? { id: raw.aiPrediction.suggestedDepartment.id, name: raw.aiPrediction.suggestedDepartment.name }
            : null,
          suggestedPriority: raw.aiPrediction.suggestedPriority ?? null,
          confidenceScore:
            typeof raw.aiPrediction.confidenceScore === 'number' ? raw.aiPrediction.confidenceScore : null,
          isRejected: Boolean(raw.aiPrediction.isRejected),
          suggestedSummary: raw.aiPrediction.suggestedSummary ?? null,
          detectedLanguage: raw.aiPrediction.detectedLanguage ?? raw.language ?? null,
          modelVersion: raw.aiPrediction.modelVersion ?? null,
          explanationJson: raw.aiPrediction.explanationJson ?? null,
          overriddenByUserId: raw.aiPrediction.overriddenByUserId ?? null,
          overriddenByUser: raw.aiPrediction.overriddenByUser ?? null,
          overriddenAt: raw.aiPrediction.overriddenAt
            ? raw.aiPrediction.overriddenAt instanceof Date
              ? raw.aiPrediction.overriddenAt.toISOString()
              : new Date(raw.aiPrediction.overriddenAt).toISOString()
            : null,
          overrideReason: raw.aiPrediction.overrideReason ?? null,
          inferenceMs: typeof raw.aiPrediction.inferenceMs === 'number' ? raw.aiPrediction.inferenceMs : null,
          createdAt: raw.aiPrediction.createdAt
            ? raw.aiPrediction.createdAt instanceof Date
              ? raw.aiPrediction.createdAt.toISOString()
              : new Date(raw.aiPrediction.createdAt).toISOString()
            : null,
          history: Array.isArray(raw.aiPredictionHistories)
            ? raw.aiPredictionHistories.map((h: any) => ({
                id: h.id,
                eventType: h.eventType,
                modelName: h.modelName,
                modelVersion: h.modelVersion,
                provider: h.provider,
                suggestedCategoryId: h.suggestedCategoryId ?? null,
                suggestedDepartmentId: h.suggestedDepartmentId ?? null,
                suggestedPriority: h.suggestedPriority ?? null,
                confidenceScore: typeof h.confidenceScore === 'number' ? h.confidenceScore : null,
                detectedLanguage: h.detectedLanguage ?? null,
                summary: h.summary ?? null,
                explanationJson: h.explanationJson ?? null,
                actorUserId: h.actorUserId ?? null,
                actorUser: h.actorUser ?? null,
                notes: h.notes ?? null,
                inferenceMs: typeof h.inferenceMs === 'number' ? h.inferenceMs : null,
                createdAt:
                  h.createdAt instanceof Date ? h.createdAt.toISOString() : new Date(h.createdAt).toISOString(),
              }))
            : [],
          rawResponse: raw.aiPrediction.rawResponse as any,
        }
      : null,
  };
}

// -----------------------------------------------------------------------------
// DUPLICATE DETECTION
// -----------------------------------------------------------------------------

export async function checkDuplicateComplaints(input: {
  title: string;
  description: string;
  categoryId?: string;
  latitude?: number | null;
  longitude?: number | null;
}): Promise<{
  matched: boolean;
  semanticBackend?: string;
  modelVersion?: string;
  inferenceMs?: number;
  potentialDuplicates: PotentialDuplicate[];
}> {
  return checkPreSubmitSemanticDuplicates(input);
}

// -----------------------------------------------------------------------------
// CREATE COMPLAINT
// -----------------------------------------------------------------------------

export async function createComplaint(data: {
  title: string;
  description: string;
  categoryId?: string;
  location?: ComplaintLocation;
  citizenId: string;
  citizenName?: string;
  citizenMobile?: string;
  isVoiceInput?: boolean;
  voiceTranscript?: string;
  imageUrl?: string;
  municipalityId?: string;
  clientRequestId?: string;
  capturedAt?: Date | string;
  language?: string;
  mockAiProvider?: string;
  relatedComplaintId?: string;
  linkToClusterId?: string;
}): Promise<Complaint> {
  const ticketId = generateTicketId();
  const [mun, dbCategories, dbDepartments] = await Promise.all([
    data.municipalityId ? Promise.resolve({ id: data.municipalityId }) : getDefaultMunicipality(),
    prisma.category.findMany({ include: { department: true } }),
    prisma.department.findMany({ select: { id: true, name: true } }),
  ]);
  const targetMunicipalityId = data.municipalityId || mun.id;
  const availableCategories: CategoryInfo[] = dbCategories.length > 0
    ? dbCategories.map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        department: c.department?.name,
        departmentId: c.departmentId,
      }))
    : DEFAULT_CATEGORIES.map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        department: c.departmentId,
        departmentId: c.departmentId,
      }));

  const initialCategory = data.categoryId ? dbCategories.find((c) => c.id === data.categoryId) : null;
  const analysisPromise = analyzeComplaintIntelligence({
    title: data.title,
    description: data.description,
    hintLang: data.language,
    imageUrl: data.imageUrl ?? null,
    userSelectedCategoryId: data.categoryId ?? null,
    mockAiProvider: data.mockAiProvider,
    availableCategories,
    availableDepartments: dbDepartments,
  });

  const photoVerificationPromise = data.imageUrl
    ? verifyComplaintPhoto(
        data.imageUrl,
        data.description,
        initialCategory?.name || 'General',
      )
    : Promise.resolve(null);

  const visionAnalysisPromise = data.imageUrl
    ? analyzeImageWithPythonCv(data.imageUrl, {
        complaintHint: `${data.title} ${data.description}`.slice(0, 200),
      }).catch(() => null)
    : Promise.resolve(null);

  const [analysis, photoVerification, visionResult] = await Promise.all([
    analysisPromise,
    photoVerificationPromise,
    visionAnalysisPromise,
  ]);

  // Fallback honesty & low confidence check
  const isFallbackOrLowConfidence =
    data.mockAiProvider === 'fallback' ||
    analysis.provider === 'fallback' ||
    analysis.fallbackTriggered ||
    analysis.needsManualTriage ||
    analysis.confidenceScore < 0.48 ||
    !analysis.categoryId;

  // Resolve Category & Department
  let targetCategoryId: string | null = null;
  let targetCategory: (typeof dbCategories)[0] | null = null;

  if (data.categoryId) {
    targetCategoryId = data.categoryId;
    targetCategory = dbCategories.find((c) => c.id === targetCategoryId) || null;
  } else if (!isFallbackOrLowConfidence && analysis.categoryId) {
    targetCategoryId = analysis.categoryId;
    targetCategory = dbCategories.find((c) => c.id === targetCategoryId) || null;
  }

  const finalCategoryId = targetCategory ? targetCategory.id : null;
  const finalDepartmentId = targetCategory
    ? targetCategory.departmentId
    : (!isFallbackOrLowConfidence ? analysis.departmentId : null);
  const recommendedDeptId =
    analysis.recommendedDepartmentId || targetCategory?.departmentId || finalDepartmentId || null;
  const finalPriority = (!isFallbackOrLowConfidence && analysis.priority)
    ? analysis.priority
    : (data.categoryId ? PriorityLevel.MEDIUM : null);

  // Ensure citizen user exists
  let citizen = await prisma.user.findUnique({ where: { id: data.citizenId } });
  if (!citizen) {
    citizen = await prisma.user.create({
      data: {
        id: data.citizenId,
        name: data.citizenName || 'Citizen User',
        mobileNumber: data.citizenMobile || undefined,
        role: UserRole.CITIZEN,
        authProvider: 'MOBILE_OTP',
        isAuthorized: true,
        municipalityId: targetMunicipalityId,
      },
    });
  }

  const rawPredictionPayload = {
    needsManualTriage: isFallbackOrLowConfidence,
    needsDepartmentConfirmation: analysis.needsDepartmentConfirmation,
    provider: analysis.provider,
    modelName: analysis.modelName,
    modelVersion: analysis.modelVersion,
    languageLabel: analysis.languageLabel,
    isCodeMixed: analysis.isCodeMixed,
    summary: analysis.summary,
    explanation: analysis.explanation,
    recommendation: isFallbackOrLowConfidence
      ? 'Low confidence or AI fallback: flagged for manual triage and review by staff.'
      : (photoVerification
        ? `AI Triage (${analysis.modelName}) & Photo Verification completed. Photo Verified: ${photoVerification.verified}.`
        : `AI routed to ${targetCategory?.name || analysis.categoryName || 'Category'} (${targetCategory?.department?.name || analysis.departmentName || 'Department'}).`),
    statusMessage: isFallbackOrLowConfidence
      ? 'Complaint will be reviewed by staff'
      : 'AI triage classified and assigned to department',
    aiRouting: {
      category: analysis.categoryId,
      department: recommendedDeptId,
      priority: analysis.priority,
      confidence: analysis.confidenceScore,
      reasoning: analysis.explanation.reasoning,
      provider: analysis.provider,
    },
    photoVerification: photoVerification
      ? {
          verified: photoVerification.verified,
          confidence: photoVerification.confidence,
          reasoning: photoVerification.reasoning,
        }
      : null,
  };

  const created = await prisma.complaint.create({
    data: {
      ticketId,
      title: data.title,
      description: data.description,
      language: analysis.language || (data.language || null),
      titleEn: analysis.titleEn ?? null,
      descriptionEn: analysis.descriptionEn ?? null,
      status: ComplaintStatus.SUBMITTED,
      priority: finalPriority,
      citizenId: citizen.id,
      categoryId: finalCategoryId,
      originalCategoryId: finalCategoryId,
      departmentId: finalDepartmentId,
      aiRecommendedDepartmentId: recommendedDeptId,
      municipalityId: targetMunicipalityId,
      isVoiceInput: Boolean(data.isVoiceInput),
      voiceTranscript: data.voiceTranscript || undefined,
      clientRequestId: data.clientRequestId || undefined,
      capturedAt: data.capturedAt ? new Date(data.capturedAt) : undefined,
      images: data.imageUrl
        ? {
            create: {
              imageUrl: data.imageUrl,
            },
          }
        : undefined,
      location: data.location
        ? {
            create: {
              latitude: data.location.latitude,
              longitude: data.location.longitude,
              address: data.location.address || undefined,
              ward: (
                data.location.ward?.trim() ||
                extractWardLabel(
                  data.location.address,
                  'city' in mun || 'name' in mun
                    ? (mun as { name?: string | null; city?: string | null; state?: string | null })
                    : null,
                )
              ).slice(0, 120),
            },
          }
        : undefined,
      statusHistory: {
        create: {
          toStatus: ComplaintStatus.SUBMITTED,
          changedByUserId: citizen.id,
        },
      },
      aiPrediction: {
        create: {
          suggestedCategoryId: targetCategory?.id || analysis.categoryId || undefined,
          suggestedDepartmentId: recommendedDeptId || undefined,
          suggestedPriority: (finalPriority || analysis.priority) || undefined,
          confidenceScore: analysis.confidenceScore,
          suggestedSummary: analysis.summary,
          detectedLanguage: analysis.language,
          modelVersion: analysis.modelVersion,
          explanationJson: analysis.explanation as any,
          inferenceMs: analysis.inferenceMs,
          rawResponse: rawPredictionPayload,
        },
      },
      aiPredictionHistories: {
        create: {
          eventType: AiPredictionEventType.INITIAL_PREDICTION,
          modelName: analysis.modelName,
          modelVersion: analysis.modelVersion,
          provider: analysis.provider,
          suggestedCategoryId: targetCategory?.id || analysis.categoryId || null,
          suggestedDepartmentId: recommendedDeptId,
          suggestedPriority: (finalPriority || analysis.priority) || null,
          confidenceScore: analysis.confidenceScore,
          detectedLanguage: analysis.language,
          summary: analysis.summary,
          explanationJson: analysis.explanation as any,
          actorUserId: citizen.id,
          notes: analysis.explanation.reasoning,
          inferenceMs: analysis.inferenceMs,
        },
      },
      imageVisionAnalyses:
        data.imageUrl && visionResult
          ? {
              create: {
                imageSourceType: 'INTAKE_IMAGE',
                imageUrlHash: visionResult.imageHash,
                imageUrlPreview: buildSafeImagePreview(data.imageUrl, visionResult.imageHash),
                modelName: visionResult.modelName.slice(0, 120),
                modelVersion: visionResult.modelVersion.slice(0, 64),
                provider: visionResult.provider.slice(0, 48),
                status: visionResult.status.slice(0, 40),
                predictedClass: visionResult.predictedClass
                  ? visionResult.predictedClass.slice(0, 64)
                  : null,
                suggestedCategory: visionResult.suggestedCategory
                  ? visionResult.suggestedCategory.slice(0, 120)
                  : null,
                suggestedDepartment: visionResult.suggestedDepartment
                  ? visionResult.suggestedDepartment.slice(0, 120)
                  : null,
                detectionCount: visionResult.detectionCount,
                topConfidence: visionResult.topConfidence,
                imageWidth: visionResult.quality?.width ?? null,
                imageHeight: visionResult.quality?.height ?? null,
                sharpnessScore: visionResult.quality?.sharpnessScore ?? null,
                brightnessScore: visionResult.quality?.brightnessScore ?? null,
                isBlurry: visionResult.quality?.isBlurry ?? false,
                isPoorLighting: visionResult.quality?.isPoorLighting ?? false,
                detectionsJson: visionResult.detections as unknown as Prisma.InputJsonValue,
                qualityNotesJson: visionResult.qualityNotes as unknown as Prisma.InputJsonValue,
                inferenceMs: visionResult.inferenceMs,
                analyzedByUserId: citizen.id,
              },
            }
          : undefined,
    },
    include: CREATE_INCLUDE,
  });

  if (data.relatedComplaintId || data.linkToClusterId) {
    await linkNewComplaintToRelatedIssue({
      newComplaintId: created.id,
      relatedComplaintId: data.relatedComplaintId,
      clusterId: data.linkToClusterId,
      citizenId: citizen.id,
    });
    const refreshed = await getComplaintById(created.id, citizen.id);
    if (refreshed) return refreshed;
  }

  return formatComplaint(created);
}

export async function getComplaintById(id: string, viewerId?: string): Promise<Complaint | null> {
  const raw = await prisma.complaint.findFirst({
    where: {
      OR: [{ id }, { ticketId: id }],
    },
    include: {
      ...DEFAULT_INCLUDE,
      ...(viewerId
        ? {
            votes: {
              where: { citizenId: viewerId },
              select: { id: true },
            },
          }
        : {}),
    },
  });

  return raw ? formatComplaint(raw) : null;
}

// -----------------------------------------------------------------------------
// LIST COMPLAINTS
// -----------------------------------------------------------------------------

export async function listComplaints(filters?: {
  citizenId?: string;
  departmentId?: string;
  municipalityId?: string;
  assignedFieldWorkerId?: string;
  departmentOfficerId?: string;
  status?: string;
  priority?: string;
  categoryId?: string;
  search?: string;
  clientRequestId?: string;
  fromDate?: string;
  toDate?: string;
  needsTriage?: boolean;
  pendingAiConfirmation?: boolean;
  viewerId?: string;
  page?: number;
  limit?: number;
}): Promise<{ data: Complaint[]; meta: { total: number; page: number; limit: number; totalPages: number } }> {
  const where: any = {};

  if (filters?.clientRequestId) {
    where.clientRequestId = filters.clientRequestId;
  }

  if (filters?.citizenId) {
    where.citizenId = filters.citizenId;
  }

  if (filters?.departmentId && filters.departmentId !== 'ALL') {
    where.departmentId = filters.departmentId;
  }

  if (filters?.municipalityId && filters.municipalityId !== 'ALL') {
    where.municipalityId = filters.municipalityId;
  }

  if (filters?.assignedFieldWorkerId) {
    where.assignedFieldWorkerId = filters.assignedFieldWorkerId;
  }

  if (filters?.departmentOfficerId) {
    where.OR = [
      { assignment: { departmentOfficerId: filters.departmentOfficerId } },
      ...(filters?.departmentId && filters.departmentId !== 'ALL' ? [{ departmentId: filters.departmentId }] : []),
    ];
  }

  if (filters?.priority && filters.priority !== 'ALL') {
    where.priority = filters.priority as PriorityLevel;
  }

  if (filters?.status && filters.status !== 'ALL') {
    where.status = filters.status as ComplaintStatus;
  }

  if (filters?.needsTriage) {
    where.OR = [
      { status: ComplaintStatus.SUBMITTED },
      { status: ComplaintStatus.PENDING_DEPT_REVIEW, departmentId: null },
      { departmentId: null },
      { categoryId: null },
      { aiPrediction: { isRejected: true } },
    ];
  }

  if (filters?.pendingAiConfirmation) {
    where.AND = [
      ...(where.AND || []),
      {
        OR: [
          { status: ComplaintStatus.PENDING_DEPT_REVIEW },
          {
            status: ComplaintStatus.SUBMITTED,
            aiRecommendedDepartmentId: { not: null },
            aiPrediction: { isRejected: false },
          },
        ],
      },
    ];
    if (filters?.departmentId && filters.departmentId !== 'ALL') {
      where.AND.push({
        OR: [
          { departmentId: filters.departmentId },
          { aiRecommendedDepartmentId: filters.departmentId },
        ],
      });
      delete where.departmentId;
    }
  }

  if (filters?.categoryId && filters.categoryId !== 'ALL') {
    where.categoryId = filters.categoryId;
  }

  if (filters?.search) {
    const q = filters.search.trim();
    const searchConditions = [
      { title: { contains: q, mode: 'insensitive' } },
      { description: { contains: q, mode: 'insensitive' } },
      { ticketId: { contains: q, mode: 'insensitive' } },
    ];
    if (where.OR) {
      where.AND = [{ OR: where.OR }, { OR: searchConditions }];
      delete where.OR;
    } else {
      where.OR = searchConditions;
    }
  }

  if (filters?.fromDate || filters?.toDate) {
    where.createdAt = {};
    if (filters.fromDate) {
      where.createdAt.gte = new Date(filters.fromDate);
    }
    if (filters.toDate) {
      where.createdAt.lte = new Date(new Date(filters.toDate).setHours(23, 59, 59, 999));
    }
  }

  const page = filters?.page || 1;
  const limit = filters?.limit || 10;
  const skip = (page - 1) * limit;

  const [total, rawList] = await Promise.all([
    prisma.complaint.count({ where }),
    prisma.complaint.findMany({
      where,
      include: {
        ...DEFAULT_INCLUDE,
        ...(filters?.viewerId
          ? {
              votes: {
                where: { citizenId: filters.viewerId },
                select: { id: true },
              },
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
  ]);

  const totalPages = Math.ceil(total / limit) || 1;

  return {
    data: rawList.map(formatComplaint),
    meta: {
      total,
      page,
      limit,
      totalPages,
    },
  };
}

export async function verifyAiTriage(params: {
  complaintId: string;
  departmentId: string;
  categoryId?: string;
  priority?: PriorityLevel;
  verifiedByUserId: string;
  verifiedByUserName?: string;
  notes?: string;
  overrideReason?: string;
}): Promise<{ ok: boolean; status: number; message: string; complaint?: Complaint }> {
  const complaint = await getComplaintById(params.complaintId);
  if (!complaint) {
    return { ok: false, status: 404, message: 'Complaint not found.' };
  }

  const targetDept = await prisma.department.findUnique({ where: { id: params.departmentId } });
  if (!targetDept) {
    return { ok: false, status: 400, message: 'Specified department does not exist.' };
  }

  let finalCategoryId = params.categoryId || complaint.categoryId;
  if (!finalCategoryId) {
    const firstCat = await prisma.category.findFirst({ where: { departmentId: params.departmentId } });
    finalCategoryId = firstCat?.id || undefined;
  }

  const finalPriority = params.priority || complaint.priority || PriorityLevel.MEDIUM;

  const pred = complaint.aiPrediction;
  const deptOverridden = Boolean(pred?.suggestedDepartmentId && pred.suggestedDepartmentId !== params.departmentId);
  const catOverridden = Boolean(pred?.suggestedCategoryId && finalCategoryId && pred.suggestedCategoryId !== finalCategoryId);
  const prioOverridden = Boolean(pred?.suggestedPriority && pred.suggestedPriority !== finalPriority);
  const isHumanOverride = deptOverridden || catOverridden || prioOverridden;

  const updated = await prisma.complaint.update({
    where: { id: complaint.id },
    data: {
      departmentId: params.departmentId,
      categoryId: finalCategoryId,
      priority: finalPriority,
      status: ComplaintStatus.ASSIGNED,
      statusHistory: {
        create: {
          fromStatus: complaint.status as ComplaintStatus,
          toStatus: ComplaintStatus.ASSIGNED,
          changedByUserId: params.verifiedByUserId,
          notes:
            params.notes ||
            (isHumanOverride
              ? `Human reviewer overrode AI recommendation and routed to ${targetDept.name}.`
              : `Department Head verified AI recommendations and routed to ${targetDept.name}.`),
        },
      },
    },
    include: DEFAULT_INCLUDE,
  });

  if (pred?.id) {
    const overrideNote =
      params.overrideReason?.trim() ||
      params.notes?.trim() ||
      (isHumanOverride
        ? `Overrode AI (${pred.suggestedDepartment?.name || pred.suggestedDepartmentId || 'Unmapped'}) to ${targetDept.name}`
        : 'Confirmed AI triage suggestion');

    await prisma.aiPrediction
      .update({
        where: { id: pred.id },
        data: {
          isRejected: false,
          ...(isHumanOverride
            ? {
                overriddenByUserId: params.verifiedByUserId,
                overriddenAt: new Date(),
                overrideReason: overrideNote,
              }
            : {}),
        },
      })
      .catch(() => {});

    await appendAiPredictionHistory({
      complaintId: complaint.id,
      eventType: isHumanOverride ? AiPredictionEventType.HUMAN_OVERRIDDEN : AiPredictionEventType.HUMAN_CONFIRMED,
      modelName: 'Human Review',
      modelVersion: pred.modelVersion || 'human-review-v1',
      provider: 'human',
      suggestedCategoryId: finalCategoryId || null,
      suggestedDepartmentId: params.departmentId,
      suggestedPriority: finalPriority,
      confidenceScore: pred.confidenceScore ?? null,
      detectedLanguage: pred.detectedLanguage ?? complaint.language ?? null,
      actorUserId: params.verifiedByUserId,
      notes: overrideNote,
    });
  }

    await addAuditLog({
      actorId: params.verifiedByUserId,
      actorName: params.verifiedByUserName || 'Staff Reviewer',
      action: isHumanOverride ? 'AI_TRIAGE_OVERRIDDEN' : 'AI_TRIAGE_CONFIRMED',
      entityType: 'Complaint',
      targetId: complaint.id,
      targetName: complaint.ticketId,
      metadata: {
        isHumanOverride,
        departmentId: params.departmentId,
        categoryId: finalCategoryId,
        priority: finalPriority,
        overrideReason: params.overrideReason ?? null,
      },
    }).catch(() => {});

    const refreshed = pred?.id ? await getComplaintById(complaint.id) : null;
    return {
      ok: true,
      status: 200,
      message: 'AI triage verified and complaint allocated.',
      complaint: refreshed || formatComplaint(updated),
    };
}

export async function reassignComplaintDepartment(params: {
  complaintId: string;
  departmentId: string;
  categoryId?: string;
  reassignedByUserId: string;
  notes?: string;
}): Promise<{ ok: boolean; status: number; message: string; complaint?: Complaint }> {
  const complaint = await getComplaintById(params.complaintId);
  if (!complaint) {
    return { ok: false, status: 404, message: 'Complaint not found.' };
  }

  const targetDept = await prisma.department.findUnique({ where: { id: params.departmentId } });
  if (!targetDept) {
    return { ok: false, status: 400, message: 'Target department does not exist.' };
  }

  const nextStatus = complaint.status === ComplaintStatus.SUBMITTED ? ComplaintStatus.PENDING_DEPT_REVIEW : complaint.status as ComplaintStatus;
  const pred = complaint.aiPrediction;
  const isHumanOverride = Boolean(pred?.suggestedDepartmentId && pred.suggestedDepartmentId !== params.departmentId);

  const updated = await prisma.complaint.update({
    where: { id: complaint.id },
    data: {
      departmentId: params.departmentId,
      ...(params.categoryId ? { categoryId: params.categoryId } : {}),
      status: nextStatus,
      statusHistory: {
        create: {
          fromStatus: complaint.status as ComplaintStatus,
          toStatus: nextStatus,
          changedByUserId: params.reassignedByUserId,
          notes: params.notes || `Assigned to department: ${targetDept.name}.`,
        },
      },
    },
    include: DEFAULT_INCLUDE,
  });

  if (pred?.id) {
    const note = params.notes || `Assigned to department: ${targetDept.name}.`;
    await prisma.aiPrediction
      .update({
        where: { id: pred.id },
        data: {
          isRejected: false,
          ...(isHumanOverride
            ? {
                overriddenByUserId: params.reassignedByUserId,
                overriddenAt: new Date(),
                overrideReason: note,
              }
            : {}),
        },
      })
      .catch(() => {});

    await appendAiPredictionHistory({
      complaintId: complaint.id,
      eventType: isHumanOverride ? AiPredictionEventType.HUMAN_OVERRIDDEN : AiPredictionEventType.HUMAN_CONFIRMED,
      modelName: 'Human Review',
      modelVersion: pred.modelVersion || 'human-review-v1',
      provider: 'human',
      suggestedCategoryId: params.categoryId || pred.suggestedCategoryId || null,
      suggestedDepartmentId: params.departmentId,
      suggestedPriority: (updated.priority as PriorityLevel) || null,
      confidenceScore: pred.confidenceScore ?? null,
      detectedLanguage: pred.detectedLanguage ?? complaint.language ?? null,
      actorUserId: params.reassignedByUserId,
      notes: note,
    });
  }

  const refreshed = pred?.id ? await getComplaintById(complaint.id) : null;
  return {
    ok: true,
    status: 200,
    message: 'Department reassigned successfully.',
    complaint: refreshed || formatComplaint(updated),
  };
}

export async function addEvidenceToComplaint(
  complaintId: string,
  evidenceData: {
    imageUrl: string;
    stage?: 'BEFORE' | 'DURING' | 'AFTER';
    uploadedByUserId?: string | null;
    uploadedByName?: string | null;
    notes?: string;
  },
): Promise<ComplaintEvidence | null> {
  const complaint = await getComplaintById(complaintId);
  if (!complaint) return null;

  // Trigger Gemini Photo Verification
  const verificationResult = await verifyComplaintPhoto(
    evidenceData.imageUrl,
    complaint.description,
    complaint.category?.name || 'General',
  );

  const aiNote = verificationResult.reasoning
    ? `[AI Photo Verification: ${verificationResult.verified ? 'VERIFIED' : 'UNVERIFIED'} (Confidence: ${Math.round(verificationResult.confidence * 100)}%)] ${verificationResult.reasoning}`
    : '';
  const combinedNotes = [evidenceData.notes?.trim(), aiNote].filter(Boolean).join('\n');

  const newEv = await prisma.evidence.create({
    data: {
      complaintId: complaint.id,
      stage: (evidenceData.stage as EvidenceStage) || EvidenceStage.BEFORE,
      imageUrl: evidenceData.imageUrl,
      uploadedByUserId: evidenceData.uploadedByUserId ?? complaint.citizenId,
      uploadedByName: evidenceData.uploadedByName ?? null,
      notes: combinedNotes || undefined,
    },
  });

  // Update existing AiPrediction rawResponse photoVerification metadata without overwriting classification confidence
  try {
    const existingPrediction = await prisma.aiPrediction.findUnique({ where: { complaintId: complaint.id } });
    if (existingPrediction) {
      const raw = (existingPrediction.rawResponse as Record<string, any>) || {};
      await prisma.aiPrediction.update({
        where: { complaintId: complaint.id },
        data: {
          rawResponse: {
            ...raw,
            photoVerification: {
              verified: verificationResult.verified,
              confidence: verificationResult.confidence,
              reasoning: verificationResult.reasoning,
              imageUrl: evidenceData.imageUrl,
            },
          },
        },
      });
    }
  } catch (err) {
    console.warn('[Complaints Store] Failed to update AiPrediction photoVerification metadata:', err);
  }

  return {
    id: newEv.id,
    imageUrl: newEv.imageUrl,
    stage: newEv.stage,
    uploadedAt: newEv.uploadedAt.toISOString(),
  };
}

// -----------------------------------------------------------------------------
// POST-RESOLUTION ACTIONS
// -----------------------------------------------------------------------------

export async function markComplaintSatisfactory(
  id: string,
  citizenId: string,
): Promise<{ ok: boolean; status: number; message: string; complaint?: Complaint }> {
  const complaint = await getComplaintById(id);
  if (!complaint) {
    return { ok: false, status: 404, message: 'Complaint ticket not found.' };
  }

  if (complaint.citizenId !== citizenId) {
    return { ok: false, status: 403, message: 'Forbidden: You do not own this complaint.' };
  }

  if (complaint.status !== 'RESOLVED') {
    return { ok: false, status: 400, message: 'Only RESOLVED complaints can be marked satisfactory.' };
  }

  const updated = await prisma.complaint.update({
    where: { id: complaint.id },
    data: {
      status: ComplaintStatus.CLOSED,
      closedAt: new Date(),
      statusHistory: {
        create: {
          fromStatus: ComplaintStatus.RESOLVED,
          toStatus: ComplaintStatus.CLOSED,
          changedByUserId: citizenId,
          notes: 'Citizen confirmed resolution is satisfactory.',
        },
      },
    },
    include: DEFAULT_INCLUDE,
  });

  return { ok: true, status: 200, message: 'Complaint closed successfully.', complaint: formatComplaint(updated) };
}

export async function reopenComplaint(
  id: string,
  citizenId: string,
  reason: string,
): Promise<{ ok: boolean; status: number; message: string; complaint?: Complaint }> {
  const result = await reopenCitizenComplaint(id, citizenId, reason);
  if (!result.ok) {
    return { ok: false, status: result.status, message: result.message };
  }
  const fullComplaint = await getComplaintById(id, citizenId);
  return {
    ok: true,
    status: result.status,
    message: result.message,
    complaint: fullComplaint ?? undefined,
  };
}

export async function addFeedbackToComplaint(
  id: string,
  citizenId: string,
  rating: number,
  comment?: string,
): Promise<{ ok: boolean; status: number; message: string; feedback?: ComplaintFeedback }> {
  const result = await submitComplaintFeedback(id, citizenId, rating, comment);
  return {
    ok: result.ok,
    status: result.status,
    message: result.message,
    feedback: result.feedback,
  };
}

// -----------------------------------------------------------------------------
// FIELD WORKER STORE FUNCTIONS
// -----------------------------------------------------------------------------

export async function listFieldWorkerComplaints(params: {
  fieldWorkerId: string;
  status?: string;
  page?: number;
  limit?: number;
}): Promise<{
  data: Complaint[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}> {
  const { fieldWorkerId, status, page = 1, limit = 10 } = params;

  const where: any = {
    assignedFieldWorkerId: fieldWorkerId,
  };

  if (status && status !== 'ALL') {
    if (status === 'ACTIVE') {
      where.status = { in: [ComplaintStatus.ASSIGNED, ComplaintStatus.IN_PROGRESS] };
    } else {
      where.status = status as ComplaintStatus;
    }
  }

  const skip = (page - 1) * limit;

  const [total, rawList] = await Promise.all([
    prisma.complaint.count({ where }),
    prisma.complaint.findMany({
      where,
      include: DEFAULT_INCLUDE,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
  ]);

  const totalPages = Math.ceil(total / limit) || 1;

  return {
    data: rawList.map(formatComplaint),
    meta: { total, page, limit, totalPages },
  };
}

export async function startFieldWorkerTask(
  complaintId: string,
  fieldWorkerId: string,
): Promise<{ ok: boolean; status: number; message: string; complaint?: Complaint }> {
  const complaint = await getComplaintById(complaintId);
  if (!complaint) {
    return { ok: false, status: 404, message: 'Complaint ticket not found.' };
  }

  if (complaint.assignedFieldWorkerId !== fieldWorkerId) {
    return { ok: false, status: 403, message: 'Forbidden: Ticket not assigned to this field worker.' };
  }

  if (complaint.status !== 'ASSIGNED') {
    return {
      ok: false,
      status: 400,
      message: `Cannot start work: ticket status is currently ${complaint.status}. Expected ASSIGNED.`,
    };
  }

  const updated = await prisma.complaint.update({
    where: { id: complaint.id },
    data: {
      status: ComplaintStatus.IN_PROGRESS,
      statusHistory: {
        create: {
          fromStatus: ComplaintStatus.ASSIGNED,
          toStatus: ComplaintStatus.IN_PROGRESS,
          changedByUserId: fieldWorkerId,
          notes: 'Field worker initiated repair work on site.',
        },
      },
    },
    include: DEFAULT_INCLUDE,
  });

  return { ok: true, status: 200, message: 'Work started successfully.', complaint: formatComplaint(updated) };
}

export async function addFieldWorkerEvidenceToComplaint(
  complaintId: string,
  fieldWorkerId: string,
  stage: 'BEFORE' | 'DURING' | 'AFTER',
  imageUrl: string,
  notes?: string,
): Promise<{ ok: boolean; status: number; message: string; evidence?: ComplaintEvidence }> {
  const complaint = await getComplaintById(complaintId);
  if (!complaint) {
    return { ok: false, status: 404, message: 'Complaint ticket not found.' };
  }

  if (complaint.assignedFieldWorkerId !== fieldWorkerId) {
    return { ok: false, status: 403, message: 'Forbidden: Ticket not assigned to this field worker.' };
  }

  if (!imageUrl || !imageUrl.trim()) {
    return { ok: false, status: 400, message: 'Image URL is required.' };
  }

  if (stage === 'AFTER') {
    const hasBeforePhoto = complaint.evidence.some((e) => e.stage === 'BEFORE');
    if (!hasBeforePhoto) {
      return {
        ok: false,
        status: 400,
        message: 'Sequence Violation: At least one BEFORE repair photo must be uploaded prior to uploading AFTER photos.',
      };
    }
  }

  const newEv = await prisma.evidence.create({
    data: {
      complaintId: complaint.id,
      stage: stage as EvidenceStage,
      imageUrl: imageUrl.trim(),
      uploadedByUserId: fieldWorkerId,
      notes: notes || undefined,
    },
  });

  return {
    ok: true,
    status: 201,
    message: `${stage} photo evidence uploaded successfully.`,
    evidence: {
      id: newEv.id,
      imageUrl: newEv.imageUrl,
      stage: newEv.stage,
      uploadedAt: newEv.uploadedAt.toISOString(),
    },
  };
}

export async function submitFieldWorkerForReview(
  complaintId: string,
  fieldWorkerId: string,
  remarks: string,
): Promise<{ ok: boolean; status: number; message: string; complaint?: Complaint }> {
  const complaint = await getComplaintById(complaintId);
  if (!complaint) {
    return { ok: false, status: 404, message: 'Complaint ticket not found.' };
  }

  if (complaint.assignedFieldWorkerId !== fieldWorkerId) {
    return { ok: false, status: 403, message: 'Forbidden: Ticket not assigned to this field worker.' };
  }

  if (!remarks || remarks.trim().length < 5) {
    return { ok: false, status: 400, message: 'Completion remarks (min 5 characters) are required.' };
  }

  const hasBefore = complaint.evidence.some((e) => e.stage === 'BEFORE');
  const hasAfter = complaint.evidence.some((e) => e.stage === 'AFTER');

  if (!hasBefore || !hasAfter) {
    return {
      ok: false,
      status: 400,
      message: 'Evidence Violation: Both BEFORE and AFTER repair photos are required before submitting work for officer review.',
    };
  }

  const updated = await prisma.complaint.update({
    where: { id: complaint.id },
    data: {
      readyForReview: true,
      fieldWorkerRemarks: remarks.trim(),
      statusHistory: {
        create: {
          fromStatus: complaint.status as ComplaintStatus,
          toStatus: complaint.status as ComplaintStatus,
          changedByUserId: fieldWorkerId,
          notes: `Field worker submitted work for review: "${remarks.trim()}"`,
        },
      },
    },
    include: DEFAULT_INCLUDE,
  });

  return { ok: true, status: 200, message: 'Work submitted for officer review successfully.', complaint: formatComplaint(updated) };
}

export async function assignFieldWorkerToComplaint(
  complaintId: string,
  fieldWorkerId: string,
  fieldWorkerName: string,
  officerUserId: string,
  actorRole?: string,
): Promise<{ ok: boolean; status: number; message: string; complaint?: Complaint }> {
  const complaint = await getComplaintById(complaintId);
  if (!complaint) {
    return { ok: false, status: 404, message: 'Complaint ticket not found.' };
  }

  const targetWorker = await prisma.user.findUnique({ where: { id: fieldWorkerId } });
  if (!targetWorker) {
    return { ok: false, status: 404, message: 'Target field worker does not exist.' };
  }

  // Restrict DEPARTMENT_OFFICER assignment to field workers assigned to them
  if (actorRole === 'DEPARTMENT_OFFICER') {
    if (targetWorker.assignedOfficerId !== officerUserId) {
      return {
        ok: false,
        status: 403,
        message: 'Forbidden: You can only assign complaints to Field Workers assigned to you.',
      };
    }
  }

  const prevStatus = complaint.status;

  const updated = await prisma.complaint.update({
    where: { id: complaint.id },
    data: {
      assignedFieldWorkerId: fieldWorkerId,
      status: ComplaintStatus.ASSIGNED,
      statusHistory: {
        create: {
          fromStatus: prevStatus as ComplaintStatus,
          toStatus: ComplaintStatus.ASSIGNED,
          changedByUserId: officerUserId,
          notes: `Assigned field worker ${fieldWorkerName} to carry out repair work on site.`,
        },
      },
    },
    include: DEFAULT_INCLUDE,
  });

  return { ok: true, status: 200, message: 'Field worker assigned successfully.', complaint: formatComplaint(updated) };
}

export async function assignOfficerToComplaint(
  complaintId: string,
  officerUserId: string,
  assignedByUserId: string,
  notes?: string,
): Promise<{ ok: boolean; status: number; message: string; complaint?: Complaint }> {
  const complaint = await getComplaintById(complaintId);
  if (!complaint) {
    return { ok: false, status: 404, message: 'Complaint ticket not found.' };
  }

  const officer = await prisma.user.findUnique({ where: { id: officerUserId } });
  if (!officer || officer.role !== 'DEPARTMENT_OFFICER') {
    return { ok: false, status: 400, message: 'Invalid department officer.' };
  }

  const prevStatus = complaint.status;
  const nextStatus =
    prevStatus === ComplaintStatus.SUBMITTED || prevStatus === ComplaintStatus.PENDING_DEPT_REVIEW
      ? ComplaintStatus.ASSIGNED
      : (prevStatus as ComplaintStatus);

  await prisma.assignment.upsert({
    where: { complaintId },
    create: {
      complaintId,
      departmentOfficerId: officerUserId,
      assignedByUserId,
      notes: notes || undefined,
    },
    update: {
      departmentOfficerId: officerUserId,
      assignedByUserId,
      notes: notes || undefined,
    },
  });

  const updated = await prisma.complaint.update({
    where: { id: complaint.id },
    data: {
      status: nextStatus,
      departmentId: complaint.departmentId || officer.departmentId || undefined,
      statusHistory: {
        create: {
          fromStatus: prevStatus as ComplaintStatus,
          toStatus: nextStatus,
          changedByUserId: assignedByUserId,
          notes: notes || `Assigned department officer ${officer.name}.`,
        },
      },
    },
    include: DEFAULT_INCLUDE,
  });

  return { ok: true, status: 200, message: 'Department officer assigned successfully.', complaint: formatComplaint(updated) };
}

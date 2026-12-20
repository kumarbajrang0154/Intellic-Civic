import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { addAuditLog } from '@/lib/audit-store';
import prisma from '@/lib/prisma';
import { getMlServiceUrl } from '@/services/ai-intelligence-service';

export const CV_MODEL_VERSION = 'cv-yolov8n-opencv-v1.0';
export const CV_SUPPORTED_CLASSES = [
  'pothole',
  'garbage_accumulation',
  'infrastructure_damage',
] as const;

export const CV_SCOPE_DISCLAIMER =
  'Computer vision covers only 3 trained classes (pothole, garbage_accumulation, infrastructure_damage). Unrelated complaints require human inspection.';

export const visionPrecheckSchema = z.object({
  imageSource: z.string().trim().min(5).max(12_000_000),
  confThreshold: z.number().min(0.05).max(0.95).optional(),
  complaintHint: z.string().trim().max(300).optional(),
});

export const complaintVisionAnalyzeSchema = z.object({
  evidenceId: z.string().trim().min(1).max(128).optional(),
  imageSourceType: z
    .enum(['INTAKE_IMAGE', 'EVIDENCE_BEFORE', 'EVIDENCE_DURING', 'EVIDENCE_AFTER'])
    .optional(),
  confThreshold: z.number().min(0.05).max(0.95).optional(),
});

const pythonDetectionSchema = z.object({
  className: z.string(),
  label: z.string(),
  confidence: z.number(),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  areaPct: z.number(),
  suggestedCategory: z.string(),
  suggestedDepartment: z.string(),
});

const pythonQualitySchema = z.object({
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
  sharpnessScore: z.number(),
  brightnessScore: z.number(),
  contrastScore: z.number(),
  edgeDensity: z.number().optional(),
  isBlurry: z.boolean(),
  isPoorLighting: z.boolean(),
  isLowResolution: z.boolean().optional(),
  qualityNotes: z.array(z.string()).default([]),
});

const pythonVisionAnalyzeSchema = z.object({
  ok: z.boolean(),
  error: z.string().optional(),
  imageHash: z.string().optional(),
  modelName: z.string(),
  modelVersion: z.string(),
  provider: z.string(),
  status: z.string().optional(),
  supportedClasses: z.array(z.string()).optional(),
  scopeNote: z.string().optional(),
  predictedClass: z.string().nullable().optional(),
  predictedLabel: z.string().nullable().optional(),
  suggestedCategory: z.string().nullable().optional(),
  suggestedDepartment: z.string().nullable().optional(),
  detectionCount: z.number().int().nonnegative().optional().default(0),
  topConfidence: z.number().nullable().optional(),
  detections: z.array(pythonDetectionSchema).optional().default([]),
  quality: pythonQualitySchema.optional(),
  qualityNotes: z.array(z.string()).optional().default([]),
  inferenceMs: z.number().int().nonnegative().optional().default(0),
});

const pythonBeforeAfterSchema = z.object({
  ok: z.boolean(),
  error: z.string().optional(),
  modelVersion: z.string().optional(),
  provider: z.string().optional(),
  workVerified: z.boolean().optional(),
  issueResolved: z.boolean().optional(),
  sameLocationLikelihood: z.number().optional(),
  confidence: z.number().optional(),
  summary: z.string().optional(),
  metrics: z
    .object({
      ssim: z.number(),
      histogramCorrelation: z.number(),
      pixelChangeRatio: z.number(),
      sameImageDetected: z.boolean(),
      beforeDetectionCount: z.number().int(),
      afterDetectionCount: z.number().int(),
      beforeQuality: pythonQualitySchema.optional(),
      afterQuality: pythonQualitySchema.optional(),
      beforeDetections: z.array(pythonDetectionSchema).optional(),
      afterDetections: z.array(pythonDetectionSchema).optional(),
    })
    .optional(),
  inferenceMs: z.number().int().optional(),
});

export type VisionDetectionItem = z.infer<typeof pythonDetectionSchema>;
export type VisionQualityMetrics = z.infer<typeof pythonQualitySchema>;

export interface VisionAnalyzeResult {
  ok: boolean;
  imageHash: string;
  modelName: string;
  modelVersion: string;
  provider: 'python-yolo-opencv' | 'ts-fallback-unverified';
  status: 'DETECTED' | 'NO_TRAINED_DETECTION' | 'POOR_IMAGE_QUALITY' | 'MODEL_UNAVAILABLE' | 'UNVERIFIED_OFFLINE' | 'IMAGE_UNREADABLE';
  supportedClasses: readonly string[];
  scopeNote: string;
  predictedClass: string | null;
  predictedLabel: string | null;
  suggestedCategory: string | null;
  suggestedDepartment: string | null;
  detectionCount: number;
  topConfidence: number | null;
  detections: VisionDetectionItem[];
  quality: VisionQualityMetrics | null;
  qualityNotes: string[];
  inferenceMs: number;
}

export function hashImageSource(imageSource: string): string {
  return crypto.createHash('sha256').update(imageSource.trim()).digest('hex');
}

export function buildSafeImagePreview(imageSource: string, imageHash: string): string {
  const trimmed = imageSource.trim();
  if (trimmed.startsWith('data:image/')) {
    const header = trimmed.split(',', 1)[0] || 'data:image/*;base64';
    return `${header};sha256:${imageHash.slice(0, 16)}`;
  }
  return trimmed.slice(0, 512);
}

export function isSupportedVisionImageSource(imageSource: string): boolean {
  const trimmed = (imageSource || '').trim();
  return (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  );
}

/**
 * Invokes CPU Python YOLOv8n + OpenCV analysis endpoint.
 * Never fabricates synthetic bounding boxes when Python CV is offline.
 */
export async function analyzeImageWithPythonCv(
  imageSource: string,
  options: { confThreshold?: number; complaintHint?: string } = {},
): Promise<VisionAnalyzeResult> {
  const trimmed = (imageSource || '').trim();
  const fallbackHash = hashImageSource(trimmed || 'empty');
  if (!isSupportedVisionImageSource(trimmed)) {
    return {
      ok: false,
      imageHash: fallbackHash,
      modelName: 'Unverified Source',
      modelVersion: CV_MODEL_VERSION,
      provider: 'ts-fallback-unverified',
      status: 'IMAGE_UNREADABLE',
      supportedClasses: CV_SUPPORTED_CLASSES,
      scopeNote: CV_SCOPE_DISCLAIMER,
      predictedClass: null,
      predictedLabel: null,
      suggestedCategory: null,
      suggestedDepartment: null,
      detectionCount: 0,
      topConfidence: null,
      detections: [],
      quality: null,
      qualityNotes: ['Unsupported image format; provide a JPG/PNG/WebP data URI or HTTP(S) image URL.'],
      inferenceMs: 0,
    };
  }

  const baseUrl = getMlServiceUrl();
  if (!baseUrl) {
    return {
      ok: false,
      imageHash: fallbackHash,
      modelName: 'ML Service Unconfigured',
      modelVersion: CV_MODEL_VERSION,
      provider: 'ts-fallback-unverified',
      status: 'UNVERIFIED_OFFLINE',
      supportedClasses: CV_SUPPORTED_CLASSES,
      scopeNote: CV_SCOPE_DISCLAIMER,
      predictedClass: null,
      predictedLabel: null,
      suggestedCategory: null,
      suggestedDepartment: null,
      detectionCount: 0,
      topConfidence: null,
      detections: [],
      quality: null,
      qualityNotes: ['Python CV inference service URL is not configured; manual visual review required.'],
      inferenceMs: 0,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const secret = process.env.ML_SERVICE_SECRET?.trim();
    if (secret) {
      headers.Authorization = `Bearer ${secret}`;
    }

    const res = await fetch(`${baseUrl}/api/v1/vision/analyze`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        imageSource: trimmed,
        confThreshold: options.confThreshold ?? 0.28,
        complaintHint: options.complaintHint,
      }),
    });

    if (!res.ok) {
      return {
        ok: false,
        imageHash: fallbackHash,
        modelName: 'YOLOv8n + OpenCV (Offline)',
        modelVersion: CV_MODEL_VERSION,
        provider: 'ts-fallback-unverified',
        status: 'UNVERIFIED_OFFLINE',
        supportedClasses: CV_SUPPORTED_CLASSES,
        scopeNote: CV_SCOPE_DISCLAIMER,
        predictedClass: null,
        predictedLabel: null,
        suggestedCategory: null,
        suggestedDepartment: null,
        detectionCount: 0,
        topConfidence: null,
        detections: [],
        quality: null,
        qualityNotes: [`Python CV service returned HTTP ${res.status}; manual photo verification advised.`],
        inferenceMs: 0,
      };
    }

    const json = await res.json();
    const parsed = pythonVisionAnalyzeSchema.safeParse(json);
    if (!parsed.success) {
      return {
        ok: false,
        imageHash: fallbackHash,
        modelName: 'YOLOv8n + OpenCV',
        modelVersion: CV_MODEL_VERSION,
        provider: 'ts-fallback-unverified',
        status: 'UNVERIFIED_OFFLINE',
        supportedClasses: CV_SUPPORTED_CLASSES,
        scopeNote: CV_SCOPE_DISCLAIMER,
        predictedClass: null,
        predictedLabel: null,
        suggestedCategory: null,
        suggestedDepartment: null,
        detectionCount: 0,
        topConfidence: null,
        detections: [],
        quality: null,
        qualityNotes: ['Unexpected CV engine response payload; manual inspection advised.'],
        inferenceMs: 0,
      };
    }

    const d = parsed.data;
    if (!d.ok) {
      return {
        ok: false,
        imageHash: d.imageHash || fallbackHash,
        modelName: d.modelName,
        modelVersion: d.modelVersion,
        provider: 'python-yolo-opencv',
        status: 'IMAGE_UNREADABLE',
        supportedClasses: CV_SUPPORTED_CLASSES,
        scopeNote: CV_SCOPE_DISCLAIMER,
        predictedClass: null,
        predictedLabel: null,
        suggestedCategory: null,
        suggestedDepartment: null,
        detectionCount: 0,
        topConfidence: null,
        detections: [],
        quality: null,
        qualityNotes: [d.error || 'Image could not be decoded for CV inspection.'],
        inferenceMs: d.inferenceMs,
      };
    }

    const normalizedStatus = (d.status || 'NO_TRAINED_DETECTION') as VisionAnalyzeResult['status'];
    return {
      ok: true,
      imageHash: d.imageHash || fallbackHash,
      modelName: d.modelName,
      modelVersion: d.modelVersion,
      provider: 'python-yolo-opencv',
      status: normalizedStatus,
      supportedClasses: CV_SUPPORTED_CLASSES,
      scopeNote: d.scopeNote || CV_SCOPE_DISCLAIMER,
      predictedClass: d.predictedClass ?? null,
      predictedLabel: d.predictedLabel ?? null,
      suggestedCategory: d.suggestedCategory ?? null,
      suggestedDepartment: d.suggestedDepartment ?? null,
      detectionCount: d.detectionCount,
      topConfidence: d.topConfidence ?? null,
      detections: d.detections,
      quality: d.quality ?? null,
      qualityNotes: d.qualityNotes,
      inferenceMs: d.inferenceMs,
    };
  } catch {
    return {
      ok: false,
      imageHash: fallbackHash,
      modelName: 'YOLOv8n + OpenCV (Offline)',
      modelVersion: CV_MODEL_VERSION,
      provider: 'ts-fallback-unverified',
      status: 'UNVERIFIED_OFFLINE',
      supportedClasses: CV_SUPPORTED_CLASSES,
      scopeNote: CV_SCOPE_DISCLAIMER,
      predictedClass: null,
      predictedLabel: null,
      suggestedCategory: null,
      suggestedDepartment: null,
      detectionCount: 0,
      topConfidence: null,
      detections: [],
      quality: null,
      qualityNotes: ['Python CV inference service unreachable; uploaded photo saved without automated CV labels.'],
      inferenceMs: 0,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyBeforeAfterViaPythonCv(
  beforeImageSource: string,
  afterImageSource: string,
  confThreshold = 0.28,
) {
  const baseUrl = getMlServiceUrl();
  if (!baseUrl) return null;
  if (!isSupportedVisionImageSource(beforeImageSource) || !isSupportedVisionImageSource(afterImageSource)) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const secret = process.env.ML_SERVICE_SECRET?.trim();
    if (secret) {
      headers.Authorization = `Bearer ${secret}`;
    }

    const res = await fetch(`${baseUrl}/api/v1/vision/verify-before-after`, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        beforeImageSource,
        afterImageSource,
        confThreshold,
      }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const parsed = pythonBeforeAfterSchema.safeParse(json);
    if (!parsed.success || !parsed.data.ok) return null;
    return parsed.data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface VisionActorContext {
  id: string;
  name: string;
  role: string;
  departmentId?: string | null;
  municipalityId?: string | null;
}

function authorizeComplaintVisionAccess(
  complaint: {
    citizenId: string;
    departmentId: string | null;
    municipalityId: string | null;
    assignment: { departmentOfficerId: string } | null;
    assignedFieldWorkerId: string | null;
  },
  actor: VisionActorContext,
): { allowed: true } | { allowed: false; error: string } {
  if (actor.role === 'SUPER_ADMIN') {
    return { allowed: true };
  }
  if (actor.role === 'CITIZEN') {
    return complaint.citizenId === actor.id
      ? { allowed: true }
      : { allowed: false, error: 'Forbidden: You may only inspect your own complaint photos.' };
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
  if (actor.role === 'DEPARTMENT_OFFICER' || actor.role === 'OFFICER') {
    const assigned = complaint.assignment?.departmentOfficerId === actor.id;
    const sameDept = Boolean(actor.departmentId && complaint.departmentId === actor.departmentId);
    return assigned || sameDept
      ? { allowed: true }
      : { allowed: false, error: 'Forbidden: Complaint belongs to another officer/department.' };
  }
  if (actor.role === 'FIELD_WORKER') {
    return complaint.assignedFieldWorkerId === actor.id
      ? { allowed: true }
      : { allowed: false, error: 'Forbidden: Complaint is not assigned to you.' };
  }
  if (actor.role === 'ADMIN') {
    return { allowed: true };
  }
  return { allowed: false, error: 'Forbidden: Unauthorized role.' };
}

export async function getComplaintVisionAnalyses(
  complaintId: string,
  actor: VisionActorContext,
) {
  const complaint = await prisma.complaint.findUnique({
    where: { id: complaintId },
    select: {
      id: true,
      ticketId: true,
      title: true,
      titleEn: true,
      citizenId: true,
      departmentId: true,
      municipalityId: true,
      assignedFieldWorkerId: true,
      assignment: { select: { departmentOfficerId: true } },
      images: { select: { id: true, imageUrl: true, uploadedAt: true }, orderBy: { uploadedAt: 'asc' } },
      evidence: {
        select: { id: true, stage: true, imageUrl: true, uploadedAt: true },
        orderBy: { uploadedAt: 'asc' },
      },
      imageVisionAnalyses: {
        orderBy: { analyzedAt: 'desc' },
        take: 25,
      },
    },
  });

  if (!complaint) {
    return { ok: false as const, statusCode: 404, error: 'Complaint not found.' };
  }

  const access = authorizeComplaintVisionAccess(complaint, actor);
  if (!access.allowed) {
    return { ok: false as const, statusCode: 403, error: access.error };
  }

  const sources = [
    ...complaint.images.map((img, idx) => ({
      sourceId: img.id,
      evidenceId: null as string | null,
      imageSourceType: 'INTAKE_IMAGE' as const,
      label: `Intake Photo #${idx + 1}`,
      imageUrl: img.imageUrl,
      uploadedAt: img.uploadedAt.toISOString(),
    })),
    ...complaint.evidence.map((ev, idx) => ({
      sourceId: ev.id,
      evidenceId: ev.id,
      imageSourceType: `EVIDENCE_${String(ev.stage).toUpperCase()}` as
        | 'EVIDENCE_BEFORE'
        | 'EVIDENCE_DURING'
        | 'EVIDENCE_AFTER',
      label: `${ev.stage} Evidence #${idx + 1}`,
      imageUrl: ev.imageUrl,
      uploadedAt: ev.uploadedAt.toISOString(),
    })),
  ];

  return {
    ok: true as const,
    complaintId: complaint.id,
    ticketId: complaint.ticketId,
    supportedClasses: CV_SUPPORTED_CLASSES,
    scopeNote: CV_SCOPE_DISCLAIMER,
    sources,
    analyses: complaint.imageVisionAnalyses.map((row) => ({
      ...row,
      analyzedAt: row.analyzedAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    })),
  };
}

export async function analyzeAndPersistComplaintImage(
  complaintId: string,
  actor: VisionActorContext,
  options: {
    evidenceId?: string;
    imageSourceType?: 'INTAKE_IMAGE' | 'EVIDENCE_BEFORE' | 'EVIDENCE_DURING' | 'EVIDENCE_AFTER';
    confThreshold?: number;
  } = {},
) {
  const complaint = await prisma.complaint.findUnique({
    where: { id: complaintId },
    select: {
      id: true,
      ticketId: true,
      title: true,
      titleEn: true,
      citizenId: true,
      departmentId: true,
      municipalityId: true,
      assignedFieldWorkerId: true,
      assignment: { select: { departmentOfficerId: true } },
      images: { select: { id: true, imageUrl: true }, orderBy: { uploadedAt: 'asc' } },
      evidence: {
        select: { id: true, stage: true, imageUrl: true },
        orderBy: { uploadedAt: 'asc' },
      },
    },
  });

  if (!complaint) {
    return { ok: false as const, statusCode: 404, error: 'Complaint not found.' };
  }

  const access = authorizeComplaintVisionAccess(complaint, actor);
  if (!access.allowed) {
    return { ok: false as const, statusCode: 403, error: access.error };
  }

  let targetUrl: string | null = null;
  let targetEvidenceId: string | null = null;
  let resolvedSourceType: string = options.imageSourceType || 'INTAKE_IMAGE';

  if (options.evidenceId) {
    const matchedEv = complaint.evidence.find((e) => e.id === options.evidenceId);
    if (!matchedEv) {
      return { ok: false as const, statusCode: 404, error: 'Specified evidence item was not found on this complaint.' };
    }
    targetUrl = matchedEv.imageUrl;
    targetEvidenceId = matchedEv.id;
    resolvedSourceType = `EVIDENCE_${String(matchedEv.stage).toUpperCase()}`;
  } else if (options.imageSourceType?.startsWith('EVIDENCE_')) {
    const wantedStage = options.imageSourceType.replace('EVIDENCE_', '');
    const matchedEv = [...complaint.evidence]
      .reverse()
      .find((e) => String(e.stage).toUpperCase() === wantedStage);
    if (matchedEv) {
      targetUrl = matchedEv.imageUrl;
      targetEvidenceId = matchedEv.id;
      resolvedSourceType = options.imageSourceType;
    }
  }

  if (!targetUrl) {
    const firstIntake = complaint.images[0];
    const firstBefore = complaint.evidence[0];
    if (firstIntake) {
      targetUrl = firstIntake.imageUrl;
      resolvedSourceType = 'INTAKE_IMAGE';
    } else if (firstBefore) {
      targetUrl = firstBefore.imageUrl;
      targetEvidenceId = firstBefore.id;
      resolvedSourceType = `EVIDENCE_${String(firstBefore.stage).toUpperCase()}`;
    }
  }

  if (!targetUrl) {
    return {
      ok: false as const,
      statusCode: 400,
      error: 'No uploaded complaint or evidence photo is attached to analyze.',
    };
  }

  const cvResult = await analyzeImageWithPythonCv(targetUrl, {
    confThreshold: options.confThreshold ?? 0.28,
    complaintHint: complaint.titleEn || complaint.title,
  });

  const persisted = await prisma.imageVisionAnalysis.create({
    data: {
      complaintId: complaint.id,
      evidenceId: targetEvidenceId,
      imageSourceType: resolvedSourceType,
      imageUrlHash: cvResult.imageHash,
      imageUrlPreview: buildSafeImagePreview(targetUrl, cvResult.imageHash),
      modelName: cvResult.modelName.slice(0, 120),
      modelVersion: cvResult.modelVersion.slice(0, 64),
      provider: cvResult.provider.slice(0, 48),
      status: cvResult.status.slice(0, 40),
      predictedClass: cvResult.predictedClass ? cvResult.predictedClass.slice(0, 64) : null,
      suggestedCategory: cvResult.suggestedCategory ? cvResult.suggestedCategory.slice(0, 120) : null,
      suggestedDepartment: cvResult.suggestedDepartment ? cvResult.suggestedDepartment.slice(0, 120) : null,
      detectionCount: cvResult.detectionCount,
      topConfidence: cvResult.topConfidence,
      imageWidth: cvResult.quality?.width ?? null,
      imageHeight: cvResult.quality?.height ?? null,
      sharpnessScore: cvResult.quality?.sharpnessScore ?? null,
      brightnessScore: cvResult.quality?.brightnessScore ?? null,
      isBlurry: cvResult.quality?.isBlurry ?? false,
      isPoorLighting: cvResult.quality?.isPoorLighting ?? false,
      detectionsJson: cvResult.detections as unknown as Prisma.InputJsonValue,
      qualityNotesJson: cvResult.qualityNotes as unknown as Prisma.InputJsonValue,
      inferenceMs: cvResult.inferenceMs,
      analyzedByUserId: actor.id,
    },
  });

  await addAuditLog({
    actorId: actor.id,
    actorName: actor.name,
    action: 'CV_IMAGE_ANALYZED',
    entityType: 'Complaint',
    targetId: complaint.id,
    targetName: complaint.ticketId,
    metadata: {
      analysisId: persisted.id,
      imageSourceType: resolvedSourceType,
      provider: cvResult.provider,
      status: cvResult.status,
      predictedClass: cvResult.predictedClass,
      detectionCount: cvResult.detectionCount,
      topConfidence: cvResult.topConfidence,
    },
  }).catch(() => {});

  return {
    ok: true as const,
    analysis: {
      ...persisted,
      analyzedAt: persisted.analyzedAt.toISOString(),
      updatedAt: persisted.updatedAt.toISOString(),
    },
    cvResult,
  };
}

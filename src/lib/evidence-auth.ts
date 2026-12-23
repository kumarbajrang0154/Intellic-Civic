import { z } from 'zod';

export type EvidenceStageValue = 'BEFORE' | 'DURING' | 'AFTER';

export interface EvidenceActor {
  id: string;
  name?: string | null;
  role: string;
  departmentId?: string | null;
  municipalityId?: string | null;
  isAuthorized?: boolean;
  isSuspended?: boolean;
  deletedAt?: Date | string | null;
}

export interface EvidenceComplaintTarget {
  id: string;
  citizenId: string;
  departmentId: string | null;
  municipalityId?: string | null;
  assignedFieldWorkerId?: string | null;
  assignment?: { departmentOfficerId?: string | null } | null;
}

export function isSafeEvidenceImageUrl(raw: string): boolean {
  const url = raw.trim();
  if (!url) return false;
  if (/^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(url)) {
    return true;
  }
  if (url.startsWith('/') && !url.startsWith('//')) {
    return true;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:') return true;
    if (parsed.protocol === 'http:' && process.env.NODE_ENV !== 'production') return true;
    return false;
  } catch {
    return false;
  }
}

export const evidenceUploadSchema = z.object({
  imageUrl: z
    .string()
    .trim()
    .min(1, 'imageUrl is required')
    .max(12_000_000, 'imageUrl exceeds allowed payload size')
    .refine(isSafeEvidenceImageUrl, 'Unsupported or unsafe image URL scheme'),
  stage: z.enum(['BEFORE', 'DURING', 'AFTER']).optional().default('BEFORE'),
  notes: z.string().trim().max(1000, 'Notes must not exceed 1000 characters').optional(),
});

/**
 * Enforces strict ownership and role-based scope before allowing evidence attachment on a complaint.
 * Citizens may only upload BEFORE-stage photos to complaints they personally filed.
 */
export function authorizeComplaintEvidenceUpload(
  actor: EvidenceActor,
  complaint: EvidenceComplaintTarget,
  stage: EvidenceStageValue,
): { allowed: true } | { allowed: false; statusCode: 403; reason: string } {
  if (actor.isSuspended || actor.deletedAt) {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Your account is suspended or deactivated.',
    };
  }

  if (actor.role === 'CITIZEN') {
    if (complaint.citizenId !== actor.id) {
      return {
        allowed: false,
        statusCode: 403,
        reason: 'Forbidden: You can only attach evidence to your own complaints.',
      };
    }
    if (stage !== 'BEFORE') {
      return {
        allowed: false,
        statusCode: 403,
        reason: 'Forbidden: Citizens may only attach BEFORE-stage complaint evidence.',
      };
    }
    return { allowed: true };
  }

  if (!actor.isAuthorized) {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Forbidden: Staff account is pending authorization.',
    };
  }

  if (actor.role === 'SUPER_ADMIN') {
    return { allowed: true };
  }

  if (actor.role === 'ADMIN') {
    if (
      actor.municipalityId &&
      complaint.municipalityId &&
      actor.municipalityId !== complaint.municipalityId
    ) {
      return {
        allowed: false,
        statusCode: 403,
        reason: 'Forbidden: Complaint belongs to another municipality.',
      };
    }
    return { allowed: true };
  }

  if (actor.role === 'DEPARTMENT_HEAD') {
    if (!actor.departmentId || actor.departmentId !== complaint.departmentId) {
      return {
        allowed: false,
        statusCode: 403,
        reason: 'Forbidden: Access restricted to your department complaints.',
      };
    }
    return { allowed: true };
  }

  if (actor.role === 'DEPARTMENT_OFFICER') {
    if (complaint.assignment?.departmentOfficerId !== actor.id) {
      return {
        allowed: false,
        statusCode: 403,
        reason: 'Forbidden: Access restricted to complaints assigned to you.',
      };
    }
    return { allowed: true };
  }

  if (actor.role === 'FIELD_WORKER') {
    if (complaint.assignedFieldWorkerId !== actor.id) {
      return {
        allowed: false,
        statusCode: 403,
        reason: 'Forbidden: Access restricted to complaints assigned to you.',
      };
    }
    return { allowed: true };
  }

  return {
    allowed: false,
    statusCode: 403,
    reason: 'Forbidden: Insufficient permissions to upload complaint evidence.',
  };
}

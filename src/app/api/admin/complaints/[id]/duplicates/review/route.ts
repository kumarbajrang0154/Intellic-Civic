import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireStaff } from '@/lib/admin-auth';
import { captureException } from '@/lib/error-monitoring';
import { checkRateLimit, rateLimitErrorResponse } from '@/lib/rate-limit';
import { validateComplaintIdParam } from '@/lib/validation';
import { DUPLICATE_ALLOWED_ROLES } from '@/services/duplicate-service';
import { reviewDuplicateMatchDecision } from '@/services/semantic-duplicate-service';

export const dynamic = 'force-dynamic';

const reviewSchema = z.object({
  matchedComplaintId: z.string().trim().min(1, 'matchedComplaintId is required'),
  action: z.enum(['LINK_RELATED', 'CONFIRM_DUPLICATE', 'DISMISS']),
  notes: z.string().trim().max(500).optional(),
  markTargetAsDuplicate: z.boolean().optional(),
  clusterTitle: z.string().trim().max(200).optional(),
});

export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const auth = await requireStaff([...DUPLICATE_ALLOWED_ROLES]);
    if (!auth.authorized) {
      return auth.response;
    }

    const rateLimit = await checkRateLimit(request, 'general', auth.user.id);
    if (!rateLimit.success) {
      return rateLimitErrorResponse(rateLimit);
    }

    const idValidation = validateComplaintIdParam(params?.id);
    if (!idValidation.success) {
      return NextResponse.json(
        { error: idValidation.error || 'Invalid complaint ID' },
        { status: 400 },
      );
    }

    const body = await request.json().catch(() => ({}));
    const parsed = reviewSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid review payload', details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    const result = await reviewDuplicateMatchDecision({
      complaintId: idValidation.data!,
      matchedComplaintId: parsed.data.matchedComplaintId,
      action: parsed.data.action,
      notes: parsed.data.notes,
      markTargetAsDuplicate: parsed.data.markTargetAsDuplicate,
      clusterTitle: parsed.data.clusterTitle,
      actor: {
        id: auth.user.id,
        name: auth.user.name,
        role: auth.user.role,
        departmentId: auth.user.departmentId,
      },
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.statusCode },
      );
    }

    return NextResponse.json(
      {
        success: true,
        reviewStatus: result.reviewStatus,
        clusterId: result.clusterId,
        clusterCode: result.clusterCode,
      },
      { status: 200 },
    );
  } catch (error) {
    captureException(error, { route: 'PATCH /api/admin/complaints/[id]/duplicates/review' });
    return NextResponse.json(
      { error: 'Failed to submit duplicate review decision' },
      { status: 500 },
    );
  }
}

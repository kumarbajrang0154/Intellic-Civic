import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AiPredictionEventType, ComplaintStatus } from '@prisma/client';
import { addAuditLog } from '@/lib/audit-store';
import { requireStaff } from '@/lib/admin-auth';
import prisma from '@/lib/prisma';
import { appendAiPredictionHistory } from '@/services/ai-intelligence-service';

const rejectSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const auth = await requireStaff(['SUPER_ADMIN', 'ADMIN', 'DEPARTMENT_HEAD']);
    if (!auth.authorized) {
      return auth.response;
    }

    const body = await request.json().catch(() => ({}));
    const parsed = rejectSchema.safeParse(body);
    const reason =
      (parsed.success && parsed.data.reason) ||
      'AI suggestion rejected by Department Head ("Not My Department"). Returned to Admin Triage Queue.';

    const { id } = params;
    const complaint = await prisma.complaint.findUnique({
      where: { id },
      include: { aiPrediction: true },
    });
    if (!complaint) {
      return NextResponse.json({ statusCode: 404, message: 'Complaint not found.' }, { status: 404 });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const nextComplaint = await tx.complaint.update({
        where: { id },
        data: {
          departmentId: null,
          status: ComplaintStatus.SUBMITTED,
          statusHistory: {
            create: {
              fromStatus: complaint.status,
              toStatus: ComplaintStatus.SUBMITTED,
              changedByUserId: auth.user.id,
              notes: reason,
            },
          },
        },
      });

      if (complaint.aiPrediction) {
        await tx.aiPrediction.update({
          where: { complaintId: id },
          data: {
            isRejected: true,
            overriddenByUserId: auth.user.id,
            overriddenAt: new Date(),
            overrideReason: reason,
          },
        });
      }

      return nextComplaint;
    });

    await appendAiPredictionHistory({
      complaintId: id,
      eventType: AiPredictionEventType.HUMAN_REJECTED,
      modelName: 'Human Review',
      modelVersion: complaint.aiPrediction?.modelVersion || 'human-review-v1',
      provider: 'human',
      suggestedCategoryId: complaint.aiPrediction?.suggestedCategoryId ?? null,
      suggestedDepartmentId: complaint.aiPrediction?.suggestedDepartmentId ?? null,
      suggestedPriority: complaint.aiPrediction?.suggestedPriority ?? null,
      confidenceScore: complaint.aiPrediction?.confidenceScore ?? null,
      detectedLanguage: complaint.aiPrediction?.detectedLanguage ?? complaint.language ?? null,
      actorUserId: auth.user.id,
      notes: reason,
    });

    await addAuditLog({
      actorId: auth.user.id,
      actorName: auth.user.name,
      action: 'AI_SUGGESTION_REJECTED',
      entityType: 'Complaint',
      targetId: complaint.id,
      targetName: complaint.ticketId,
      metadata: { reason },
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      message: 'AI suggestion rejected. Complaint returned to Admin Triage Queue.',
      complaint: updated,
    });
  } catch (error: any) {
    return NextResponse.json(
      { statusCode: 500, message: 'Internal server error', error: error.message },
      { status: 500 },
    );
  }
}

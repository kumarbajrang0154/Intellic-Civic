import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireStaff } from '@/lib/admin-auth';
import { checkRateLimit, rateLimitErrorResponse } from '@/lib/rate-limit';
import { validateComplaintIdParam } from '@/lib/validation';
import { reanalyzeComplaintIntelligence } from '@/services/ai-intelligence-service';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const reanalyzeSchema = z.object({
  reason: z.string().trim().max(400).optional(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const auth = await requireStaff(['SUPER_ADMIN', 'ADMIN', 'DEPARTMENT_HEAD']);
    if (!auth.authorized) return auth.response;

    const rateLimit = await checkRateLimit(request, 'ai', auth.user.id);
    if (!rateLimit.success) {
      return rateLimitErrorResponse(rateLimit);
    }

    const idValidation = validateComplaintIdParam(params?.id);
    if (!idValidation.success) {
      return NextResponse.json({ statusCode: 400, message: idValidation.error }, { status: 400 });
    }

    const body = await request.json().catch(() => ({}));
    const parsed = reanalyzeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { statusCode: 400, message: parsed.error.issues[0]?.message || 'Invalid reanalyze payload.' },
        { status: 400 },
      );
    }

    const result = await reanalyzeComplaintIntelligence(
      idValidation.data!,
      {
        id: auth.user.id,
        name: auth.user.name,
        role: auth.user.role,
        departmentId: auth.user.departmentId ?? null,
        municipalityId: auth.user.municipalityId ?? null,
      },
      parsed.data.reason,
    );

    if (!result.ok) {
      return NextResponse.json({ statusCode: result.status, message: result.message }, { status: result.status });
    }

    return NextResponse.json(
      { success: true, ...result.data },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error: any) {
    return NextResponse.json(
      { statusCode: 500, message: 'Failed to re-run AI intelligence analysis.', error: error?.message },
      { status: 500 },
    );
  }
}

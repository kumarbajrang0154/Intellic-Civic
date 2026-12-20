import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/admin-auth';
import { checkRateLimit, rateLimitErrorResponse } from '@/lib/rate-limit';
import { validateComplaintIdParam } from '@/lib/validation';
import { getComplaintAiHistory } from '@/services/ai-intelligence-service';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const auth = await requireStaff([
      'SUPER_ADMIN',
      'ADMIN',
      'DEPARTMENT_HEAD',
      'DEPARTMENT_OFFICER',
      'FIELD_WORKER',
    ]);
    if (!auth.authorized) return auth.response;

    const rateLimit = await checkRateLimit(request, 'general', auth.user.id);
    if (!rateLimit.success) {
      return rateLimitErrorResponse(rateLimit);
    }

    const idValidation = validateComplaintIdParam(params?.id);
    if (!idValidation.success) {
      return NextResponse.json({ statusCode: 400, message: idValidation.error }, { status: 400 });
    }

    const result = await getComplaintAiHistory(idValidation.data!, {
      id: auth.user.id,
      name: auth.user.name,
      role: auth.user.role,
      departmentId: auth.user.departmentId ?? null,
      municipalityId: auth.user.municipalityId ?? null,
    });

    if (!result.ok) {
      return NextResponse.json({ statusCode: result.status, message: result.message }, { status: result.status });
    }

    return NextResponse.json(
      { success: true, ...result.data },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error: any) {
    return NextResponse.json(
      { statusCode: 500, message: 'Failed to load AI prediction history.', error: error?.message },
      { status: 500 },
    );
  }
}

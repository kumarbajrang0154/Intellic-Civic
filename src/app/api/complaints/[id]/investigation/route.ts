import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/admin-auth';
import { captureException } from '@/lib/error-monitoring';
import { checkRateLimit, rateLimitErrorResponse } from '@/lib/rate-limit';
import { validateComplaintIdParam } from '@/lib/validation';
import {
  generateComplaintInvestigationBrief,
  generateInvestigationSchema,
  getLatestComplaintInvestigationBrief,
  INVESTIGATION_ALLOWED_ROLES,
  reviewComplaintInvestigationBrief,
  reviewInvestigationSchema,
} from '@/services/investigation-service';

export const dynamic = 'force-dynamic';
export const maxDuration = 25;

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const auth = await requireStaff([...INVESTIGATION_ALLOWED_ROLES]);
    if (!auth.authorized) return auth.response;

    const rateLimit = await checkRateLimit(request, 'general', auth.user.id);
    if (!rateLimit.success) return rateLimitErrorResponse(rateLimit);

    const idValidation = validateComplaintIdParam(params?.id);
    if (!idValidation.success) {
      return NextResponse.json({ error: idValidation.error || 'Invalid complaint ID' }, { status: 400 });
    }

    const result = await getLatestComplaintInvestigationBrief(idValidation.data!, {
      id: auth.user.id,
      name: auth.user.name,
      role: auth.user.role,
      departmentId: auth.user.departmentId,
      municipalityId: auth.user.municipalityId,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.statusCode });
    }

    return NextResponse.json({ success: true, ...result }, { status: 200 });
  } catch (error) {
    captureException(error, { route: 'GET /api/complaints/[id]/investigation' });
    return NextResponse.json(
      { error: 'Failed to retrieve investigation brief' },
      { status: 500 },
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const auth = await requireStaff([...INVESTIGATION_ALLOWED_ROLES]);
    if (!auth.authorized) return auth.response;

    const rateLimit = await checkRateLimit(request, 'ai', auth.user.id);
    if (!rateLimit.success) return rateLimitErrorResponse(rateLimit);

    const idValidation = validateComplaintIdParam(params?.id);
    if (!idValidation.success) {
      return NextResponse.json({ error: idValidation.error || 'Invalid complaint ID' }, { status: 400 });
    }

    const rawBody = await request.json().catch(() => ({}));
    const parsed = generateInvestigationSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Invalid investigation generation parameters',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    }

    const result = await generateComplaintInvestigationBrief(
      idValidation.data!,
      {
        id: auth.user.id,
        name: auth.user.name,
        role: auth.user.role,
        departmentId: auth.user.departmentId,
        municipalityId: auth.user.municipalityId,
      },
      parsed.data,
    );

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.statusCode });
    }

    return NextResponse.json({ success: true, ...result }, { status: 200 });
  } catch (error) {
    captureException(error, { route: 'POST /api/complaints/[id]/investigation' });
    return NextResponse.json(
      { error: 'Failed to generate investigation brief' },
      { status: 500 },
    );
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const auth = await requireStaff([...INVESTIGATION_ALLOWED_ROLES]);
    if (!auth.authorized) return auth.response;

    const rateLimit = await checkRateLimit(request, 'general', auth.user.id);
    if (!rateLimit.success) return rateLimitErrorResponse(rateLimit);

    const idValidation = validateComplaintIdParam(params?.id);
    if (!idValidation.success) {
      return NextResponse.json({ error: idValidation.error || 'Invalid complaint ID' }, { status: 400 });
    }

    const rawBody = await request.json().catch(() => ({}));
    const parsed = reviewInvestigationSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Invalid investigation review payload',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    }

    const result = await reviewComplaintInvestigationBrief(
      idValidation.data!,
      {
        id: auth.user.id,
        name: auth.user.name,
        role: auth.user.role,
        departmentId: auth.user.departmentId,
        municipalityId: auth.user.municipalityId,
      },
      parsed.data,
    );

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.statusCode });
    }

    return NextResponse.json({ success: true, ...result }, { status: 200 });
  } catch (error) {
    captureException(error, { route: 'PATCH /api/complaints/[id]/investigation' });
    return NextResponse.json(
      { error: 'Failed to save investigation review' },
      { status: 500 },
    );
  }
}

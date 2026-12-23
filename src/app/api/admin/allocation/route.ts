import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/admin-auth';
import { captureException } from '@/lib/error-monitoring';
import { checkRateLimit, rateLimitErrorResponse } from '@/lib/rate-limit';
import {
  ALLOCATION_ALLOWED_ROLES,
  applyAllocationPlanDecision,
  applyAllocationPlanSchema,
  generateAllocationPlanSchema,
  generateResourceAllocationPlan,
  getAllocationWorkspaceState,
} from '@/services/resource-allocation-service';

export const dynamic = 'force-dynamic';
export const maxDuration = 25;

export async function GET(request: NextRequest) {
  try {
    const auth = await requireStaff([...ALLOCATION_ALLOWED_ROLES]);
    if (!auth.authorized) return auth.response;

    const rateLimit = await checkRateLimit(request, 'general', auth.user.id);
    if (!rateLimit.success) return rateLimitErrorResponse(rateLimit);

    const { searchParams } = new URL(request.url);
    const departmentId = searchParams.get('departmentId') ?? undefined;

    const result = await getAllocationWorkspaceState(
      {
        id: auth.user.id,
        name: auth.user.name,
        role: auth.user.role,
        departmentId: auth.user.departmentId,
        municipalityId: auth.user.municipalityId,
      },
      departmentId,
    );
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.statusCode });
    }
    return NextResponse.json({ success: true, ...result }, { status: 200 });
  } catch (error) {
    captureException(error, { route: 'GET /api/admin/allocation' });
    return NextResponse.json(
      { error: 'Failed to load resource allocation workspace.' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireStaff([...ALLOCATION_ALLOWED_ROLES]);
    if (!auth.authorized) return auth.response;

    const rateLimit = await checkRateLimit(request, 'general', auth.user.id);
    if (!rateLimit.success) return rateLimitErrorResponse(rateLimit);

    const rawBody = await request.json().catch(() => ({}));
    const parsed = generateAllocationPlanSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || 'Invalid allocation optimization parameters.',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    }

    const result = await generateResourceAllocationPlan(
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
    captureException(error, { route: 'POST /api/admin/allocation' });
    return NextResponse.json(
      { error: 'Failed to generate resource allocation plan.' },
      { status: 500 },
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await requireStaff([...ALLOCATION_ALLOWED_ROLES]);
    if (!auth.authorized) return auth.response;

    const rateLimit = await checkRateLimit(request, 'general', auth.user.id);
    if (!rateLimit.success) return rateLimitErrorResponse(rateLimit);

    const rawBody = await request.json().catch(() => ({}));
    const parsed = applyAllocationPlanSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || 'Invalid plan approval payload.',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    }

    const result = await applyAllocationPlanDecision(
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
    captureException(error, { route: 'PATCH /api/admin/allocation' });
    return NextResponse.json(
      { error: 'Failed to apply approved allocation plan.' },
      { status: 500 },
    );
  }
}

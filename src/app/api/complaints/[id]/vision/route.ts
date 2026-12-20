import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { verifyJwtToken } from '@/lib/auth-jwt';
import { captureException } from '@/lib/error-monitoring';
import { checkRateLimit, rateLimitErrorResponse } from '@/lib/rate-limit';
import { getUserByEmail } from '@/lib/staff-dept-store';
import { validateComplaintIdParam } from '@/lib/validation';
import {
  analyzeAndPersistComplaintImage,
  complaintVisionAnalyzeSchema,
  getComplaintVisionAnalyses,
  type VisionActorContext,
} from '@/services/vision-intelligence-service';

export const dynamic = 'force-dynamic';
export const maxDuration = 25;

async function resolveVisionActor(): Promise<
  { ok: true; actor: VisionActorContext } | { ok: false; response: NextResponse }
> {
  const cookieStore = cookies();
  const token = cookieStore.get('ic_access_token')?.value;
  if (!token) {
    return {
      ok: false,
      response: NextResponse.json({ message: 'Authentication required.' }, { status: 401 }),
    };
  }

  const payload = await verifyJwtToken(token);
  if (!payload || (payload.exp && payload.exp * 1000 < Date.now())) {
    return {
      ok: false,
      response: NextResponse.json({ message: 'Session expired. Please sign in again.' }, { status: 401 }),
    };
  }

  const storeUser = payload.email ? await getUserByEmail(payload.email) : null;
  const effectiveRole = storeUser?.role ?? payload.role;
  const isAuthorized = storeUser?.isAuthorized ?? payload.isAuthorized ?? false;
  if (!isAuthorized) {
    return {
      ok: false,
      response: NextResponse.json({ message: 'Forbidden: Account pending authorization.' }, { status: 403 }),
    };
  }
  if (storeUser?.isSuspended) {
    return {
      ok: false,
      response: NextResponse.json({ message: 'Account is suspended.' }, { status: 403 }),
    };
  }

  const id = storeUser?.id ?? payload.sub;
  if (!id || !effectiveRole) {
    return {
      ok: false,
      response: NextResponse.json({ message: 'Invalid session identity.' }, { status: 401 }),
    };
  }

  return {
    ok: true,
    actor: {
      id,
      name: storeUser?.name ?? payload.name ?? 'User',
      role: effectiveRole,
      departmentId: storeUser?.departmentId ?? payload.departmentId ?? null,
      municipalityId: storeUser?.municipalityId ?? payload.municipalityId ?? null,
    },
  };
}

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const auth = await resolveVisionActor();
    if (!auth.ok) return auth.response;

    const rateLimit = await checkRateLimit(request, 'general', auth.actor.id);
    if (!rateLimit.success) return rateLimitErrorResponse(rateLimit);

    const idValidation = validateComplaintIdParam(params?.id);
    if (!idValidation.success) {
      return NextResponse.json({ error: idValidation.error || 'Invalid complaint ID' }, { status: 400 });
    }

    const result = await getComplaintVisionAnalyses(idValidation.data!, auth.actor);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.statusCode });
    }

    return NextResponse.json({ success: true, ...result }, { status: 200 });
  } catch (error) {
    captureException(error, { route: 'GET /api/complaints/[id]/vision' });
    return NextResponse.json(
      { error: 'Failed to retrieve computer vision analyses' },
      { status: 500 },
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const auth = await resolveVisionActor();
    if (!auth.ok) return auth.response;

    const rateLimit = await checkRateLimit(request, 'ai', auth.actor.id);
    if (!rateLimit.success) return rateLimitErrorResponse(rateLimit);

    const idValidation = validateComplaintIdParam(params?.id);
    if (!idValidation.success) {
      return NextResponse.json({ error: idValidation.error || 'Invalid complaint ID' }, { status: 400 });
    }

    const rawBody = await request.json().catch(() => ({}));
    const parsed = complaintVisionAnalyzeSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Invalid CV trigger payload',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    }

    const result = await analyzeAndPersistComplaintImage(idValidation.data!, auth.actor, parsed.data);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.statusCode });
    }

    return NextResponse.json({ success: true, ...result }, { status: 200 });
  } catch (error) {
    captureException(error, { route: 'POST /api/complaints/[id]/vision' });
    return NextResponse.json(
      { error: 'Failed to analyze complaint image with computer vision' },
      { status: 500 },
    );
  }
}

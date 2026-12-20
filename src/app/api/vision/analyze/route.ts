import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { verifyJwtToken } from '@/lib/auth-jwt';
import { captureException } from '@/lib/error-monitoring';
import { checkRateLimit, rateLimitErrorResponse } from '@/lib/rate-limit';
import { getUserByEmail } from '@/lib/staff-dept-store';
import {
  analyzeImageWithPythonCv,
  visionPrecheckSchema,
} from '@/services/vision-intelligence-service';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

export async function POST(request: NextRequest) {
  try {
    const cookieStore = cookies();
    const token = cookieStore.get('ic_access_token')?.value;
    if (!token) {
      return NextResponse.json({ message: 'Authentication required.' }, { status: 401 });
    }

    const payload = await verifyJwtToken(token);
    if (!payload || (payload.exp && payload.exp * 1000 < Date.now())) {
      return NextResponse.json({ message: 'Session expired. Please sign in again.' }, { status: 401 });
    }

    const storeUser = payload.email ? await getUserByEmail(payload.email) : null;
    if (storeUser?.isSuspended) {
      return NextResponse.json({ message: 'Account is suspended.' }, { status: 403 });
    }
    const actorId = storeUser?.id ?? payload.sub;
    if (!actorId) {
      return NextResponse.json({ message: 'Invalid session identity.' }, { status: 401 });
    }

    const rateLimit = await checkRateLimit(request, 'ai', actorId);
    if (!rateLimit.success) {
      return rateLimitErrorResponse(rateLimit);
    }

    const rawBody = await request.json().catch(() => ({}));
    const parsed = visionPrecheckSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Invalid vision analysis request payload',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    }

    const result = await analyzeImageWithPythonCv(parsed.data.imageSource, {
      confThreshold: parsed.data.confThreshold,
      complaintHint: parsed.data.complaintHint,
    });

    return NextResponse.json(
      {
        success: true,
        ...result,
      },
      { status: 200 },
    );
  } catch (error) {
    captureException(error, { route: 'POST /api/vision/analyze' });
    return NextResponse.json(
      { error: 'Failed to run computer vision image analysis' },
      { status: 500 },
    );
  }
}

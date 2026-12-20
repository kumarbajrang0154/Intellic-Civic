import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/admin-auth';
import { captureException } from '@/lib/error-monitoring';
import { checkRateLimit, rateLimitErrorResponse } from '@/lib/rate-limit';
import {
  analyzeGeoIntelligence,
  GEO_ALLOWED_ROLES,
  geoIntelligenceQuerySchema,
} from '@/services/geo-intelligence-service';

export const dynamic = 'force-dynamic';

function cleanParam(value: string | null): string | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireStaff([...GEO_ALLOWED_ROLES]);
    if (!auth.authorized) {
      return auth.response;
    }

    const rateLimit = await checkRateLimit(request, 'general', auth.user.id);
    if (!rateLimit.success) {
      return rateLimitErrorResponse(rateLimit);
    }

    const { searchParams } = new URL(request.url);
    const parsed = geoIntelligenceQuerySchema.safeParse({
      lookbackDays: cleanParam(searchParams.get('lookbackDays')),
      epsMeters: cleanParam(searchParams.get('epsMeters')),
      minSamples: cleanParam(searchParams.get('minSamples')),
      departmentId: cleanParam(searchParams.get('departmentId')),
      categoryId: cleanParam(searchParams.get('categoryId')),
      status: cleanParam(searchParams.get('status')),
      priority: cleanParam(searchParams.get('priority')),
      ward: cleanParam(searchParams.get('ward')),
    });

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Invalid geo-spatial query parameters',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    }

    const result = await analyzeGeoIntelligence(
      {
        id: auth.user.id,
        name: auth.user.name,
        role: auth.user.role,
        departmentId: auth.user.departmentId,
        municipalityId: auth.user.municipalityId,
      },
      parsed.data,
      { saveSnapshot: false },
    );

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.statusCode });
    }

    return NextResponse.json(
      {
        success: true,
        ...result,
      },
      { status: 200 },
    );
  } catch (error) {
    captureException(error, { route: 'GET /api/admin/gis/intelligence' });
    return NextResponse.json(
      { error: 'Failed to compute geo-spatial civic intelligence' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireStaff([...GEO_ALLOWED_ROLES]);
    if (!auth.authorized) {
      return auth.response;
    }

    const rateLimit = await checkRateLimit(request, 'general', auth.user.id);
    if (!rateLimit.success) {
      return rateLimitErrorResponse(rateLimit);
    }

    const rawBody = await request.json().catch(() => ({}));
    const parsed = geoIntelligenceQuerySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: 'Invalid geo-spatial snapshot payload',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    }

    const result = await analyzeGeoIntelligence(
      {
        id: auth.user.id,
        name: auth.user.name,
        role: auth.user.role,
        departmentId: auth.user.departmentId,
        municipalityId: auth.user.municipalityId,
      },
      parsed.data,
      { saveSnapshot: true },
    );

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.statusCode });
    }

    return NextResponse.json(
      {
        success: true,
        ...result,
      },
      { status: 200 },
    );
  } catch (error) {
    captureException(error, { route: 'POST /api/admin/gis/intelligence' });
    return NextResponse.json(
      { error: 'Failed to persist geo-spatial hotspot snapshot' },
      { status: 500 },
    );
  }
}

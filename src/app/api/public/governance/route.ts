import { NextRequest, NextResponse } from 'next/server';
import { captureException } from '@/lib/error-monitoring';
import { checkRateLimit, rateLimitErrorResponse } from '@/lib/rate-limit';
import {
  getPublicGovernanceIntelligence,
  governanceQuerySchema,
} from '@/services/governance-intelligence-service';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const rateLimit = await checkRateLimit(request, 'general');
    if (!rateLimit.success) {
      return rateLimitErrorResponse(rateLimit);
    }

    const { searchParams } = new URL(request.url);
    const parsed = governanceQuerySchema.safeParse({
      from: searchParams.get('from') ?? undefined,
      to: searchParams.get('to') ?? undefined,
      departmentId: searchParams.get('departmentId') ?? undefined,
      ward: searchParams.get('ward') ?? undefined,
      format: 'json',
      view: searchParams.get('view') ?? undefined,
    });

    if (!parsed.success) {
      return NextResponse.json(
        {
          statusCode: 400,
          message: parsed.error.issues[0]?.message || 'Invalid governance query parameters.',
        },
        { status: 400 },
      );
    }

    const data = await getPublicGovernanceIntelligence({
      from: parsed.data.from,
      to: parsed.data.to,
      departmentId: parsed.data.departmentId,
      ward: parsed.data.ward,
    });

    return NextResponse.json(
      { success: true, data },
      {
        status: 200,
        headers: {
          'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
        },
      },
    );
  } catch (error) {
    captureException(error, { route: 'GET /api/public/governance' });
    return NextResponse.json(
      { statusCode: 500, message: 'Unable to load public governance intelligence.' },
      { status: 500 },
    );
  }
}

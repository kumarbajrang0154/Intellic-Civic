import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/admin-auth';
import { captureException } from '@/lib/error-monitoring';
import { checkRateLimit, rateLimitErrorResponse } from '@/lib/rate-limit';
import { DUPLICATE_ALLOWED_ROLES } from '@/services/duplicate-service';
import { listDuplicateClustersForStaff } from '@/services/semantic-duplicate-service';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireStaff([...DUPLICATE_ALLOWED_ROLES]);
    if (!auth.authorized) {
      return auth.response;
    }

    const rateLimit = await checkRateLimit(request, 'general', auth.user.id);
    if (!rateLimit.success) {
      return rateLimitErrorResponse(rateLimit);
    }

    const result = await listDuplicateClustersForStaff({
      role: auth.user.role,
      departmentId: auth.user.departmentId,
      municipalityId: auth.user.municipalityId,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.statusCode });
    }

    return NextResponse.json(
      {
        success: true,
        clusters: result.clusters,
        pendingMatches: result.pendingMatches,
      },
      { status: 200 },
    );
  } catch (error) {
    captureException(error, { route: 'GET /api/admin/duplicates/clusters' });
    return NextResponse.json(
      { error: 'Failed to fetch duplicate clusters' },
      { status: 500 },
    );
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/admin-auth';
import { captureException } from '@/lib/error-monitoring';
import { checkRateLimit, rateLimitErrorResponse } from '@/lib/rate-limit';
import {
  formatGovernanceCsv,
  getStaffGovernanceIntelligence,
  GOVERNANCE_ALLOWED_ROLES,
  governanceQuerySchema,
} from '@/services/governance-intelligence-service';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const auth = await requireStaff([...GOVERNANCE_ALLOWED_ROLES]);
    if (!auth.authorized) return auth.response;

    const rateLimit = await checkRateLimit(request, 'general', auth.user.id);
    if (!rateLimit.success) {
      return rateLimitErrorResponse(rateLimit);
    }

    const { searchParams } = new URL(request.url);
    const parsed = governanceQuerySchema.safeParse({
      from: searchParams.get('from') ?? undefined,
      to: searchParams.get('to') ?? undefined,
      departmentId: searchParams.get('departmentId') ?? undefined,
      ward: searchParams.get('ward') ?? undefined,
      format: searchParams.get('format') ?? undefined,
      view: searchParams.get('view') ?? undefined,
    });

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || 'Invalid governance query parameters.',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const result = await getStaffGovernanceIntelligence(
      {
        id: auth.user.id,
        name: auth.user.name,
        role: auth.user.role,
        departmentId: auth.user.departmentId,
        municipalityId: auth.user.municipalityId,
      },
      {
        from: parsed.data.from,
        to: parsed.data.to,
        departmentId: parsed.data.departmentId,
        ward: parsed.data.ward,
      },
    );

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.statusCode, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (parsed.data.format === 'csv') {
      const view = parsed.data.view ?? 'departments';
      const csv = formatGovernanceCsv(result.data, view);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="governance-${view}-${result.data.range.from}-to-${result.data.range.to}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    return NextResponse.json(
      { success: true, data: result.data },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    captureException(error, { route: 'GET /api/admin/governance/intelligence' });
    return NextResponse.json(
      { error: 'Unable to compute governance intelligence report.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

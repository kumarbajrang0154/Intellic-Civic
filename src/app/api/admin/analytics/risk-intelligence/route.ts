import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/admin-auth';
import { captureException } from '@/lib/error-monitoring';
import { checkRateLimit, rateLimitErrorResponse } from '@/lib/rate-limit';
import {
  computeCivicRiskIntelligence,
  RISK_ALLOWED_ROLES,
  riskQuerySchema,
} from '@/services/risk-intelligence-service';

export const dynamic = 'force-dynamic';
export const maxDuration = 25;

export async function GET(request: NextRequest) {
  try {
    const auth = await requireStaff([...RISK_ALLOWED_ROLES]);
    if (!auth.authorized) return auth.response;

    const rateLimit = await checkRateLimit(request, 'general', auth.user.id);
    if (!rateLimit.success) return rateLimitErrorResponse(rateLimit);

    const { searchParams } = new URL(request.url);
    const parsed = riskQuerySchema.safeParse({
      lookbackDays: searchParams.get('lookbackDays') ?? undefined,
      horizonDays: searchParams.get('horizonDays') ?? undefined,
      riskLevel: searchParams.get('riskLevel') ?? undefined,
      departmentId: searchParams.get('departmentId') ?? undefined,
      ward: searchParams.get('ward') ?? undefined,
    });
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || 'Invalid risk query parameters.',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const result = await computeCivicRiskIntelligence(
      {
        id: auth.user.id,
        name: auth.user.name,
        role: auth.user.role,
        departmentId: auth.user.departmentId,
        municipalityId: auth.user.municipalityId,
      },
      { ...parsed.data, persistSnapshot: false },
    );

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.statusCode });
    }

    return NextResponse.json(
      { success: true, ...result },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    captureException(error, { route: 'GET /api/admin/analytics/risk-intelligence' });
    return NextResponse.json(
      { error: 'Failed to compute predictive civic risk intelligence.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireStaff([...RISK_ALLOWED_ROLES]);
    if (!auth.authorized) return auth.response;

    const rateLimit = await checkRateLimit(request, 'general', auth.user.id);
    if (!rateLimit.success) return rateLimitErrorResponse(rateLimit);

    const rawBody = await request.json().catch(() => ({}));
    const parsed = riskQuerySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || 'Invalid risk snapshot payload.',
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const result = await computeCivicRiskIntelligence(
      {
        id: auth.user.id,
        name: auth.user.name,
        role: auth.user.role,
        departmentId: auth.user.departmentId,
        municipalityId: auth.user.municipalityId,
      },
      { ...parsed.data, persistSnapshot: true },
    );

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.statusCode });
    }

    return NextResponse.json(
      { success: true, ...result },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    captureException(error, { route: 'POST /api/admin/analytics/risk-intelligence' });
    return NextResponse.json(
      { error: 'Failed to save predictive civic risk snapshot.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

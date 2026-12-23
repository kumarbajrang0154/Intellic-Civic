import { NextRequest, NextResponse } from 'next/server';
import { verifyJwtToken } from '@/lib/auth-jwt';
import { checkRateLimit, rateLimitErrorResponse } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

function isUnsignedMockToken(token: string): boolean {
  return token.endsWith('.signature') || token.endsWith('.sig');
}

function remainingMaxAgeSeconds(exp: unknown, fallbackSec: number): number {
  if (typeof exp !== 'number' || !Number.isFinite(exp)) return 0;
  const nowSec = Math.floor(Date.now() / 1000);
  return Math.max(0, Math.min(fallbackSec, Math.floor(exp - nowSec)));
}

export async function POST(request: NextRequest) {
  try {
    const rateLimit = await checkRateLimit(request, 'auth');
    if (!rateLimit.success) {
      return rateLimitErrorResponse(rateLimit);
    }

    const body = await request.json().catch(() => null);
    const accessToken = typeof body?.accessToken === 'string' ? body.accessToken.trim() : '';
    const refreshToken = typeof body?.refreshToken === 'string' ? body.refreshToken.trim() : '';

    if (!accessToken || !refreshToken) {
      return NextResponse.json(
        { statusCode: 400, message: 'accessToken and refreshToken are required.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (isUnsignedMockToken(accessToken) || isUnsignedMockToken(refreshToken)) {
      return NextResponse.json(
        { statusCode: 401, message: 'Invalid session tokens.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const [accessPayload, refreshPayload] = await Promise.all([
      verifyJwtToken(accessToken),
      verifyJwtToken(refreshToken),
    ]);

    if (!accessPayload || !refreshPayload) {
      return NextResponse.json(
        { statusCode: 401, message: 'Invalid or expired session tokens.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const accessSub = typeof accessPayload.sub === 'string' ? accessPayload.sub : '';
    const refreshSub = typeof refreshPayload.sub === 'string' ? refreshPayload.sub : '';

    if (
      !accessSub ||
      accessSub !== refreshSub ||
      accessPayload.type === 'refresh' ||
      refreshPayload.type !== 'refresh'
    ) {
      return NextResponse.json(
        { statusCode: 401, message: 'Session token pair validation failed.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const accessMaxAge = remainingMaxAgeSeconds(accessPayload.exp, 7 * 24 * 60 * 60);
    const refreshMaxAge = remainingMaxAgeSeconds(refreshPayload.exp, 30 * 24 * 60 * 60);
    if (accessMaxAge <= 0 || refreshMaxAge <= 0) {
      return NextResponse.json(
        { statusCode: 401, message: 'Session tokens have expired.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const isProduction = process.env.NODE_ENV === 'production';
    const response = NextResponse.json(
      { success: true },
      { headers: { 'Cache-Control': 'no-store' } },
    );

    response.cookies.set('ic_access_token', accessToken, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'lax',
      path: '/',
      maxAge: accessMaxAge,
    });

    response.cookies.set('ic_refresh_token', refreshToken, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'lax',
      path: '/',
      maxAge: refreshMaxAge,
    });

    return response;
  } catch {
    return NextResponse.json(
      { statusCode: 500, message: 'Internal server error.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

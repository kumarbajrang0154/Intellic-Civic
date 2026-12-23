import { createRemoteJWKSet, jwtVerify } from 'jose';
import { NextRequest, NextResponse } from 'next/server';
import {
  issueTwoFactorChallengeIfRequired,
  TWO_FACTOR_CHALLENGE_COOKIE,
  TWO_FACTOR_CHALLENGE_MAX_AGE_SEC,
} from '@/lib/admin-2fa-gate';
import { createJwtToken } from '@/lib/auth-jwt';
import { getPortalRouteForRole } from '@/lib/portal-routes';
import prisma from '@/lib/prisma';
import { checkRateLimit, rateLimitErrorResponse } from '@/lib/rate-limit';
import {
  addUser,
  ensureSuperAdminUser,
  getUserByEmail,
  isSuperAdminEmail,
} from '@/lib/staff-dept-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const GOOGLE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/oauth2/v3/certs'),
);

export async function POST(req: NextRequest) {
  try {
    const rateLimit = await checkRateLimit(req, 'auth');
    if (!rateLimit.success) {
      return rateLimitErrorResponse(rateLimit);
    }

    const body = await req.json().catch(() => null);
    const idToken =
      typeof body?.idToken === 'string' && body.idToken.trim()
        ? body.idToken.trim()
        : typeof body?.credential === 'string' && body.credential.trim()
          ? body.credential.trim()
          : '';

    // Never trust client-supplied email/email_verified claims without a cryptographically verified Google ID token.
    if (!idToken) {
      return NextResponse.json(
        {
          statusCode: 401,
          message:
            'A verified Google ID token is required. Use /api/auth/google for OAuth sign-in.',
        },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim();
    if (!googleClientId) {
      return NextResponse.json(
        { statusCode: 503, message: 'Google authentication is not configured.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    let claims: Record<string, unknown>;
    try {
      const verified = await jwtVerify(idToken, GOOGLE_JWKS, {
        issuer: ['https://accounts.google.com', 'accounts.google.com'],
        audience: googleClientId,
      });
      claims = verified.payload as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { statusCode: 401, message: 'Invalid or expired Google ID token.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const email =
      typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
    const googleName = typeof claims.name === 'string' ? claims.name.trim() : '';
    const googleId = typeof claims.sub === 'string' ? claims.sub.trim() : null;
    const emailVerified = claims.email_verified === true;

    if (!email || !emailVerified) {
      return NextResponse.json(
        { statusCode: 401, message: 'Google email address is not verified.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    let user;

    if (isSuperAdminEmail(email)) {
      user = await ensureSuperAdminUser(email, googleName || 'Super Admin');
    } else {
      user = await getUserByEmail(email);
    }

    if (!user) {
      user = await addUser({
        name: googleName || email.split('@')[0],
        email,
        role: null,
        departmentId: null,
        isAuthorized: false,
      });

      if (googleId) {
        await prisma.user.update({
          where: { id: user.id },
          data: { googleId },
        });
      }

      const res = NextResponse.json(
        {
          success: false,
          status: 'PENDING',
          message:
            'Your Google staff account has been registered and is awaiting approval by Super Admin.',
          redirectUrl: '/pending-approval',
        },
        { headers: { 'Cache-Control': 'no-store' } },
      );
      res.cookies.delete('ic_access_token');
      res.cookies.delete('ic_refresh_token');
      return res;
    }

    if (googleId && user.googleId !== googleId) {
      await prisma.user.update({
        where: { id: user.id },
        data: { googleId },
      });
    }

    if (user.deletedAt !== null) {
      const res = NextResponse.json(
        {
          success: false,
          status: 'DEACTIVATED',
          message: 'Your staff account has been archived. Contact Super Admin.',
          redirectUrl: '/denied',
        },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      );
      res.cookies.delete('ic_access_token');
      res.cookies.delete('ic_refresh_token');
      return res;
    }

    if (user.isSuspended) {
      const res = NextResponse.json(
        {
          success: false,
          status: 'SUSPENDED',
          message: 'Your staff account has been suspended. Contact Super Admin.',
          redirectUrl: '/denied',
        },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      );
      res.cookies.delete('ic_access_token');
      res.cookies.delete('ic_refresh_token');
      return res;
    }

    if (!user.isAuthorized) {
      const res = NextResponse.json(
        {
          success: false,
          status: 'PENDING',
          message:
            'Your staff account is awaiting authorization and role assignment by Super Admin.',
          redirectUrl: '/pending-approval',
        },
        { headers: { 'Cache-Control': 'no-store' } },
      );
      res.cookies.delete('ic_access_token');
      res.cookies.delete('ic_refresh_token');
      return res;
    }

    const isProduction = process.env.NODE_ENV === 'production';

    const challengeToken = await issueTwoFactorChallengeIfRequired(user.id, user.role);
    if (challengeToken) {
      const challengeResponse = NextResponse.json(
        {
          success: true,
          requiresTwoFactor: true,
          challengeExpiresInSec: TWO_FACTOR_CHALLENGE_MAX_AGE_SEC,
          role: user.role,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
      challengeResponse.cookies.delete('ic_access_token');
      challengeResponse.cookies.delete('ic_refresh_token');
      challengeResponse.cookies.set(TWO_FACTOR_CHALLENGE_COOKIE, challengeToken, {
        httpOnly: true,
        secure: isProduction,
        sameSite: 'lax',
        path: '/',
        maxAge: TWO_FACTOR_CHALLENGE_MAX_AGE_SEC,
      });
      return challengeResponse;
    }

    const userPayload = {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      departmentId: user.departmentId,
      municipalityId: user.municipalityId,
      isAuthorized: true,
    };

    const accessToken = await createJwtToken(userPayload, '7d');
    const refreshToken = await createJwtToken({ ...userPayload, type: 'refresh' }, '30d');

    const targetPortal = getPortalRouteForRole(user.role);

    const response = NextResponse.json(
      {
        success: true,
        status: 'AUTHORIZED',
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          departmentId: user.departmentId,
          googleId: googleId || user.googleId || null,
        },
        redirectUrl: targetPortal,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );

    response.cookies.set('ic_access_token', accessToken, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 60 * 60,
    });

    response.cookies.set('ic_refresh_token', refreshToken, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60,
    });

    return response;
  } catch {
    return NextResponse.json(
      { statusCode: 500, message: 'Google authentication failed.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

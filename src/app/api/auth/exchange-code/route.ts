import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Legacy unverified authorization code exchange endpoint is permanently disabled.
 * Google OAuth now exchanges authorization codes strictly server-side inside GET /api/auth/google/callback.
 */
export async function POST() {
  return NextResponse.json(
    {
      statusCode: 410,
      message: 'Legacy code exchange is disabled. Please sign in through /api/auth/google.',
    },
    { status: 410, headers: { 'Cache-Control': 'no-store' } },
  );
}

import { test, expect } from '@playwright/test';
import { NextRequest } from 'next/server';
import { GET as googleCallbackGet } from '@/app/api/auth/google/callback/route';
import { POST as exchangeCodePost } from '@/app/api/auth/exchange-code/route';
import { POST as googleLoginPost } from '@/app/api/auth/google-login/route';
import { POST as setSessionPost } from '@/app/api/auth/set-session/route';
import { createJwtToken } from '@/lib/auth-jwt';
import {
  authorizeComplaintEvidenceUpload,
  evidenceUploadSchema,
  isSafeEvidenceImageUrl,
} from '@/lib/evidence-auth';

test.describe('Phase 1 Security Hardening', () => {
  test('GET /api/auth/google/callback fails closed when oauth_state cookie is missing or mismatched', async () => {
    const missingCookieRes = await googleCallbackGet(
      new NextRequest('http://localhost:3000/api/auth/google/callback?code=fake&state=abc'),
    );
    expect(missingCookieRes.status).toBe(307);
    expect(missingCookieRes.headers.get('location')).toContain('error=csrf_detected');

    const missingStateReq = new NextRequest(
      'http://localhost:3000/api/auth/google/callback?code=fake',
      { headers: { Cookie: 'oauth_state=expected-state' } },
    );
    const missingStateRes = await googleCallbackGet(missingStateReq);
    expect(missingStateRes.status).toBe(307);
    expect(missingStateRes.headers.get('location')).toContain('error=csrf_detected');

    const mismatchReq = new NextRequest(
      'http://localhost:3000/api/auth/google/callback?code=fake&state=wrong-state',
      { headers: { Cookie: 'oauth_state=expected-state' } },
    );
    const mismatchRes = await googleCallbackGet(mismatchReq);
    expect(mismatchRes.status).toBe(307);
    expect(mismatchRes.headers.get('location')).toContain('error=csrf_detected');
  });

  test('POST /api/auth/exchange-code fails closed with 410 and sets no cookies', async () => {
    const res = await exchangeCodePost();
    expect(res.status).toBe(410);
    expect(res.cookies.get('ic_access_token')).toBeUndefined();
    expect(res.cookies.get('ic_refresh_token')).toBeUndefined();
  });

  test('POST /api/auth/google-login rejects unverified email payloads without idToken and forged tokens', async () => {
    const spoofReq = new NextRequest('http://localhost:3000/api/auth/google-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@smartcity.gov.in',
        name: 'Spoofed Super Admin',
        email_verified: true,
      }),
    });
    const spoofRes = await googleLoginPost(spoofReq);
    expect(spoofRes.status).toBe(401);
    expect(spoofRes.cookies.get('ic_access_token')).toBeUndefined();

    const prevClientId = process.env.GOOGLE_CLIENT_ID;
    process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
    try {
      const forgedReq = new NextRequest('http://localhost:3000/api/auth/google-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'not.a.valid-google-jwt' }),
      });
      const forgedRes = await googleLoginPost(forgedReq);
      expect(forgedRes.status).toBe(401);
      expect(forgedRes.cookies.get('ic_access_token')).toBeUndefined();
    } finally {
      if (prevClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = prevClientId;
    }
  });

  test('POST /api/auth/set-session rejects unsigned/forged/mismatched tokens and accepts valid matching pair', async () => {
    const missingRes = await setSessionPost(
      new NextRequest('http://localhost:3000/api/auth/set-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: 'only-one' }),
      }),
    );
    expect(missingRes.status).toBe(400);

    const mockSigRes = await setSessionPost(
      new NextRequest('http://localhost:3000/api/auth/set-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accessToken: 'eyJ.eyJzdWIiOiJhIn0.signature',
          refreshToken: 'eyJ.eyJzdWIiOiJhIiwidHlwZSI6InJlZnJlc2gifQ.signature',
        }),
      }),
    );
    expect(mockSigRes.status).toBe(401);

    const userAToken = await createJwtToken({ sub: 'user-a', role: 'CITIZEN' }, '15m');
    const userBRefresh = await createJwtToken(
      { sub: 'user-b', role: 'CITIZEN', type: 'refresh' },
      '1h',
    );
    const mismatchRes = await setSessionPost(
      new NextRequest('http://localhost:3000/api/auth/set-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: userAToken, refreshToken: userBRefresh }),
      }),
    );
    expect(mismatchRes.status).toBe(401);

    const wrongTypeRes = await setSessionPost(
      new NextRequest('http://localhost:3000/api/auth/set-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: userAToken, refreshToken: userAToken }),
      }),
    );
    expect(wrongTypeRes.status).toBe(401);

    const validRefresh = await createJwtToken(
      { sub: 'user-a', role: 'CITIZEN', type: 'refresh' },
      '1h',
    );
    const validRes = await setSessionPost(
      new NextRequest('http://localhost:3000/api/auth/set-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: userAToken, refreshToken: validRefresh }),
      }),
    );
    expect(validRes.status).toBe(200);
    const accessCookie = validRes.cookies.get('ic_access_token');
    expect(accessCookie?.httpOnly).toBe(true);
    expect(accessCookie?.maxAge).toBeGreaterThan(0);
    expect(accessCookie?.maxAge).toBeLessThanOrEqual(900);
  });

  test('evidence authorization enforces citizen ownership, stage limits, staff scope, and safe image URLs', () => {
    const complaint = {
      id: 'cmp-1',
      citizenId: 'cit-owner',
      departmentId: 'dept-roads',
      municipalityId: 'mun-1',
      assignedFieldWorkerId: 'fw-1',
      assignment: { departmentOfficerId: 'off-1' },
    };

    // Citizen ownership & stage checks
    expect(
      authorizeComplaintEvidenceUpload(
        { id: 'cit-owner', role: 'CITIZEN' },
        complaint,
        'BEFORE',
      ).allowed,
    ).toBe(true);
    expect(
      authorizeComplaintEvidenceUpload(
        { id: 'cit-attacker', role: 'CITIZEN' },
        complaint,
        'BEFORE',
      ).allowed,
    ).toBe(false);
    expect(
      authorizeComplaintEvidenceUpload(
        { id: 'cit-owner', role: 'CITIZEN' },
        complaint,
        'AFTER',
      ).allowed,
    ).toBe(false);

    // Staff scoping checks
    expect(
      authorizeComplaintEvidenceUpload(
        { id: 'off-1', role: 'DEPARTMENT_OFFICER', isAuthorized: true },
        complaint,
        'DURING',
      ).allowed,
    ).toBe(true);
    expect(
      authorizeComplaintEvidenceUpload(
        { id: 'off-other', role: 'DEPARTMENT_OFFICER', isAuthorized: true },
        complaint,
        'DURING',
      ).allowed,
    ).toBe(false);
    expect(
      authorizeComplaintEvidenceUpload(
        { id: 'head-1', role: 'DEPARTMENT_HEAD', departmentId: 'dept-roads', isAuthorized: true },
        complaint,
        'AFTER',
      ).allowed,
    ).toBe(true);
    expect(
      authorizeComplaintEvidenceUpload(
        { id: 'head-2', role: 'DEPARTMENT_HEAD', departmentId: 'dept-water', isAuthorized: true },
        complaint,
        'AFTER',
      ).allowed,
    ).toBe(false);
    expect(
      authorizeComplaintEvidenceUpload(
        { id: 'fw-other', role: 'FIELD_WORKER', isAuthorized: true },
        complaint,
        'AFTER',
      ).allowed,
    ).toBe(false);
    expect(
      authorizeComplaintEvidenceUpload(
        { id: 'cit-owner', role: 'CITIZEN', isSuspended: true },
        complaint,
        'BEFORE',
      ).allowed,
    ).toBe(false);

    // URL scheme validation
    expect(isSafeEvidenceImageUrl('https://cdn.example.com/photo.jpg')).toBe(true);
    expect(isSafeEvidenceImageUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
    expect(isSafeEvidenceImageUrl('/uploads/photo.png')).toBe(true);
    expect(isSafeEvidenceImageUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeEvidenceImageUrl('data:text/html;base64,PHNjcmlwdD4=')).toBe(false);
    expect(isSafeEvidenceImageUrl('//evil.example/a.png')).toBe(false);
    expect(
      evidenceUploadSchema.safeParse({ imageUrl: 'javascript:alert(1)', stage: 'BEFORE' }).success,
    ).toBe(false);
  });
});

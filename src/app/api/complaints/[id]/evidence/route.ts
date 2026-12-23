import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { verifyJwtToken } from '@/lib/auth-jwt';
import { addEvidenceToComplaint } from '@/lib/complaints-store';
import {
  authorizeComplaintEvidenceUpload,
  evidenceUploadSchema,
} from '@/lib/evidence-auth';
import prisma from '@/lib/prisma';
import { checkRateLimit, rateLimitErrorResponse } from '@/lib/rate-limit';
import { validateComplaintIdParam } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const cookieStore = cookies();
    const token = cookieStore.get('ic_access_token')?.value;
    if (!token) {
      return NextResponse.json(
        { statusCode: 401, message: 'Authentication required.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const payload = await verifyJwtToken(token);
    if (!payload || (payload.exp && payload.exp * 1000 < Date.now()) || !payload.sub) {
      return NextResponse.json(
        { statusCode: 401, message: 'Session expired. Please sign in again.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const dbUser = await prisma.user.findUnique({
      where: { id: String(payload.sub) },
      select: {
        id: true,
        name: true,
        role: true,
        departmentId: true,
        municipalityId: true,
        isAuthorized: true,
        isSuspended: true,
        deletedAt: true,
      },
    });

    if (!dbUser || !dbUser.role) {
      return NextResponse.json(
        { statusCode: 401, message: 'User account not found.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const rateLimitResult = await checkRateLimit(request, 'upload', dbUser.id);
    if (!rateLimitResult.success) {
      return rateLimitErrorResponse(rateLimitResult);
    }

    const idValidation = validateComplaintIdParam(params?.id);
    if (!idValidation.success || !idValidation.data) {
      return NextResponse.json(
        { statusCode: 400, message: idValidation.error || 'Invalid complaint ID.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = evidenceUploadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          statusCode: 400,
          message: parsed.error.issues[0]?.message || 'Invalid evidence upload payload.',
        },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const complaint = await prisma.complaint.findUnique({
      where: { id: idValidation.data },
      select: {
        id: true,
        citizenId: true,
        departmentId: true,
        municipalityId: true,
        assignedFieldWorkerId: true,
        assignment: { select: { departmentOfficerId: true } },
      },
    });

    if (!complaint) {
      return NextResponse.json(
        { statusCode: 404, message: 'Complaint not found.' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const decision = authorizeComplaintEvidenceUpload(
      {
        id: dbUser.id,
        name: dbUser.name,
        role: dbUser.role,
        departmentId: dbUser.departmentId,
        municipalityId: dbUser.municipalityId,
        isAuthorized: dbUser.isAuthorized,
        isSuspended: dbUser.isSuspended,
        deletedAt: dbUser.deletedAt,
      },
      complaint,
      parsed.data.stage,
    );

    if (!decision.allowed) {
      return NextResponse.json(
        { statusCode: decision.statusCode, message: decision.reason },
        { status: decision.statusCode, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const evidence = await addEvidenceToComplaint(complaint.id, {
      imageUrl: parsed.data.imageUrl,
      stage: parsed.data.stage,
      uploadedByUserId: dbUser.id,
      uploadedByName: dbUser.name,
      notes: parsed.data.notes,
    });

    if (!evidence) {
      return NextResponse.json(
        { statusCode: 404, message: 'Complaint not found.' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    return NextResponse.json(
      { success: true, evidence },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return NextResponse.json(
      { statusCode: 500, message: 'Internal server error.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

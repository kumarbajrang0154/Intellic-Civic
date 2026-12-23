import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/admin-auth';
import { captureException } from '@/lib/error-monitoring';
import prisma from '@/lib/prisma';
import { checkRateLimit, rateLimitErrorResponse } from '@/lib/rate-limit';
import {
  getOptimizedRoutePlanForWorker,
  staffRouteQuerySchema,
} from '@/services/route-planning-service';

export const dynamic = 'force-dynamic';
export const maxDuration = 25;

const STAFF_ROUTE_ROLES = ['SUPER_ADMIN', 'ADMIN', 'DEPARTMENT_HEAD', 'DEPARTMENT_OFFICER'] as const;

export async function GET(request: NextRequest) {
  try {
    const auth = await requireStaff([...STAFF_ROUTE_ROLES]);
    if (!auth.authorized) return auth.response;

    const rateLimit = await checkRateLimit(request, 'general', auth.user.id);
    if (!rateLimit.success) return rateLimitErrorResponse(rateLimit);

    const { searchParams } = new URL(request.url);
    const parsed = staffRouteQuerySchema.safeParse({
      workerId: searchParams.get('workerId') ?? undefined,
      startLat: searchParams.get('startLat') ?? undefined,
      startLng: searchParams.get('startLng') ?? undefined,
      mode: searchParams.get('mode') ?? undefined,
      returnToOrigin: searchParams.get('returnToOrigin') ?? undefined,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid route query parameters.' },
        { status: 400 },
      );
    }

    const workerWhere: any = {
      role: 'FIELD_WORKER',
      isAuthorized: true,
      isSuspended: false,
      deletedAt: null,
    };
    if (auth.user.role !== 'SUPER_ADMIN' && auth.user.municipalityId) {
      workerWhere.municipalityId = auth.user.municipalityId;
    }
    if (auth.user.role === 'DEPARTMENT_HEAD' || auth.user.role === 'DEPARTMENT_OFFICER') {
      if (auth.user.departmentId) workerWhere.departmentId = auth.user.departmentId;
    }
    if (auth.user.role === 'DEPARTMENT_OFFICER') {
      workerWhere.assignedOfficerId = auth.user.id;
    }

    const workers = await prisma.user.findMany({
      where: workerWhere,
      select: {
        id: true,
        name: true,
        department: { select: { name: true } },
        _count: {
          select: {
            fieldWorkerAssignments: {
              where: { status: { in: ['ASSIGNED', 'IN_PROGRESS'] } },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
      take: 100,
    });

    const formattedWorkers = workers.map((w) => ({
      id: w.id,
      name: w.name,
      departmentName: w.department?.name ?? 'Unassigned',
      activeTaskCount: w._count.fieldWorkerAssignments,
    }));

    const selectedWorkerId =
      parsed.data.workerId && formattedWorkers.some((w) => w.id === parsed.data.workerId)
        ? parsed.data.workerId
        : parsed.data.workerId
        ? null
        : formattedWorkers[0]?.id ?? null;

    if (parsed.data.workerId && !selectedWorkerId) {
      return NextResponse.json(
        { error: 'Forbidden or worker not found in your scope.' },
        { status: 403 },
      );
    }

    const route = selectedWorkerId
      ? await getOptimizedRoutePlanForWorker(selectedWorkerId, {
          startLat: parsed.data.startLat,
          startLng: parsed.data.startLng,
          mode: parsed.data.mode,
          returnToOrigin: parsed.data.returnToOrigin,
        })
      : null;

    return NextResponse.json(
      {
        success: true,
        selectedWorkerId,
        workers: formattedWorkers,
        route,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    captureException(error, { route: 'GET /api/admin/routes/worker-plan' });
    return NextResponse.json(
      { error: 'Failed to generate staff worker route plan.' },
      { status: 500 },
    );
  }
}

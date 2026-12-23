'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

interface AllocationRecommendation {
  complaintId: string;
  ticketId: string;
  title: string;
  priority: string;
  priorityWeight: number;
  categoryName?: string | null;
  ward?: string | null;
  workerId: string;
  workerName: string;
  workerRole: string;
  currentLoad: number;
  projectedLoad: number;
  distanceKm: number | null;
  estimatedHours: number;
  clusterGroupId: string | null;
  reasons: string[];
  applied: boolean;
  appliedAt?: string | null;
}

interface WorkerSummary {
  workerId: string;
  workerName: string;
  role: string;
  isAvailable: boolean;
  existingLoad: number;
  addedTasks: number;
  projectedLoad: number;
  capacity: number;
  utilizationPct: number;
}

interface UnassignedTask {
  complaintId: string;
  ticketId: string;
  priority: string;
  categoryName?: string | null;
  reason: string;
}

interface AllocationPlan {
  id: string;
  planKey: string;
  solverBackend: string;
  modelVersion: string;
  status: 'PROPOSED' | 'PARTIALLY_APPLIED' | 'APPLIED' | 'DISCARDED';
  feasible: boolean;
  workerCount: number;
  taskCount: number;
  assignedCount: number;
  unassignedCount: number;
  maxTasksPerWorker: number;
  baselineSpread: number;
  optimizedSpread: number;
  baselineTotalDistKm: number;
  optimizedTotalDistKm: number;
  baselineEstHours: number;
  optimizedEstHours: number;
  recommendations: AllocationRecommendation[];
  workerSummary: WorkerSummary[];
  unassignedTasks: UnassignedTask[];
  inferenceMs: number | null;
  createdAt: string;
}

interface RecentPlanItem {
  id: string;
  planKey: string;
  status: string;
  solverBackend: string;
  assignedCount: number;
  unassignedCount: number;
  optimizedSpread: number;
  baselineSpread: number;
  createdAt: string;
}

const PRIO_BADGE: Record<string, string> = {
  CRITICAL: 'bg-rose-100 text-rose-800 border-rose-200',
  HIGH: 'bg-orange-100 text-orange-800 border-orange-200',
  MEDIUM: 'bg-amber-100 text-amber-800 border-amber-200',
  LOW: 'bg-emerald-100 text-emerald-800 border-emerald-200',
};

const PLAN_STATUS_BADGE: Record<string, string> = {
  PROPOSED: 'bg-blue-100 text-blue-800 border-blue-200',
  PARTIALLY_APPLIED: 'bg-amber-100 text-amber-800 border-amber-200',
  APPLIED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  DISCARDED: 'bg-slate-100 text-slate-600 border-slate-300',
};

interface ResourceAllocationDashboardProps {
  detailBasePath?: string;
}

export function ResourceAllocationDashboard({
  detailBasePath = '/admin/complaints',
}: ResourceAllocationDashboardProps) {
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedDeptId, setSelectedDeptId] = useState<string>('');
  const [maxTasksPerWorker, setMaxTasksPerWorker] = useState<number>(6);
  const [maxTasks, setMaxTasks] = useState<number>(40);

  const [poolSummary, setPoolSummary] = useState<{ unassignedCount: number; activeWorkerCount: number }>({
    unassignedCount: 0,
    activeWorkerCount: 0,
  });
  const [scopeInfo, setScopeInfo] = useState<{
    departmentLocked: boolean;
    officerWorkerScoped: boolean;
  }>({ departmentLocked: false, officerWorkerScoped: false });
  const [plan, setPlan] = useState<AllocationPlan | null>(null);
  const [recentPlans, setRecentPlans] = useState<RecentPlanItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const syncSelection = useCallback((nextPlan: AllocationPlan | null) => {
    if (!nextPlan) {
      setSelectedIds(new Set());
      return;
    }
    const pending = nextPlan.recommendations
      .filter((r) => !r.applied)
      .map((r) => r.complaintId);
    setSelectedIds(new Set(pending));
  }, []);

  const loadWorkspace = useCallback(
    async (deptId = selectedDeptId) => {
      setLoading(true);
      setError(null);
      try {
        const qs = deptId ? `?departmentId=${encodeURIComponent(deptId)}` : '';
        const res = await fetch(`/api/admin/allocation${qs}`, {
          headers: { 'x-handled-inline': 'true' },
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(json.error || json.message || 'Unable to load resource allocation workspace.');
          return;
        }
        setPoolSummary(json.poolSummary || { unassignedCount: 0, activeWorkerCount: 0 });
        setScopeInfo({
          departmentLocked: Boolean(json.scope?.departmentLocked),
          officerWorkerScoped: Boolean(json.scope?.officerWorkerScoped),
        });
        if (Array.isArray(json.departments)) setDepartments(json.departments);
        setPlan(json.latestPlan || null);
        syncSelection(json.latestPlan || null);
        setRecentPlans(Array.isArray(json.recentPlans) ? json.recentPlans : []);
      } catch {
        setError('Network error loading resource allocation workspace.');
      } finally {
        setLoading(false);
      }
    },
    [selectedDeptId, syncSelection],
  );

  useEffect(() => {
    loadWorkspace(selectedDeptId);
  }, [selectedDeptId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleGeneratePlan() {
    setGenerating(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/allocation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-handled-inline': 'true' },
        body: JSON.stringify({
          ...(selectedDeptId ? { departmentId: selectedDeptId } : {}),
          maxTasksPerWorker,
          maxTasks,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || 'Failed to compute allocation plan.');
        return;
      }
      setPlan(json.plan);
      syncSelection(json.plan);
      toast.success(
        `Plan ${json.plan.planKey} ready (${json.plan.assignedCount} recommended, ${json.plan.unassignedCount} unassigned). Review before applying.`,
      );
      loadWorkspace(selectedDeptId);
    } catch {
      toast.error('Failed to contact optimization endpoint.');
    } finally {
      setGenerating(false);
    }
  }

  async function handleApplySelected() {
    if (!plan || selectedIds.size === 0) return;
    setApplying(true);
    try {
      const res = await fetch('/api/admin/allocation', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-handled-inline': 'true' },
        body: JSON.stringify({
          planId: plan.id,
          selectedComplaintIds: Array.from(selectedIds),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || 'Failed to apply approved assignments.');
        return;
      }
      setPlan(json.plan);
      syncSelection(json.plan);
      if (json.failures?.length > 0) {
        toast.warning(`Applied ${json.appliedNow}; ${json.failures.length} failed.`);
      } else {
        toast.success(`Approved & assigned ${json.appliedNow} task(s).`);
      }
    } catch {
      toast.error('Network error applying assignments.');
    } finally {
      setApplying(false);
    }
  }

  async function handleDiscardPlan() {
    if (!plan) return;
    setApplying(true);
    try {
      const res = await fetch('/api/admin/allocation', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-handled-inline': 'true' },
        body: JSON.stringify({ planId: plan.id, discard: true }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || 'Failed to discard plan.');
        return;
      }
      setPlan(json.plan);
      syncSelection(null);
      toast.success('Allocation plan discarded.');
    } catch {
      toast.error('Network error discarding plan.');
    } finally {
      setApplying(false);
    }
  }

  function toggleRow(complaintId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(complaintId)) next.delete(complaintId);
      else next.add(complaintId);
      return next;
    });
  }

  const pendingRecs = plan?.recommendations.filter((r) => !r.applied) ?? [];
  const canApply = Boolean(plan && plan.status !== 'DISCARDED' && pendingRecs.length > 0 && selectedIds.size > 0);
  const spreadGain = plan ? plan.baselineSpread - plan.optimizedSpread : 0;
  const distGainPct =
    plan && plan.baselineTotalDistKm > 0
      ? Math.round(((plan.baselineTotalDistKm - plan.optimizedTotalDistKm) / plan.baselineTotalDistKm) * 100)
      : 0;

  return (
    <div className="space-y-5">
      {/* Human-in-the-Loop Governance Notice */}
      <div className="rounded-xl border border-[#3468A1]/30 bg-[#F2EFE6] px-4 py-3 text-xs text-[#131E20] flex items-start gap-2.5">
        <ShieldCheck className="h-4 w-4 text-[#3468A1] shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <div className="font-semibold flex flex-wrap items-center gap-2">
            <span>Human-in-the-Loop Resource Optimization</span>
            {scopeInfo.departmentLocked && (
              <Badge variant="outline" className="bg-white text-[10px]">
                Department Scoped
              </Badge>
            )}
            {scopeInfo.officerWorkerScoped && (
              <Badge variant="outline" className="bg-white text-[10px]">
                Assigned Field Workers Only
              </Badge>
            )}
          </div>
          <p className="text-slate-700 leading-snug">
            Google OR-Tools CP-SAT proposes load-balanced, priority-aware assignments only. No complaint is assigned until an authorized officer reviews and clicks <strong>Apply Selected</strong>. Distances and completion hours are heuristic estimates without live traffic data.
          </p>
        </div>
      </div>

      {/* Controls */}
      <Card className="border-[#E5E2D9] bg-white shadow-xs">
        <CardContent className="p-4 flex flex-wrap items-end gap-3">
          {departments.length > 0 && (
            <label className="space-y-1 text-xs min-w-[180px]">
              <span className="font-medium text-slate-600 block">Department Scope</span>
              <select
                aria-label="Department scope"
                value={selectedDeptId}
                onChange={(e) => setSelectedDeptId(e.target.value)}
                className="h-9 w-full rounded-md border border-[#E5E2D9] bg-[#F9F8F6] px-2.5 text-xs font-medium text-[#131E20]"
              >
                <option value="">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-600 block">Max Tasks / Worker</span>
            <select
              aria-label="Max tasks per worker"
              value={maxTasksPerWorker}
              onChange={(e) => setMaxTasksPerWorker(Number(e.target.value))}
              className="h-9 rounded-md border border-[#E5E2D9] bg-[#F9F8F6] px-2.5 text-xs font-medium text-[#131E20]"
            >
              {[3, 4, 6, 8, 10, 12].map((cap) => (
                <option key={cap} value={cap}>
                  {cap} open max
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-slate-600 block">Queue Batch Size</span>
            <select
              aria-label="Queue batch size"
              value={maxTasks}
              onChange={(e) => setMaxTasks(Number(e.target.value))}
              className="h-9 rounded-md border border-[#E5E2D9] bg-[#F9F8F6] px-2.5 text-xs font-medium text-[#131E20]"
            >
              {[10, 20, 40, 60].map((n) => (
                <option key={n} value={n}>
                  Up to {n} tickets
                </option>
              ))}
            </select>
          </label>

          <div className="text-xs text-slate-600 px-2 py-1 rounded border border-[#E5E2D9] bg-[#F9F8F6]">
            Pool: <strong>{poolSummary.unassignedCount}</strong> unassigned ·{' '}
            <strong>{poolSummary.activeWorkerCount}</strong> active workers
          </div>

          <div className="flex flex-wrap items-center gap-2 ml-auto">
            <Button
              type="button"
              size="sm"
              onClick={handleGeneratePlan}
              disabled={generating || loading}
              className="h-9 text-xs gap-1.5 bg-[#3468A1] hover:bg-[#2a5483] text-white"
            >
              {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              {generating ? 'Optimizing...' : 'Generate Optimal Plan'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!plan ? (
        <Card className="border-dashed border-[#E5E2D9] bg-[#F9F8F6]">
          <CardContent className="p-8 text-center space-y-2 text-xs text-slate-600">
            <GitBranch className="h-7 w-7 mx-auto text-[#3468A1]" />
            <div className="font-semibold text-[#131E20] text-sm">No Allocation Plan Generated Yet</div>
            <p className="max-w-md mx-auto">
              Click <strong>Generate Optimal Plan</strong> to optimize assignments across active field workers while enforcing department, availability, and capacity limits.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Baseline vs OR-Tools KPI Comparison */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Card className="border-[#E5E2D9] bg-white">
              <CardContent className="p-3.5">
                <span className="text-[11px] text-slate-500 block">Plan Status</span>
                <div className="mt-1 flex items-center gap-1.5">
                  <Badge className={`border text-[10px] ${PLAN_STATUS_BADGE[plan.status] || PLAN_STATUS_BADGE.PROPOSED}`}>
                    {plan.status.replace(/_/g, ' ')}
                  </Badge>
                </div>
                <span className="text-[10px] font-mono text-slate-500 block mt-1">{plan.solverBackend}</span>
              </CardContent>
            </Card>
            <Card className="border-[#E5E2D9] bg-white">
              <CardContent className="p-3.5">
                <span className="text-[11px] text-slate-500 block">Load Spread (Max−Min)</span>
                <strong className="text-xl font-bold text-[#131E20] tabular-nums">
                  {plan.baselineSpread} → {plan.optimizedSpread}
                </strong>
                <span className="text-[10px] text-emerald-700 block">
                  {spreadGain > 0 ? `-${spreadGain} improved balance` : 'balanced within cap'}
                </span>
              </CardContent>
            </Card>
            <Card className="border-[#E5E2D9] bg-white">
              <CardContent className="p-3.5">
                <span className="text-[11px] text-slate-500 block">Est. Travel Distance</span>
                <strong className="text-xl font-bold text-[#3468A1] tabular-nums">
                  {plan.optimizedTotalDistKm.toFixed(1)} km
                </strong>
                <span className="text-[10px] text-slate-500 block">
                  vs {plan.baselineTotalDistKm.toFixed(1)} km FIFO ({distGainPct >= 0 ? `-${distGainPct}%` : `+${Math.abs(distGainPct)}%`})
                </span>
              </CardContent>
            </Card>
            <Card className="border-[#E5E2D9] bg-white">
              <CardContent className="p-3.5">
                <span className="text-[11px] text-slate-500 block">Est. Completion Window</span>
                <strong className="text-xl font-bold text-[#0D6E6E] tabular-nums">
                  {plan.optimizedEstHours.toFixed(1)}h
                </strong>
                <span className="text-[10px] text-slate-500 block">
                  vs {plan.baselineEstHours.toFixed(1)}h FIFO (no live traffic)
                </span>
              </CardContent>
            </Card>
            <Card className="border-[#E5E2D9] bg-white col-span-2 lg:col-span-1">
              <CardContent className="p-3.5">
                <span className="text-[11px] text-slate-500 block">Feasibility</span>
                <strong className={`text-xl font-bold tabular-nums ${plan.feasible ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {plan.assignedCount} / {plan.taskCount}
                </strong>
                <span className="text-[10px] text-slate-500 block">
                  {plan.unassignedCount === 0 ? 'All tasks feasible' : `${plan.unassignedCount} unassigned (cap/dept)`}
                </span>
              </CardContent>
            </Card>
          </div>

          {/* Worker Load Balance Visualization */}
          {plan.workerSummary.length > 0 && (
            <Card className="border-[#E5E2D9] bg-white shadow-xs">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold flex items-center gap-2 text-[#131E20]">
                  <Users className="h-4 w-4 text-[#3468A1]" />
                  Projected Field Worker Workload Balance (Cap: {plan.maxTasksPerWorker})
                </CardTitle>
                <CardDescription className="text-xs">
                  Slate = existing open load · Teal = proposed additions under plan {plan.planKey}.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-4 pt-2 space-y-2.5">
                {plan.workerSummary.map((w) => {
                  const exPct = Math.min(100, (w.existingLoad / w.capacity) * 100);
                  const addPct = Math.min(100 - exPct, (w.addedTasks / w.capacity) * 100);
                  return (
                    <div key={w.workerId} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#131E20]">
                          {w.workerName}
                          {!w.isAvailable && (
                            <span className="ml-1.5 text-[10px] text-rose-600 font-normal">(Unavailable)</span>
                          )}
                        </span>
                        <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                          {w.existingLoad} + {w.addedTasks} = <strong>{w.projectedLoad}</strong>/{w.capacity} ({w.utilizationPct}%)
                        </span>
                      </div>
                      <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden flex">
                        <div className="h-full bg-slate-500" style={{ width: `${exPct}%` }} />
                        <div className="h-full bg-[#0D6E6E]" style={{ width: `${addPct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}

          {/* Officer Review & Approval Table */}
          <Card className="border-[#E5E2D9] bg-white shadow-xs overflow-hidden">
            <CardHeader className="pb-3 border-b border-slate-100 flex flex-row flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-bold text-[#131E20]">
                  Recommended Assignment Plan ({plan.recommendations.length})
                </CardTitle>
                <CardDescription className="text-xs">
                  Check the assignments you approve and click Apply Selected.
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                {plan.status !== 'DISCARDED' && plan.status !== 'APPLIED' && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleDiscardPlan}
                    disabled={applying}
                    className="h-8 text-xs gap-1 border-rose-200 text-rose-700 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Discard Plan
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  onClick={handleApplySelected}
                  disabled={!canApply || applying}
                  className="h-8 text-xs gap-1.5 bg-[#131E20] hover:bg-slate-800 text-white"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {applying ? 'Applying...' : `Apply Selected (${selectedIds.size})`}
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {plan.recommendations.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  No feasible assignments generated in this run.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E5E2D9] bg-[#F9F8F6] text-slate-600">
                        <th className="py-2.5 pl-4 pr-2 w-8">Approve</th>
                        <th className="py-2.5 px-2">Ticket</th>
                        <th className="py-2.5 px-2">Priority</th>
                        <th className="py-2.5 px-2">Recommended Worker</th>
                        <th className="py-2.5 px-2 text-right">Load</th>
                        <th className="py-2.5 px-2 text-right">Est. Dist / Hrs</th>
                        <th className="py-2.5 pl-2 pr-4">Reasons</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F2EFE6]">
                      {plan.recommendations.map((rec) => (
                        <tr key={rec.complaintId} className={rec.applied ? 'bg-emerald-50/40' : 'hover:bg-[#F9F8F6]'}>
                          <td className="py-2.5 pl-4 pr-2">
                            {rec.applied ? (
                              <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 border text-[9px]">
                                Applied
                              </Badge>
                            ) : (
                              <input
                                type="checkbox"
                                aria-label={`Approve ${rec.ticketId}`}
                                checked={selectedIds.has(rec.complaintId)}
                                onChange={() => toggleRow(rec.complaintId)}
                                disabled={plan.status === 'DISCARDED'}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-[#3468A1]"
                              />
                            )}
                          </td>
                          <td className="py-2.5 px-2">
                            <Link
                              href={`${detailBasePath}/${rec.complaintId}`}
                              className="font-mono font-bold text-[#3468A1] hover:underline"
                            >
                              {rec.ticketId}
                            </Link>
                            <div className="text-[11px] text-slate-600 truncate max-w-[190px]">{rec.title}</div>
                          </td>
                          <td className="py-2.5 px-2">
                            <Badge className={`border text-[9px] ${PRIO_BADGE[rec.priority] || PRIO_BADGE.MEDIUM}`}>
                              {rec.priority}
                            </Badge>
                            {rec.clusterGroupId && (
                              <Badge variant="outline" className="ml-1 text-[9px] bg-white">
                                {rec.clusterGroupId}
                              </Badge>
                            )}
                          </td>
                          <td className="py-2.5 px-2 font-semibold text-[#131E20]">{rec.workerName}</td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                            {rec.currentLoad} → <strong>{rec.projectedLoad}</strong>
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono text-[11px] tabular-nums">
                            {rec.distanceKm !== null ? `${rec.distanceKm.toFixed(2)} km` : 'N/A'} · {rec.estimatedHours}h
                          </td>
                          <td className="py-2.5 pl-2 pr-4 text-[11px] text-slate-600 max-w-[260px]">
                            {rec.reasons.join(' ')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Infeasible / Unassigned Tasks */}
          {plan.unassignedTasks.length > 0 && (
            <Card className="border-amber-200 bg-amber-50/50">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold text-amber-900 flex items-center gap-2">
                  <Info className="h-4 w-4" />
                  Unassigned / Capacity-Constrained Tasks ({plan.unassignedTasks.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0 space-y-1.5 text-xs">
                {plan.unassignedTasks.map((u) => (
                  <div
                    key={u.complaintId}
                    className="rounded border border-amber-200 bg-white px-3 py-1.5 flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="font-mono font-bold text-[#131E20]">{u.ticketId}</span>
                    <Badge className={`border text-[9px] ${PRIO_BADGE[u.priority] || PRIO_BADGE.MEDIUM}`}>
                      {u.priority}
                    </Badge>
                    <span className="text-slate-600 flex-1">{u.reason}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </>
      )}

      {/* Recent Plan Archive */}
      {recentPlans.length > 0 && (
        <Card className="border-[#E5E2D9] bg-white shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold text-[#131E20]">Recent Allocation Plan History</CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-1 overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E5E2D9] text-slate-500">
                  <th className="py-1.5 pr-3">Plan Key</th>
                  <th className="py-1.5 px-2">Status</th>
                  <th className="py-1.5 px-2">Solver</th>
                  <th className="py-1.5 px-2 text-right">Assigned</th>
                  <th className="py-1.5 px-2 text-right">Spread</th>
                  <th className="py-1.5 pl-2">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2EFE6]">
                {recentPlans.map((rp) => (
                  <tr key={rp.id}>
                    <td className="py-1.5 pr-3 font-mono text-[11px]">{rp.planKey}</td>
                    <td className="py-1.5 px-2">
                      <Badge className={`border text-[9px] ${PLAN_STATUS_BADGE[rp.status] || PLAN_STATUS_BADGE.PROPOSED}`}>
                        {rp.status.replace(/_/g, ' ')}
                      </Badge>
                    </td>
                    <td className="py-1.5 px-2 font-mono text-[10px] text-slate-500">{rp.solverBackend}</td>
                    <td className="py-1.5 px-2 text-right tabular-nums">
                      {rp.assignedCount} ({rp.unassignedCount} unassigned)
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums">
                      {rp.baselineSpread} → {rp.optimizedSpread}
                    </td>
                    <td className="py-1.5 pl-2 text-[10px] text-slate-500">
                      {new Date(rp.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

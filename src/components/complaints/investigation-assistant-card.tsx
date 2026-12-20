'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  ExternalLink,
  Flame,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Star,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

interface RetrievedCase {
  id: string;
  ticketId: string;
  title: string;
  status: string;
  priority?: string | null;
  categoryName?: string | null;
  departmentName?: string | null;
  ward?: string | null;
  similarityScore: number;
  distanceMeters: number | null;
  isResolved: boolean;
  resolutionNotes: string | null;
  turnaroundHours?: number | null;
  feedbackRating?: number | null;
  reopenCount: number;
}

interface PossibleCause {
  cause: string;
  confidenceTier: string;
  basis: string;
  verificationStep: string;
  confirmed: boolean;
  statusLabel: string;
}

interface ChecklistItem {
  id: string;
  category: string;
  priority: string;
  step: string;
  rationale: string;
  checked: boolean;
}

interface ResolutionRecommendation {
  source: 'HISTORICAL_CASE' | 'STANDARD_SOP';
  citedTicketId: string | null;
  similarityScore: number | null;
  text: string;
}

interface DepartmentContext {
  departmentName: string;
  openCount: number;
  resolvedCount: number;
  reopenedCount: number;
  avgTurnaroundHours: number | null;
  ward?: string | null;
}

interface InvestigationBriefData {
  id: string;
  complaintId: string;
  modelVersion: string;
  retrievalBackend: string;
  synthesisProvider: string;
  playbookKey: string;
  similarCaseCount: number;
  resolvedCaseCount: number;
  nearbyCount: number;
  inActiveHotspot: boolean;
  hotspotLabel: string | null;
  retrievedCases: RetrievedCase[];
  nearbyComplaints: RetrievedCase[];
  possibleRootCauses: PossibleCause[];
  investigationChecklist: ChecklistItem[];
  resolutionRecommendations: ResolutionRecommendation[];
  departmentContext: DepartmentContext | null;
  reviewStatus: 'PENDING_REVIEW' | 'ACCEPTED' | 'MODIFIED' | 'REJECTED';
  confirmedRootCause: string | null;
  reviewerNotes: string | null;
  helpfulnessRating: number | null;
  reviewedAt: string | null;
  inferenceMs: number | null;
  createdAt: string;
}

interface InvestigationAssistantCardProps {
  complaintId: string;
  detailBasePath?: string;
}

function reviewStatusBadge(status: string): string {
  switch (status) {
    case 'ACCEPTED':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'MODIFIED':
      return 'bg-blue-100 text-blue-800 border-blue-200';
    case 'REJECTED':
      return 'bg-rose-100 text-rose-800 border-rose-200';
    default:
      return 'bg-amber-100 text-amber-800 border-amber-200';
  }
}

export function InvestigationAssistantCard({
  complaintId,
  detailBasePath = '/admin/complaints',
}: InvestigationAssistantCardProps) {
  const [brief, setBrief] = useState<InvestigationBriefData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [generating, setGenerating] = useState<boolean>(false);
  const [savingReview, setSavingReview] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [reviewStatus, setReviewStatus] = useState<'PENDING_REVIEW' | 'ACCEPTED' | 'MODIFIED' | 'REJECTED'>('PENDING_REVIEW');
  const [confirmedRootCause, setConfirmedRootCause] = useState<string>('');
  const [reviewerNotes, setReviewerNotes] = useState<string>('');
  const [helpfulnessRating, setHelpfulnessRating] = useState<number>(0);

  const syncFormState = useCallback((next: InvestigationBriefData | null) => {
    if (!next) return;
    setReviewStatus(next.reviewStatus || 'PENDING_REVIEW');
    setConfirmedRootCause(next.confirmedRootCause || '');
    setReviewerNotes(next.reviewerNotes || '');
    setHelpfulnessRating(next.helpfulnessRating || 0);
  }, []);

  const loadBrief = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/complaints/${complaintId}/investigation`, {
        headers: { 'x-handled-inline': 'true' },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setError(err.error || err.message || 'Unable to load investigation brief.');
        return;
      }
      const data = await res.json();
      setBrief(data.brief || null);
      syncFormState(data.brief || null);
    } catch {
      setError('Network error loading investigation assistant.');
    } finally {
      setLoading(false);
    }
  }, [complaintId, syncFormState]);

  useEffect(() => {
    loadBrief();
  }, [loadBrief]);

  async function handleGenerateBrief() {
    setGenerating(true);
    setError(null);
    try {
      const res = await fetch(`/api/complaints/${complaintId}/investigation`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-handled-inline': 'true',
        },
        body: JSON.stringify({ maxCases: 6, nearbyRadiusMeters: 1500 }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || 'Failed to generate investigation brief.');
        return;
      }
      setBrief(json.brief);
      syncFormState(json.brief);
      toast.success(
        json.brief?.similarCaseCount > 0
          ? `Brief ready: ${json.brief.similarCaseCount} historical case(s) retrieved.`
          : 'Brief generated with SOP checklist (no matching history in scope).',
      );
    } catch {
      toast.error('Failed to contact investigation assistant endpoint.');
    } finally {
      setGenerating(false);
    }
  }

  async function handleToggleChecklist(itemId: string) {
    if (!brief) return;
    const nextChecklist = brief.investigationChecklist.map((item) =>
      item.id === itemId ? { ...item, checked: !item.checked } : item,
    );
    const checkedItemIds = nextChecklist.filter((i) => i.checked).map((i) => i.id);
    setBrief({ ...brief, investigationChecklist: nextChecklist });

    try {
      const res = await fetch(`/api/complaints/${complaintId}/investigation`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-handled-inline': 'true',
        },
        body: JSON.stringify({ briefId: brief.id, checkedItemIds }),
      });
      if (!res.ok) {
        toast.error('Could not save checklist progress.');
      }
    } catch {
      toast.error('Network error saving checklist state.');
    }
  }

  async function handleSaveReview() {
    if (!brief) return;
    setSavingReview(true);
    try {
      const checkedItemIds = brief.investigationChecklist.filter((i) => i.checked).map((i) => i.id);
      const res = await fetch(`/api/complaints/${complaintId}/investigation`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-handled-inline': 'true',
        },
        body: JSON.stringify({
          briefId: brief.id,
          checkedItemIds,
          reviewStatus,
          confirmedRootCause: confirmedRootCause.trim() || null,
          reviewerNotes: reviewerNotes.trim() || null,
          helpfulnessRating: helpfulnessRating > 0 ? helpfulnessRating : null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || 'Failed to save human review.');
        return;
      }
      setBrief(json.brief);
      syncFormState(json.brief);
      toast.success('Investigation review & officer decision recorded.');
    } catch {
      toast.error('Failed to save review decision.');
    } finally {
      setSavingReview(false);
    }
  }

  const completedChecklistCount = brief?.investigationChecklist.filter((i) => i.checked).length ?? 0;

  return (
    <Card className="border-[#E5E2D9] bg-white shadow-xs">
      <CardHeader className="pb-3 flex flex-row flex-wrap items-center justify-between gap-2 border-b border-slate-100">
        <div>
          <CardTitle className="text-sm font-bold flex items-center gap-2 text-[#131E20]">
            <BookOpenCheck className="h-4 w-4 text-[#3468A1]" />
            AI Investigation &amp; Decision Support Assistant
          </CardTitle>
          <CardDescription className="text-xs">
            Retrieves grounded historical cases, nearby complaints, and SOP checklists. Officers retain final decision authority.
          </CardDescription>
        </div>

        <Button
          type="button"
          size="sm"
          onClick={handleGenerateBrief}
          disabled={generating || loading}
          className="h-8 text-xs gap-1.5 bg-[#3468A1] hover:bg-[#2a5483] text-white"
        >
          {generating ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          {generating ? 'Retrieving...' : brief ? 'Refresh Brief' : 'Generate Investigation Brief'}
        </Button>
      </CardHeader>

      <CardContent className="p-4 space-y-4 text-xs">
        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800 flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {loading && !brief ? (
          <div className="text-slate-500 py-4 text-center">Loading investigation assistant...</div>
        ) : !brief ? (
          <div className="rounded-lg border border-dashed border-[#E5E2D9] bg-[#F9F8F6] p-5 text-center space-y-2">
            <Compass className="h-6 w-6 mx-auto text-[#3468A1]" />
            <div className="font-semibold text-[#131E20]">No Investigation Brief Generated Yet</div>
            <p className="text-slate-600 max-w-md mx-auto">
              Generate a grounded brief to retrieve similar resolved complaints, nearby tickets within 1.5 km, active DBSCAN hotspot context, unconfirmed possible causes, and a field inspection checklist.
            </p>
          </div>
        ) : (
          <>
            {/* Grounding Telemetry & Department Strip */}
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#E5E2D9] bg-[#F2EFE6] px-3 py-2">
              <Badge className={`border text-[10px] ${reviewStatusBadge(brief.reviewStatus)}`}>
                {brief.reviewStatus.replace(/_/g, ' ')}
              </Badge>
              <Badge variant="outline" className="text-[10px] bg-white">
                {brief.playbookKey.replace(/_/g, ' ')}
              </Badge>
              <span className="text-[#131E20] font-medium">
                {brief.similarCaseCount} similar · {brief.resolvedCaseCount} resolved with notes · {brief.nearbyCount} nearby (≤1.5 km)
              </span>
              {brief.inActiveHotspot && (
                <Badge className="bg-rose-100 text-rose-800 border-rose-200 border text-[10px] gap-1">
                  <Flame className="h-3 w-3" />
                  Hotspot: {brief.hotspotLabel || 'Active Cluster'}
                </Badge>
              )}
              <span className="ml-auto font-mono text-[10px] text-slate-600">
                {brief.retrievalBackend} · {brief.inferenceMs ?? 0}ms
              </span>
            </div>

            {brief.departmentContext && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg border border-[#E5E2D9] bg-[#F9F8F6] p-2.5 text-[11px]">
                <div>
                  <span className="text-slate-500 block">Department</span>
                  <strong className="text-[#131E20] truncate block">{brief.departmentContext.departmentName}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Open / Resolved</span>
                  <strong className="text-[#131E20] tabular-nums">
                    {brief.departmentContext.openCount} / {brief.departmentContext.resolvedCount}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Avg Turnaround</span>
                  <strong className="text-[#131E20] tabular-nums">
                    {brief.departmentContext.avgTurnaroundHours !== null
                      ? `${brief.departmentContext.avgTurnaroundHours}h`
                      : 'N/A'}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Reopened Cases</span>
                  <strong className="text-[#131E20] tabular-nums">{brief.departmentContext.reopenedCount}</strong>
                </div>
              </div>
            )}

            {/* Possible Root Causes (Explicitly UNCONFIRMED) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="font-semibold text-[#131E20] flex items-center gap-1.5">
                  <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
                  Possible Root Causes (Unconfirmed Hypotheses)
                </h4>
                <span className="text-[10px] uppercase tracking-wide font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                  Not Confirmed Until Inspected
                </span>
              </div>
              <div className="space-y-2">
                {brief.possibleRootCauses.map((cause, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg border border-amber-200/80 bg-amber-50/40 p-2.5 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#131E20]">{cause.cause}</span>
                      <Badge variant="outline" className="text-[10px] bg-white border-amber-300 text-amber-800">
                        {cause.confidenceTier} · UNCONFIRMED
                      </Badge>
                    </div>
                    <p className="text-[11px] text-slate-600">{cause.basis}</p>
                    <p className="text-[11px] text-[#3468A1]">
                      <strong>Verify by:</strong> {cause.verificationStep}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Interactive Investigation Checklist */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="font-semibold text-[#131E20] flex items-center gap-1.5">
                  <ClipboardCheck className="h-3.5 w-3.5 text-[#3468A1]" />
                  Suggested Investigation Checklist
                </h4>
                <span className="text-[11px] text-slate-600 tabular-nums">
                  {completedChecklistCount}/{brief.investigationChecklist.length} completed
                </span>
              </div>
              <div className="divide-y divide-slate-100 rounded-lg border border-[#E5E2D9] overflow-hidden">
                {brief.investigationChecklist.map((item) => (
                  <label
                    key={item.id}
                    className={`flex items-start gap-2.5 p-2.5 cursor-pointer transition-colors ${
                      item.checked ? 'bg-emerald-50/40' : 'bg-white hover:bg-[#F9F8F6]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={item.checked}
                      onChange={() => handleToggleChecklist(item.id)}
                      className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-[#3468A1] focus:ring-[#3468A1]"
                    />
                    <div className="flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`font-medium ${
                            item.checked ? 'line-through text-slate-500' : 'text-[#131E20]'
                          }`}
                        >
                          {item.step}
                        </span>
                        <Badge variant="outline" className="text-[9px] uppercase px-1.5 py-0">
                          {item.category.replace(/_/g, ' ')}
                        </Badge>
                        {item.priority === 'REQUIRED' && (
                          <span className="text-[9px] font-bold text-rose-700">REQUIRED</span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500">{item.rationale}</p>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            {/* Retrieved Historical Cases & Grounded Recommendations */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-2">
                <h4 className="font-semibold text-[#131E20]">
                  Historical Cases Retrieved ({brief.retrievedCases.length})
                </h4>
                {brief.retrievedCases.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#E5E2D9] p-3 text-[11px] text-slate-500">
                    No matching historical records exist in the database scope (zero fabricated examples).
                  </div>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {brief.retrievedCases.map((hc) => (
                      <div
                        key={hc.id}
                        className="rounded-lg border border-[#E5E2D9] bg-[#F9F8F6] p-2.5 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <Link
                            href={`${detailBasePath}/${hc.id}`}
                            className="font-mono font-bold text-[#3468A1] hover:underline inline-flex items-center gap-1"
                          >
                            {hc.ticketId}
                            <ExternalLink className="h-3 w-3" />
                          </Link>
                          <span className="text-[10px] font-semibold text-slate-600 tabular-nums">
                            {Math.round(hc.similarityScore * 100)}% match
                            {hc.distanceMeters !== null ? ` · ${Math.round(hc.distanceMeters)}m` : ''}
                          </span>
                        </div>
                        <div className="font-medium text-[#131E20] line-clamp-1">{hc.title}</div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-600">
                          <span>{hc.status}</span>
                          {hc.turnaroundHours !== null && hc.turnaroundHours !== undefined && (
                            <span>· {hc.turnaroundHours}h</span>
                          )}
                          {hc.feedbackRating && <span>· ★ {hc.feedbackRating}/5</span>}
                          {hc.reopenCount > 0 && (
                            <span className="text-rose-700 font-semibold">· Reopened ({hc.reopenCount}x)</span>
                          )}
                        </div>
                        {hc.resolutionNotes && (
                          <p className="text-[11px] text-slate-700 bg-white border border-slate-200 rounded p-1.5">
                            {hc.resolutionNotes}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <h4 className="font-semibold text-[#131E20]">
                  Resolution Recommendations ({brief.resolutionRecommendations.length})
                </h4>
                <ul className="space-y-1.5">
                  {brief.resolutionRecommendations.map((rec, idx) => (
                    <li
                      key={idx}
                      className="rounded-lg border border-[#E5E2D9] bg-white p-2 text-[11px] space-y-1"
                    >
                      <Badge
                        variant="outline"
                        className={`text-[9px] ${
                          rec.source === 'HISTORICAL_CASE'
                            ? 'border-emerald-300 text-emerald-800 bg-emerald-50'
                            : 'border-slate-300 text-slate-700 bg-slate-50'
                        }`}
                      >
                        {rec.source === 'HISTORICAL_CASE'
                          ? `GROUNDED IN ${rec.citedTicketId}`
                          : 'STANDARD SOP'}
                      </Badge>
                      <p className="text-slate-700 leading-snug">{rec.text}</p>
                    </li>
                  ))}
                </ul>

                {brief.nearbyComplaints.length > 0 && (
                  <div className="pt-2 space-y-1">
                    <h5 className="font-semibold text-[#131E20] flex items-center gap-1 text-[11px]">
                      <MapPin className="h-3 w-3 text-[#3468A1]" />
                      Nearby Related Complaints ({brief.nearbyComplaints.length})
                    </h5>
                    <div className="flex flex-wrap gap-1.5">
                      {brief.nearbyComplaints.slice(0, 5).map((nb) => (
                        <Link
                          key={nb.id}
                          href={`${detailBasePath}/${nb.id}`}
                          className="rounded border border-[#E5E2D9] bg-[#F9F8F6] px-2 py-0.5 text-[10px] font-mono text-[#3468A1] hover:underline"
                        >
                          {nb.ticketId} ({nb.distanceMeters !== null ? `${Math.round(nb.distanceMeters)}m` : nb.status})
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Human Review & Officer Decision Authority */}
            <div className="rounded-xl border border-[#3468A1]/30 bg-[#F9F8F6] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-semibold text-[#131E20] flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#3468A1]" />
                  Officer Review &amp; Confirmed Root Cause
                </h4>
                <span className="text-[10px] text-slate-600">
                  Final decision &amp; confirmed root cause remain officer-owned
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(['ACCEPTED', 'MODIFIED', 'REJECTED'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    aria-pressed={reviewStatus === st}
                    onClick={() => setReviewStatus(st)}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      reviewStatus === st
                        ? 'bg-[#3468A1] text-white border-[#3468A1]'
                        : 'bg-white text-[#131E20] border-[#E5E2D9] hover:bg-slate-100'
                    }`}
                  >
                    {st === 'ACCEPTED' ? 'Accept Brief' : st === 'MODIFIED' ? 'Modify Findings' : 'Reject Suggestions'}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-slate-700">
                    Confirmed Root Cause (Verified On-Site)
                  </span>
                  <Input
                    value={confirmedRootCause}
                    onChange={(e) => setConfirmedRootCause(e.target.value)}
                    placeholder="Enter confirmed root cause after physical inspection..."
                    className="bg-white text-xs"
                  />
                </label>

                <div className="space-y-1">
                  <span className="text-[11px] font-medium text-slate-700 block">
                    Human Reviewer Assessment (1–5)
                  </span>
                  <div className="flex items-center gap-1" role="group" aria-label="Helpfulness Rating">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        aria-label={`Rate ${star} out of 5`}
                        aria-pressed={helpfulnessRating === star}
                        onClick={() => setHelpfulnessRating(star)}
                        className="p-1 rounded hover:bg-amber-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3468A1]"
                      >
                        <Star
                          className={`h-4 w-4 ${
                            star <= helpfulnessRating
                              ? 'fill-amber-400 text-amber-500'
                              : 'text-slate-300'
                          }`}
                        />
                      </button>
                    ))}
                    {helpfulnessRating > 0 && (
                      <span className="text-[11px] text-slate-600 ml-1 tabular-nums">{helpfulnessRating}/5</span>
                    )}
                  </div>
                </div>
              </div>

              <label className="space-y-1 block">
                <span className="text-[11px] font-medium text-slate-700">Officer Review Notes</span>
                <Textarea
                  value={reviewerNotes}
                  onChange={(e) => setReviewerNotes(e.target.value)}
                  placeholder="Document deviations, constraints, or follow-up work notes..."
                  rows={2}
                  className="bg-white text-xs"
                />
              </label>

              <div className="flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  onClick={handleSaveReview}
                  disabled={savingReview}
                  className="h-8 text-xs bg-[#131E20] hover:bg-slate-800 text-white"
                >
                  {savingReview ? 'Saving...' : 'Save Review Decision'}
                </Button>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

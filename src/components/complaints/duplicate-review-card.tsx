'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  GitMerge,
  Layers,
  MapPin,
  RefreshCw,
  Clock,
  XCircle,
  ExternalLink,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export interface DuplicateCandidateItem {
  complaintId: string;
  ticketId: string;
  title: string;
  status: string;
  categoryId?: string | null;
  categoryName?: string | null;
  departmentId?: string | null;
  departmentName?: string | null;
  sameDepartment: boolean;
  categoryMatch: boolean;
  semanticScore: number;
  lexicalScore: number;
  geoScore: number | null;
  distanceMeters: number | null;
  temporalScore: number | null;
  hoursApart: number | null;
  similarityScore: number;
  reasons: string[];
  cautions: string[];
  reviewStatus: 'PENDING_REVIEW' | 'CONFIRMED_DUPLICATE' | 'LINKED_RELATED' | 'DISMISSED';
  reviewNotes?: string | null;
  reviewedAt?: string | null;
  clusterId?: string | null;
  clusterCode?: string | null;
  createdAt?: string | null;
}

export interface ClusterSummaryItem {
  id: string;
  clusterCode: string;
  title: string;
  primaryComplaintId?: string | null;
  categoryName?: string | null;
  departmentName?: string | null;
  memberCount: number;
  members: Array<{
    id: string;
    ticketId: string;
    title: string;
    status: string;
    priority: string | null;
    createdAt: string;
  }>;
}

interface DuplicateReviewCardProps {
  complaintId: string;
  canReview?: boolean;
  detailBasePath: '/admin/complaints' | '/dept-head/complaints';
  onUpdated?: () => void;
}

export function DuplicateReviewCard({
  complaintId,
  canReview = true,
  detailBasePath,
  onUpdated,
}: DuplicateReviewCardProps) {
  const [loading, setLoading] = React.useState(true);
  const [rescanning, setRescanning] = React.useState(false);
  const [submittingId, setSubmittingId] = React.useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);

  const [duplicates, setDuplicates] = React.useState<DuplicateCandidateItem[]>([]);
  const [cluster, setCluster] = React.useState<ClusterSummaryItem | null>(null);
  const [backendLabel, setBackendLabel] = React.useState<string>('');
  const [inferenceMs, setInferenceMs] = React.useState<number>(0);

  const fetchDuplicates = React.useCallback(
    async (refresh = false) => {
      if (refresh) setRescanning(true);
      else setLoading(true);
      setError(null);

      try {
        const res = await fetch(
          `/api/admin/complaints/${complaintId}/duplicates${refresh ? '?refresh=true' : ''}`,
          {
            method: refresh ? 'POST' : 'GET',
            headers: { 'x-handled-inline': 'true' },
          },
        );
        const data = await res.json();
        if (!res.ok) {
          setError(data?.error || 'Unable to inspect duplicate candidates.');
          return;
        }
        setDuplicates(Array.isArray(data.duplicates) ? data.duplicates : []);
        setCluster(data.cluster || null);
        setBackendLabel(data.semanticBackend || '');
        setInferenceMs(typeof data.inferenceMs === 'number' ? data.inferenceMs : 0);
      } catch {
        setError('Network error while checking semantic duplicates.');
      } finally {
        setLoading(false);
        setRescanning(false);
      }
    },
    [complaintId],
  );

  React.useEffect(() => {
    fetchDuplicates(false);
  }, [fetchDuplicates]);

  const handleReviewAction = async (
    matchedComplaintId: string,
    action: 'LINK_RELATED' | 'CONFIRM_DUPLICATE' | 'DISMISS',
    markTargetAsDuplicate = false,
  ) => {
    setSubmittingId(`${matchedComplaintId}-${action}`);
    try {
      const res = await fetch(`/api/admin/complaints/${complaintId}/duplicates/review`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-handled-inline': 'true',
        },
        body: JSON.stringify({
          matchedComplaintId,
          action,
          markTargetAsDuplicate,
          notes: reviewNotes.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || 'Review action failed.');
        return;
      }
      if (action === 'LINK_RELATED') {
        toast.success(
          `Complaints grouped into issue cluster ${data.clusterCode || ''}. Individual citizen reports preserved.`,
        );
      } else if (action === 'CONFIRM_DUPLICATE') {
        toast.success(
          markTargetAsDuplicate
            ? `Confirmed duplicate and linked to cluster ${data.clusterCode || ''}.`
            : `Linked to cluster ${data.clusterCode || ''}.`,
        );
      } else {
        toast.success('Candidate dismissed as separate issue.');
      }
      setReviewNotes('');
      await fetchDuplicates(false);
      onUpdated?.();
    } catch {
      toast.error('Failed to submit duplicate review decision.');
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <Card className="border border-slate-200 shadow-xs bg-white rounded-xl overflow-hidden">
      <div className="h-1 bg-indigo-500" />
      <CardHeader className="pb-3 flex flex-row items-start justify-between gap-3">
        <div className="space-y-1">
          <CardTitle className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <GitMerge className="h-4 w-4 text-indigo-600 shrink-0" />
            <span>Semantic Duplicate & Cluster Intelligence</span>
          </CardTitle>
          <CardDescription className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
            <span>Embeddings + Category + Geo + Time analysis</span>
            {backendLabel && (
              <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-mono text-slate-700">
                <Sparkles className="h-2.5 w-2.5 text-indigo-600" />
                {backendLabel}
                {inferenceMs > 0 ? ` (${inferenceMs}ms)` : ''}
              </span>
            )}
          </CardDescription>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => fetchDuplicates(true)}
          disabled={loading || rescanning}
          className="text-xs gap-1.5 shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${rescanning ? 'animate-spin' : ''}`} />
          {rescanning ? 'Scanning...' : 'Rescan'}
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        {cluster && (
          <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-indigo-950">
                <Layers className="h-4 w-4 text-indigo-600" />
                <span>Linked Issue Cluster: {cluster.clusterCode}</span>
              </div>
              <Badge variant="outline" className="text-[10px] bg-white border-indigo-300 text-indigo-800">
                {cluster.memberCount} linked report{cluster.memberCount === 1 ? '' : 's'}
              </Badge>
            </div>
            <p className="text-xs text-indigo-900 font-medium">{cluster.title}</p>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {cluster.members.map((m) => (
                <Link
                  key={m.id}
                  href={`${detailBasePath}/${m.id}`}
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-mono border transition-colors ${
                    m.id === complaintId
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-700 border-indigo-200 hover:bg-indigo-100'
                  }`}
                >
                  #{m.ticketId}
                  {m.id === cluster.primaryComplaintId && <span className="text-[9px] uppercase">(Primary)</span>}
                </Link>
              ))}
            </div>
          </div>
        )}

        {canReview && duplicates.length > 0 && (
          <div>
            <Input
              value={reviewNotes}
              onChange={(e) => setReviewNotes(e.target.value)}
              placeholder="Optional staff review note (applies to Link / Confirm / Dismiss)..."
              className="text-xs h-8 bg-slate-50"
            />
          </div>
        )}

        {loading ? (
          <div className="py-5 text-center text-xs text-slate-500">
            Scanning semantic embeddings, proximity, and temporal similarity...
          </div>
        ) : error ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            {error}
          </div>
        ) : duplicates.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 text-center text-xs text-slate-500">
            No matching semantic or geo-temporal duplicate complaints detected above threshold.
          </div>
        ) : (
          <div className="space-y-3">
            {duplicates.map((dup) => (
              <div
                key={dup.complaintId}
                className="rounded-lg border border-slate-200 p-3.5 space-y-2.5 bg-slate-50/40"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`${detailBasePath}/${dup.complaintId}`}
                        className="font-mono text-xs font-bold text-ic-blue hover:underline inline-flex items-center gap-1"
                      >
                        #{dup.ticketId}
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                      <Badge variant="outline" className="text-[10px]">
                        {dup.status}
                      </Badge>
                      <Badge
                        variant="outline"
                        className={`text-[10px] font-bold ${
                          dup.similarityScore >= 0.72
                            ? 'bg-amber-100 text-amber-900 border-amber-300'
                            : 'bg-blue-50 text-blue-800 border-blue-200'
                        }`}
                      >
                        {Math.round(dup.similarityScore * 100)}% Match
                      </Badge>
                      <Badge
                        variant="outline"
                        className={`text-[10px] ${
                          dup.reviewStatus === 'CONFIRMED_DUPLICATE'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : dup.reviewStatus === 'LINKED_RELATED'
                            ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                            : dup.reviewStatus === 'DISMISSED'
                            ? 'bg-slate-100 text-slate-500 border-slate-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}
                      >
                        {dup.reviewStatus.replace('_', ' ')}
                      </Badge>
                    </div>
                    <p className="text-xs font-semibold text-slate-900">{dup.title}</p>
                    <p className="text-[11px] text-slate-500">
                      {dup.categoryName || 'Uncategorized'} • {dup.departmentName || 'Unassigned Dept'}
                    </p>
                  </div>
                </div>

                {/* Signal Breakdown */}
                <div className="flex flex-wrap gap-1.5 text-[10px]">
                  <span className="rounded bg-indigo-50 text-indigo-800 border border-indigo-200 px-1.5 py-0.5 font-mono">
                    Semantic: {Math.round(dup.semanticScore * 100)}%
                  </span>
                  <span className="rounded bg-slate-100 text-slate-700 border border-slate-200 px-1.5 py-0.5 font-mono">
                    Keywords: {Math.round(dup.lexicalScore * 100)}%
                  </span>
                  {dup.distanceMeters !== null && (
                    <span className="rounded bg-emerald-50 text-emerald-800 border border-emerald-200 px-1.5 py-0.5 font-mono inline-flex items-center gap-0.5">
                      <MapPin className="h-2.5 w-2.5" />
                      {dup.distanceMeters < 1000
                        ? `${Math.round(dup.distanceMeters)}m`
                        : `${(dup.distanceMeters / 1000).toFixed(2)}km`}
                    </span>
                  )}
                  {dup.hoursApart !== null && (
                    <span className="rounded bg-sky-50 text-sky-800 border border-sky-200 px-1.5 py-0.5 font-mono inline-flex items-center gap-0.5">
                      <Clock className="h-2.5 w-2.5" />
                      {dup.hoursApart < 48
                        ? `${Math.max(1, Math.round(dup.hoursApart))}h gap`
                        : `${Math.round(dup.hoursApart / 24)}d gap`}
                    </span>
                  )}
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono border ${
                      dup.categoryMatch
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}
                  >
                    {dup.categoryMatch ? 'Category Match' : 'Cross-Category'}
                  </span>
                </div>

                {/* Explanations & Cautions */}
                {(dup.reasons.length > 0 || dup.cautions.length > 0) && (
                  <div className="space-y-1 text-[11px]">
                    {dup.reasons.length > 0 && (
                      <div className="text-emerald-800 flex items-start gap-1">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5 text-emerald-600" />
                        <span>{dup.reasons.join(' · ')}</span>
                      </div>
                    )}
                    {dup.cautions.length > 0 && (
                      <div className="text-amber-800 flex items-start gap-1">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-600" />
                        <span>{dup.cautions.join(' · ')}</span>
                      </div>
                    )}
                  </div>
                )}

                {canReview && (
                  <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200/80">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={submittingId !== null}
                      onClick={() => handleReviewAction(dup.complaintId, 'LINK_RELATED', false)}
                      className="h-7 text-[11px] bg-white border-indigo-300 text-indigo-800 hover:bg-indigo-50 gap-1"
                    >
                      <Layers className="h-3 w-3" />
                      Link to Cluster (Keep Active)
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={submittingId !== null}
                      onClick={() => handleReviewAction(dup.complaintId, 'CONFIRM_DUPLICATE', true)}
                      className="h-7 text-[11px] bg-white border-amber-300 text-amber-800 hover:bg-amber-50 gap-1"
                    >
                      <GitMerge className="h-3 w-3" />
                      Mark Duplicate
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={submittingId !== null}
                      onClick={() => handleReviewAction(dup.complaintId, 'DISMISS', false)}
                      className="h-7 text-[11px] text-slate-600 hover:text-slate-900 gap-1 ml-auto"
                    >
                      <XCircle className="h-3 w-3" />
                      Dismiss
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

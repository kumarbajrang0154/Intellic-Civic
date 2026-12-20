'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  MapPin,
  Building2,
  Clock,
  CheckCircle2,
  AlertCircle,
  Loader2,
  FileQuestion,
  Star,
  RefreshCw,
  RotateCcw,
  ThumbsUp,
  Sparkles,
  Trash2,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Stepper } from '@/components/ui/stepper';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { AppShell } from '@/components/layout/app-shell';
import { toast } from 'sonner';
import { ComplaintTranslatorCard } from '@/components/complaints/complaint-translator-card';
import { VisionAnalysisCard } from '@/components/complaints/vision-analysis-card';

interface ComplaintDetail {
  id: string;
  ticketId: string;
  title: string;
  description: string;
  status: string;
  priority?: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  closedAt?: string;
  category?: { id: string; name: string } | null;
  needsTriage?: boolean;
  originalCategory?: { id: string; name: string } | null;
  department?: { id: string; name: string } | null;
  cluster?: {
    id: string;
    clusterCode: string;
    title: string;
    primaryComplaintId?: string | null;
  } | null;
  location?: { address?: string; latitude?: number; longitude?: number } | null;
  evidence?: { id: string; imageUrl: string; stage: string; uploadedAt: string }[];
  statusHistory?: {
    id: string;
    fromStatus?: string;
    toStatus: string;
    changedAt: string;
    changedByUser?: { name: string };
    notes?: string;
  }[];
  aiPrediction?: {
    rawResponse?: {
      recommendation?: string;
      statusMessage?: string;
    };
  };
  reopenCount?: number;
  reopenedAt?: string;
  reopenReason?: string;
  resolutionNotes?: string;
  voteCount?: number;
  hasVoted?: boolean;
  isOwnComplaint?: boolean;
  citizenId?: string;
  escalatedAt?: string | null;
  feedback?: {
    id: string;
    rating: number;
    comment?: string;
    createdAt: string;
  };
}

const REOPEN_WINDOW_DAYS = 7;
const MAX_REOPEN_COUNT = 1;
const REOPEN_REASON_MIN_LENGTH = 10;
const REOPEN_REASON_MAX_LENGTH = 500;
const FEEDBACK_COMMENT_MAX_LENGTH = 500;

function getStatusLabel(status?: string): string {
  switch (status) {
    case 'SUBMITTED':
      return 'Submitted';
    case 'AI_PROCESSING':
      return 'Submitted';
    case 'PENDING_DEPT_REVIEW':
      return 'Under Review';
    case 'ASSIGNED':
      return 'Assigned';
    case 'IN_PROGRESS':
      return 'In Progress';
    case 'RESOLVED':
    case 'CLOSED':
      return 'Resolved';
    case 'REJECTED':
      return 'Rejected';
    case 'DUPLICATE':
      return 'Duplicate';
    default:
      return status ? status.replace(/_/g, ' ') : '';
  }
}

export default function CitizenComplaintDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params?.id as string;

  const [user, setUser] = React.useState<{ id?: string; name: string; role: 'CITIZEN' }>({
    name: 'Citizen',
    role: 'CITIZEN',
  });

  React.useEffect(() => {
    fetch('/api/auth/me')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.user?.name) {
          setUser({ id: data.user.id, name: data.user.name, role: 'CITIZEN' });
        }
      })
      .catch(() => {});
  }, []);

  const [complaint, setComplaint] = React.useState<ComplaintDetail | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [notFound, setNotFound] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = React.useState<string | null>(null);

  // Post-resolution action states
  const [actionLoading, setActionLoading] = React.useState(false);
  const [reopenModalOpen, setReopenModalOpen] = React.useState(false);
  const [reopenReason, setReopenReason] = React.useState('');
  const [reopenError, setReopenError] = React.useState('');
  const [reopenSuccess, setReopenSuccess] = React.useState('');

  // Upvote state
  const [voting, setVoting] = React.useState(false);

  // Feedback form state
  const [feedbackRating, setFeedbackRating] = React.useState<number>(5);
  const [feedbackComment, setFeedbackComment] = React.useState('');
  const [submittingFeedback, setSubmittingFeedback] = React.useState(false);
  const [feedbackError, setFeedbackError] = React.useState('');
  const [feedbackSuccess, setFeedbackSuccess] = React.useState('');
  const [deleting, setDeleting] = React.useState(false);

  const handleDeleteComplaint = async () => {
    if (!complaint) return;
    if (!window.confirm('Are you sure you want to delete this complaint? This action cannot be undone.')) {
      return;
    }
    setDeleting(true);
    try {
      const res = await fetch(`/api/complaints/${complaint.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Failed to delete complaint');
      }
      toast.success('Complaint deleted successfully.');
      router.push('/citizen');
    } catch (err: any) {
      toast.error(err.message || 'Error deleting complaint');
    } finally {
      setDeleting(false);
    }
  };

  const fetchDetail = React.useCallback(
    async (isBackground = false) => {
      if (!id) return;
      if (!isBackground) setLoading(true);
      setNotFound(false);

      try {
        const res = await fetch(`/api/complaints/${id}`);

        if (res.status === 404) {
          setNotFound(true);
          return;
        }

        if (!res.ok) {
          throw new Error('Failed to load complaint details');
        }

        const data = await res.json();
        setComplaint(data);
        setLastUpdated(new Date().toLocaleTimeString());
      } catch (err: any) {
        if (!isBackground) setError(err.message || 'An error occurred loading complaint details');
      } finally {
        if (!isBackground) setLoading(false);
      }
    },
    [id],
  );

  React.useEffect(() => {
    fetchDetail();
  }, [fetchDetail]);

  // Batch D — 30-Second Polling Fallback for Status Updates
  React.useEffect(() => {
    const interval = setInterval(() => {
      fetchDetail(true);
    }, 30000);
    return () => clearInterval(interval);
  }, [fetchDetail]);

  // ---------------------------------------------------------------------------
  // BATCH A — POST RESOLUTION HANDLERS
  // ---------------------------------------------------------------------------
  const handleMarkSatisfactory = async () => {
    if (!complaint) return;
    setActionLoading(true);
    try {
      const res = await fetch(`/api/complaints/${complaint.id}/mark-satisfactory`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Failed to mark as satisfactory');
      }
      toast.success('Complaint closed as satisfactory. Thank you for your feedback!');
      fetchDetail();
    } catch (err: any) {
      toast.error(err.message || 'Error updating complaint status');
    } finally {
      setActionLoading(false);
    }
  };

  const handleReopenComplaint = async () => {
    if (!complaint) return;
    const trimmedReason = reopenReason.trim();
    if (!trimmedReason || trimmedReason.length < REOPEN_REASON_MIN_LENGTH) {
      setReopenError(`Reopen reason must be at least ${REOPEN_REASON_MIN_LENGTH} characters.`);
      return;
    }
    if (trimmedReason.length > REOPEN_REASON_MAX_LENGTH) {
      setReopenError(`Reopen reason must not exceed ${REOPEN_REASON_MAX_LENGTH} characters.`);
      return;
    }

    setActionLoading(true);
    setReopenError('');
    setReopenSuccess('');
    try {
      const res = await fetch(`/api/complaints/${complaint.id}/reopen`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: trimmedReason }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Failed to reopen complaint');
      }
      const successMessage = 'Complaint reopened and routed back to the handling department.';
      toast.success(successMessage);
      setReopenSuccess(successMessage);
      setReopenModalOpen(false);
      setReopenReason('');
      fetchDetail();
    } catch (err: any) {
      setReopenError(err.message || 'Error reopening complaint');
    } finally {
      setActionLoading(false);
    }
  };

  const handleToggleVote = async () => {
    if (!complaint || voting) return;
    const currentlyVoted = Boolean(complaint.hasVoted);
    setVoting(true);
    try {
      const res = await fetch(`/api/complaints/${complaint.id}/vote`, {
        method: currentlyVoted ? 'DELETE' : 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Failed to update upvote');
      }
      setComplaint((prev) =>
        prev
          ? {
              ...prev,
              hasVoted: Boolean(data.voted),
              voteCount: typeof data.voteCount === 'number' ? data.voteCount : prev.voteCount,
            }
          : prev,
      );
      toast.success(data.voted ? 'Added your "Me Too" vote.' : 'Removed your vote.');
    } catch (err: any) {
      toast.error(err.message || 'Error updating vote');
    } finally {
      setVoting(false);
    }
  };

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!complaint) return;
    setSubmittingFeedback(true);
    setFeedbackError('');
    setFeedbackSuccess('');

    try {
      const res = await fetch(`/api/complaints/${complaint.id}/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rating: feedbackRating,
          comment: feedbackComment.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Failed to submit feedback');
      }
      const successMsg = 'Thank you! Your rating and comments have been recorded.';
      toast.success(successMsg);
      setFeedbackSuccess(successMsg);
      fetchDetail();
    } catch (err: any) {
      setFeedbackError(err.message || 'Error submitting feedback');
    } finally {
      setSubmittingFeedback(false);
    }
  };

  if (loading) {
    return (
      <AppShell user={user}>
        <div className="flex flex-col items-center justify-center py-20 space-y-4">
          <Loader2 className="h-8 w-8 text-primary animate-spin" />
          <p className="text-sm text-muted-foreground font-medium">Loading complaint tracking detail...</p>
        </div>
      </AppShell>
    );
  }

  if (notFound) {
    return (
      <AppShell user={user}>
        <div className="max-w-md mx-auto py-12">
          <Card className="w-full text-center shadow-lg border-muted">
            <CardHeader className="space-y-3">
              <div className="mx-auto h-16 w-16 rounded-full bg-muted flex items-center justify-center text-muted-foreground">
                <FileQuestion className="h-8 w-8" />
              </div>
              <CardTitle className="text-xl">Complaint Not Found</CardTitle>
              <CardDescription>
                The requested complaint ticket does not exist or you do not have permission to view it.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Link href="/citizen">
                <Button className="w-full">Return to Dashboard</Button>
              </Link>
            </CardContent>
          </Card>
        </div>
      </AppShell>
    );
  }

  if (error || !complaint) {
    return (
      <AppShell user={user}>
        <div className="max-w-md mx-auto py-12">
          <Card className="w-full text-center border-destructive/20 bg-destructive/5">
            <CardContent className="pt-6 space-y-4">
              <AlertCircle className="h-8 w-8 text-destructive mx-auto" />
              <p className="text-sm text-destructive font-medium">{error || 'Failed to load details'}</p>
              <Link href="/citizen">
                <Button variant="outline" size="sm">
                  Back to Dashboard
                </Button>
              </Link>
            </CardContent>
          </Card>
        </div>
      </AppShell>
    );
  }

  const sanitizedAiStatus =
    complaint.aiPrediction?.rawResponse?.statusMessage || 'Evidence submitted for staff review';

  // Batch C: AI category override detection
  const isCategoryOverridden =
    complaint.originalCategory &&
    complaint.category &&
    complaint.originalCategory.id !== complaint.category.id;

  // Latest resolution note or staff reason
  const latestReasonNote =
    complaint.resolutionNotes ||
    complaint.statusHistory?.find((h) => h.notes && h.notes.length > 0)?.notes;

  const isDeletable = ['SUBMITTED', 'AI_PROCESSING', 'PENDING_DEPT_REVIEW'].includes(complaint.status);
  const isOwner = complaint.isOwnComplaint ?? (user.id && complaint.citizenId ? complaint.citizenId === user.id : true);
  const reopenLimitReached = (complaint.reopenCount ?? 0) >= MAX_REOPEN_COUNT;
  const resolvedAnchor = complaint.resolvedAt || complaint.closedAt;
  const reopenWindowExpired = resolvedAnchor
    ? Date.now() - new Date(resolvedAnchor).getTime() > REOPEN_WINDOW_DAYS * 24 * 60 * 60 * 1000
    : false;
  const canReopen =
    isOwner &&
    !reopenLimitReached &&
    !reopenWindowExpired &&
    (complaint.status === 'RESOLVED' || complaint.status === 'CLOSED');

  return (
    <AppShell user={user}>
      <div className="mx-auto w-full max-w-5xl px-4 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div className="flex items-center gap-3">
          <Link href="/citizen">
            <Button variant="ghost" size="icon" aria-label="Back to Dashboard">
              <ArrowLeft className="h-5 w-5" />
            </Button>
          </Link>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-sm font-bold text-primary">
                {complaint.ticketId}
              </span>
              <Badge
                variant={
                  complaint.status === 'RESOLVED' || complaint.status === 'CLOSED'
                    ? 'default'
                    : complaint.status === 'REJECTED'
                    ? 'destructive'
                    : 'outline'
                }
                className={
                  complaint.status === 'RESOLVED' || complaint.status === 'CLOSED'
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs'
                    : 'text-xs'
                }
                data-testid="citizen-status-badge"
              >
                {getStatusLabel(complaint.status)}
              </Badge>
              {complaint.cluster && (
                <Badge
                  variant="outline"
                  className="bg-indigo-50 text-indigo-800 border-indigo-200 text-xs font-mono"
                >
                  Cluster {complaint.cluster.clusterCode}
                </Badge>
              )}
              {complaint.category && (
                <Badge variant="outline" className="text-xs">
                  {complaint.category.name}
                </Badge>
              )}
            </div>
            <h1 className="text-base md:text-xl font-bold text-foreground break-words mt-1">
              {complaint.title}
            </h1>
          </div>
        </div>

        {/* Upvote ("Me Too"), Live Auto-Refresh Status Pill & Delete Button */}
        <div className="flex items-center gap-3 self-end sm:self-center flex-wrap">
          <Button
            type="button"
            variant={complaint.hasVoted ? 'default' : 'outline'}
            size="sm"
            onClick={handleToggleVote}
            disabled={isOwner || voting}
            aria-pressed={Boolean(complaint.hasVoted)}
            aria-label={
              isOwner
                ? `Me Too votes: ${complaint.voteCount ?? 0} (you cannot vote on your own complaint)`
                : complaint.hasVoted
                ? `Remove Me Too vote (${complaint.voteCount ?? 0} votes)`
                : `Upvote this complaint (${complaint.voteCount ?? 0} votes)`
            }
            title={isOwner ? 'You cannot upvote your own complaint' : 'Me Too: Signal this issue affects you too'}
            className="h-11 px-3 md:h-9 md:px-3 text-xs gap-1.5 font-semibold shrink-0"
          >
            {voting ? (
              <Loader2 className="h-4 w-4 animate-spin shrink-0" />
            ) : (
              <ThumbsUp className="h-4 w-4 shrink-0" />
            )}
            <span>Me Too</span>
            <span className="font-mono font-bold">({complaint.voteCount ?? 0})</span>
          </Button>
          {isOwner && isDeletable && (
            <Button
              variant="destructive"
              size="sm"
              disabled={deleting}
              onClick={handleDeleteComplaint}
              className="h-11 px-3 md:h-9 md:px-3 text-xs gap-1.5 font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-xs shrink-0"
              aria-label="Delete Complaint"
              title="Delete Complaint"
            >
              {deleting ? (
                <Loader2 className="h-4 w-4 md:h-3.5 md:h-3.5 animate-spin shrink-0" />
              ) : (
                <Trash2 className="h-4 w-4 md:h-3.5 md:h-3.5 shrink-0" />
              )}
              <span className="hidden md:inline">Delete Complaint</span>
              <span className="sr-only md:hidden">Delete Complaint</span>
            </Button>
          )}
          <div className="flex items-center gap-2 text-xs text-muted-foreground min-w-0">
            <RefreshCw className="h-3.5 w-3.5 text-primary animate-spin shrink-0" />
            <span className="truncate">Auto-polling (Updated {lastUpdated})</span>
          </div>
        </div>
      </div>

      {/* Progress Stepper Card */}
      <Card className="shadow-sm min-w-0">
        <CardHeader className="pb-2 min-w-0">
          <CardTitle className="text-base font-semibold">Resolution Progress</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 min-w-0">
          <Stepper status={complaint.status} />

          {/* Batch C: Rejection / Duplicate Specific Staff Reason Display */}
          {(complaint.status === 'REJECTED' || complaint.status === 'DUPLICATE') && latestReasonNote && (
            <Alert variant={complaint.status === 'REJECTED' ? 'destructive' : 'default'} className="mt-3 min-w-0">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <AlertTitle className="font-bold text-sm">
                Official Municipal Note ({complaint.status.replace('_', ' ')})
              </AlertTitle>
              <AlertDescription className="text-xs mt-1 leading-relaxed break-words">
                {latestReasonNote}
              </AlertDescription>
            </Alert>
          )}

          {/* Batch C: Category Override Badge Notice */}
          {isCategoryOverridden && (
            <div className="p-3 bg-primary/5 border border-primary/20 rounded-lg text-xs flex items-center gap-2 text-foreground min-w-0">
              <Sparkles className="h-4 w-4 text-primary shrink-0" />
              <span className="break-words">
                <strong>Category Reclassified:</strong> Originally filed under{' '}
                <span className="underline">{complaint.originalCategory?.name}</span>, reclassified by AI/Staff to{' '}
                <span className="font-bold text-primary">{complaint.category?.name}</span> for faster resolution.
              </span>
            </div>
          )}

          {/* Under Review / Manual Triage Notice */}
          {(complaint.needsTriage || !complaint.category) && (
            <div data-testid="citizen-triage-notice" className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs flex items-center gap-2 text-amber-900 min-w-0">
              <Clock className="h-4 w-4 text-amber-600 shrink-0" />
              <span className="break-words">
                <strong>Under Review:</strong> {complaint.aiPrediction?.rawResponse?.statusMessage || 'Complaint will be reviewed by staff'}
              </span>
            </div>
          )}

          {/* SLA Escalation Notice */}
          {complaint.escalatedAt && (
            <Alert className="border-amber-300 bg-amber-50 text-amber-900 min-w-0">
              <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0" />
              <AlertTitle className="font-bold text-sm">Escalated to Department Head</AlertTitle>
              <AlertDescription className="text-xs mt-0.5">
                This complaint crossed its target SLA deadline and was escalated on{' '}
                {new Date(complaint.escalatedAt).toLocaleDateString()}.
              </AlertDescription>
            </Alert>
          )}

          {reopenSuccess && (
            <Alert className="border-emerald-300 bg-emerald-50 text-emerald-900 min-w-0">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              <AlertDescription className="text-xs font-medium">{reopenSuccess}</AlertDescription>
            </Alert>
          )}

          {/* Batch A: Post-Resolution Decision Bar (Shown to owner when RESOLVED or CLOSED) */}
          {isOwner && (complaint.status === 'RESOLVED' || complaint.status === 'CLOSED') && (
            <div className="p-4 bg-emerald-500/10 border-2 border-emerald-500/30 rounded-xl space-y-3 min-w-0" data-testid="resolution-decision-bar">
              <div className="flex items-center gap-2 text-emerald-900 font-bold text-sm">
                <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                <span className="break-words">Department Marked This Complaint as Resolved!</span>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed break-words">
                {complaint.status === 'CLOSED'
                  ? 'This complaint has been resolved and closed by municipal authorities.'
                  : 'Please verify the work done. If satisfied, mark it satisfactory to close the ticket. If the issue persists, you may reopen this ticket once within 7 days of resolution.'}
              </p>
              {reopenLimitReached && (
                <p className="text-xs text-amber-800 font-medium">
                  This ticket has already been reopened once (maximum 1 reopen allowed per complaint).
                </p>
              )}
              {!reopenLimitReached && reopenWindowExpired && (
                <p className="text-xs text-amber-800 font-medium">
                  The {REOPEN_WINDOW_DAYS}-day reopen window after resolution has elapsed.
                </p>
              )}
              <div className="flex flex-col sm:flex-row items-center gap-3 pt-1">
                {complaint.status === 'RESOLVED' && (
                  <Button
                    onClick={handleMarkSatisfactory}
                    disabled={actionLoading}
                    className="w-full sm:w-auto h-11 md:h-9 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5"
                  >
                    <ThumbsUp className="h-4 w-4" />
                    {actionLoading ? 'Closing Ticket...' : 'Mark as Satisfactory & Close'}
                  </Button>
                )}
                {(complaint.status === 'RESOLVED' || complaint.status === 'CLOSED') && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setReopenError('');
                      setReopenModalOpen(true);
                    }}
                    disabled={actionLoading || !canReopen}
                    className="w-full sm:w-auto h-11 md:h-9 border-amber-500 text-amber-700 hover:bg-amber-50 font-bold text-xs gap-1.5"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Reopen Complaint
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Batch A: Feedback Rating Form (Shown to owner when RESOLVED or CLOSED) */}
          {isOwner && ['RESOLVED', 'CLOSED'].includes(complaint.status) && (
            <Card id="feedback" className="border shadow-sm bg-muted/20">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <Star className="h-4 w-4 text-amber-500 fill-amber-500" />
                  <span>Resolution Experience Feedback</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                {complaint.feedback ? (
                  /* Read-Only Submitted Feedback */
                  <div className="p-3 bg-background border rounded-lg text-xs space-y-1.5">
                    {feedbackSuccess && (
                      <Alert className="border-emerald-300 bg-emerald-50 text-emerald-900 mb-2">
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                        <AlertDescription className="text-xs font-medium">{feedbackSuccess}</AlertDescription>
                      </Alert>
                    )}
                    <div className="flex items-center gap-1">
                      <span className="font-bold text-foreground">Your Rating:</span>
                      <div className="flex items-center text-amber-500" aria-label={`Rated ${complaint.feedback.rating} out of 5 stars`}>
                        {[1, 2, 3, 4, 5].map((star) => (
                          <Star
                            key={star}
                            className={`h-3.5 w-3.5 ${
                              star <= complaint.feedback!.rating
                                ? 'fill-amber-500 text-amber-500'
                                : 'text-slate-300'
                            }`}
                          />
                        ))}
                      </div>
                      <span className="font-bold ml-1">({complaint.feedback.rating}/5)</span>
                    </div>
                    {complaint.feedback.comment && (
                      <p className="text-muted-foreground italic">&ldquo;{complaint.feedback.comment}&rdquo;</p>
                    )}
                    <span className="text-[10px] text-muted-foreground block pt-1">
                      Submitted on {new Date(complaint.feedback.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                ) : (
                  /* Submit Feedback Form */
                  <form onSubmit={handleSubmitFeedback} className="space-y-3 text-xs">
                    {feedbackError && (
                      <Alert variant="destructive" className="text-xs">
                        <AlertDescription>{feedbackError}</AlertDescription>
                      </Alert>
                    )}
                    {feedbackSuccess && (
                      <Alert className="border-emerald-300 bg-emerald-50 text-emerald-900 text-xs">
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                        <AlertDescription>{feedbackSuccess}</AlertDescription>
                      </Alert>
                    )}
                    <div className="space-y-1">
                      <label id="feedback-rating-label" className="font-semibold block">
                        Rate overall resolution quality (1 to 5 stars):
                      </label>
                      <div
                        role="radiogroup"
                        aria-labelledby="feedback-rating-label"
                        className="flex flex-wrap items-center gap-1.5 py-1 min-w-0"
                      >
                        <div className="flex items-center gap-1 shrink-0">
                          {[1, 2, 3, 4, 5].map((star) => (
                            <button
                              key={star}
                              type="button"
                              aria-label={`Rate ${star} out of 5 stars`}
                              aria-pressed={feedbackRating === star}
                              onClick={() => setFeedbackRating(star)}
                              className="p-1 sm:p-2 hover:scale-110 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded min-h-[44px] min-w-[38px] sm:min-w-[44px] inline-flex items-center justify-center shrink-0"
                            >
                              <Star
                                className={`h-5 w-5 sm:h-6 sm:w-6 shrink-0 ${
                                  star <= feedbackRating
                                    ? 'fill-amber-500 text-amber-500'
                                    : 'text-slate-300'
                                }`}
                              />
                            </button>
                          ))}
                        </div>
                        {feedbackRating > 0 && (
                          <span className="font-bold text-xs sm:text-sm text-amber-600 shrink-0">
                            {feedbackRating} / 5 Stars
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="comment" className="font-semibold block">
                          Comments / Review (Optional):
                        </label>
                        <span className="text-[11px] text-muted-foreground">
                          {feedbackComment.length}/{FEEDBACK_COMMENT_MAX_LENGTH}
                        </span>
                      </div>
                      <Textarea
                        id="comment"
                        rows={2}
                        maxLength={FEEDBACK_COMMENT_MAX_LENGTH}
                        placeholder="Share your feedback on the resolution..."
                        value={feedbackComment}
                        onChange={(e) => setFeedbackComment(e.target.value)}
                        className=""
                      />
                    </div>

                    <Button
                      type="submit"
                      disabled={submittingFeedback}
                      size="sm"
                      className="h-11 px-4 md:h-9 md:px-3 bg-primary text-xs font-semibold w-full sm:w-auto"
                    >
                      {submittingFeedback ? 'Submitting...' : 'Submit Feedback'}
                    </Button>
                  </form>
                )}
              </CardContent>
            </Card>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Main Complaint Info (Left 2 Columns) */}
        <div className="md:col-span-2 space-y-6">
          {/* Description Card */}
          <Card className="shadow-sm">
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-semibold">Complaint Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-foreground leading-relaxed whitespace-pre-line break-words [overflow-wrap:anywhere]">
                {complaint.description}
              </p>

              {/* Location */}
              {complaint.location && (
                <div className="flex items-start gap-2.5 p-3 rounded-lg border bg-muted/40 text-xs text-muted-foreground">
                  <MapPin className="h-4 w-4 text-primary flex-shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold text-foreground block mb-0.5">Location</span>
                    <span>{complaint.location.address || 'Coordinates provided'}</span>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Module 4: AI Computer Vision & Evidence Diagnostics */}
          <VisionAnalysisCard complaintId={complaint.id} canAnalyze />

          {/* Evidence Photos Gallery */}
          <Card className="shadow-sm">
            <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2">
              <div className="min-w-0">
                <CardTitle className="text-base font-semibold">Photo Evidence</CardTitle>
                <CardDescription className="text-xs break-words">{sanitizedAiStatus}</CardDescription>
              </div>
              <Badge variant="secondary" className="text-xs shrink-0 whitespace-nowrap">
                {complaint.evidence?.length || 0} Photo(s)
              </Badge>
            </CardHeader>
            <CardContent>
              {complaint.evidence && complaint.evidence.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {complaint.evidence.map((ev) => (
                    <div
                      key={ev.id}
                      className="relative group aspect-square rounded-lg border bg-muted overflow-hidden shadow-sm"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={ev.imageUrl}
                        alt="Complaint evidence"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                      <div className="absolute inset-x-0 bottom-0 bg-black/60 p-1.5 text-[10px] text-white font-medium flex items-center justify-between">
                        <span className="uppercase">{ev.stage}</span>
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground italic py-4 text-center">
                  No photo evidence attached to this complaint.
                </p>
              )}
            </CardContent>
          </Card>

          {/* Timeline History */}
          {complaint.statusHistory && complaint.statusHistory.length > 0 && (
            <Card className="shadow-sm">
              <CardHeader className="pb-2">
                <CardTitle className="text-base font-semibold">Activity & Status History</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="relative border-l-2 border-primary/20 pl-4 space-y-4 py-2">
                  {complaint.statusHistory.map((item) => (
                    <div key={item.id} className="relative space-y-1">
                      <div className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full bg-primary ring-4 ring-background" />
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-foreground">
                          Status updated to {getStatusLabel(item.toStatus)}
                        </span>
                        <span className="text-muted-foreground">
                          {new Date(item.changedAt).toLocaleString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      {item.changedByUser && (
                        <p className="text-[11px] text-muted-foreground break-words">
                          Updated by {item.changedByUser.name}
                        </p>
                      )}
                      {item.notes && (
                        <p className="text-xs text-slate-600 bg-muted/50 p-2 rounded border mt-1 font-mono break-words [overflow-wrap:anywhere]">
                          {item.notes}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Sidebar Info (Right Column) */}
        <div className="space-y-6">
          {/* Department Handling */}
          <Card className="shadow-sm">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Building2 className="h-4 w-4 text-primary" />
                <span>Assigned Department</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs space-y-2">
              {complaint.department ? (
                <div className="p-3 rounded-lg bg-primary/5 border border-primary/20 font-medium text-foreground">
                  {complaint.department.name}
                </div>
              ) : (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs leading-relaxed font-medium" data-testid="citizen-triage-notice">
                  Your complaint will be reviewed by staff and assigned to the appropriate department.
                </div>
              )}
            </CardContent>
          </Card>

          {/* Submission Info */}
          <Card className="shadow-sm">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Clock className="h-4 w-4 text-primary" />
                <span>Ticket Details</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs space-y-3">
              <div className="flex justify-between border-b pb-2">
                <span className="text-muted-foreground">Submitted On</span>
                <span className="font-medium text-foreground">
                  {new Date(complaint.createdAt).toLocaleDateString()}
                </span>
              </div>
              <div className="flex justify-between border-b pb-2">
                <span className="text-muted-foreground">Category</span>
                <span className="font-medium text-foreground">
                  {complaint.category?.name || 'Pending Review (will be reviewed by staff)'}
                </span>
              </div>
              {complaint.reopenCount && complaint.reopenCount > 0 ? (
                <div className="flex justify-between border-b pb-2 text-amber-700 font-bold">
                  <span>Reopen Bounces</span>
                  <span>{complaint.reopenCount} time(s)</span>
                </div>
              ) : null}
              {complaint.priority && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Priority Level</span>
                  <span className="font-semibold text-primary">{complaint.priority}</span>
                </div>
              )}
            </CardContent>
          </Card>

          <ComplaintTranslatorCard complaintId={complaint.id} />
        </div>
      </div>

      {/* Reopen Modal Dialog */}
      <Dialog open={reopenModalOpen} onOpenChange={setReopenModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-amber-700 flex items-center gap-2">
              <RotateCcw className="h-5 w-5" />
              Reopen Resolved Complaint
            </DialogTitle>
            <DialogDescription>
              If the municipal issue is not completely resolved or has recurred, describe why below. The ticket will be routed back to the department.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            {reopenError && (
              <Alert variant="destructive" className="text-xs">
                <AlertDescription>{reopenError}</AlertDescription>
              </Alert>
            )}
            <Alert className="border-amber-200 bg-amber-50 text-amber-900 text-xs">
              <AlertCircle className="h-4 w-4 text-amber-700 shrink-0" />
              <AlertDescription>
                Please confirm: a complaint can only be reopened once within {REOPEN_WINDOW_DAYS} days of resolution, and will notify the assigned officer and Department Head immediately.
              </AlertDescription>
            </Alert>
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="reopenReason" className="text-xs font-semibold text-foreground">
                  Detailed Reason for Reopening <span className="text-destructive">*</span>
                </label>
                <span className="text-[11px] text-muted-foreground">
                  {reopenReason.trim().length}/{REOPEN_REASON_MAX_LENGTH}
                </span>
              </div>
              <Textarea
                id="reopenReason"
                rows={4}
                maxLength={REOPEN_REASON_MAX_LENGTH}
                placeholder="Reason for reopening (10 to 500 characters)..."
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
                className=""
              />
            </div>
          </div>
          <DialogFooter className="flex flex-col-reverse sm:flex-row gap-2">
            <Button variant="outline" onClick={() => setReopenModalOpen(false)} className="h-11 px-4 md:h-9 md:px-3 w-full sm:w-auto">
              Cancel
            </Button>
            <Button
              onClick={handleReopenComplaint}
              disabled={actionLoading}
              className="h-11 px-4 md:h-9 md:px-3 bg-amber-600 hover:bg-amber-700 text-white font-bold w-full sm:w-auto"
            >
              {actionLoading ? 'Reopening...' : 'Confirm Reopen'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    </AppShell>
  );
}

'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Sparkles,
  CheckCircle2,
  XCircle,
  Loader2,
  Calendar,
  Brain,
  Check,
  X,
  Globe,
} from 'lucide-react';
import { AppShell } from '@/components/shared/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { AICard } from '@/components/ui/ai-card';
import { getStaffComplaintText } from '@/lib/complaint-language';
import { useStaffComplaintLanguage } from '@/lib/use-staff-language';
import { OriginalLanguageBadge } from '@/components/ui/original-language-badge';

interface AiSuggestedComplaint {
  id: string;
  ticketId: string;
  title: string;
  description: string;
  language?: string | null;
  titleEn?: string | null;
  descriptionEn?: string | null;
  priority?: string | null;
  createdAt: string;
  category?: { name: string } | null;
  aiRecommendedDepartment?: { id: string; name: string } | null;
  aiPrediction?: {
    suggestedCategoryId?: string | null;
    suggestedCategory?: { id: string; name: string } | null;
    suggestedDepartmentId?: string | null;
    suggestedDepartment?: { id: string; name: string } | null;
    suggestedPriority?: string | null;
    confidenceScore?: number | null;
    suggestedSummary?: string | null;
    detectedLanguage?: string | null;
    explanationJson?: {
      reasoning?: string;
      categoryFactors?: Array<{ token: string; impact: number; direction: string }>;
      priorityReasons?: string[];
    } | null;
    rawResponse?: Record<string, any>;
  } | null;
  aiSuggestion?: {
    suggestedCategoryId?: string;
    suggestedDepartmentId?: string;
    suggestedPriority?: string;
    confidenceScore?: number;
    reasoning?: string;
  };
}

export default function AiSuggestionsPage() {
  const staffLanguage = useStaffComplaintLanguage();

  const [user, setUser] = React.useState<{ name: string; role: 'DEPARTMENT_HEAD'; departmentId?: string }>({
    name: 'Department Head',
    role: 'DEPARTMENT_HEAD',
  });

  const [suggestions, setSuggestions] = React.useState<AiSuggestedComplaint[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [processingId, setProcessingId] = React.useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [priorityOverrides, setPriorityOverrides] = React.useState<Record<string, string>>({});
  const [overrideReasons, setOverrideReasons] = React.useState<Record<string, string>>({});

  const fetchSuggestions = React.useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const meRes = await fetch('/api/auth/me');
      let deptId = '';
      if (meRes.ok) {
        const meData = await meRes.json();
        if (meData.user) {
          deptId = meData.user.departmentId || '';
          setUser({
            name: meData.user.name || 'Department Head',
            role: 'DEPARTMENT_HEAD',
            departmentId: deptId,
          });
        }
      }

      const res = await fetch('/api/complaints?pendingAiConfirmation=true&limit=50');
      if (!res.ok) {
        throw new Error('Failed to load AI suggestions');
      }

      const data = await res.json();
      setSuggestions(data.data || []);
    } catch (err: any) {
      setError(err.message || 'Error loading AI suggestions');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    fetchSuggestions();
  }, [fetchSuggestions]);

  const handleConfirmSuggestion = async (complaintId: string) => {
    setProcessingId(complaintId);
    setActionSuccess(null);
    setError(null);

    const current = suggestions.find((s) => s.id === complaintId);
    const targetDeptId =
      current?.aiPrediction?.suggestedDepartmentId ||
      current?.aiSuggestion?.suggestedDepartmentId ||
      current?.aiRecommendedDepartment?.id ||
      user.departmentId;

    const chosenPriority =
      priorityOverrides[complaintId] ||
      current?.aiPrediction?.suggestedPriority ||
      current?.priority ||
      undefined;
    const reasonText = overrideReasons[complaintId]?.trim();

    try {
      const res = await fetch(`/api/complaints/${complaintId}/verify-triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          departmentId: targetDeptId,
          ...(chosenPriority ? { priority: chosenPriority } : {}),
          ...(reasonText ? { overrideReason: reasonText } : {}),
          notes: reasonText || 'Confirmed AI suggestion tier routing by Department Head.',
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.message || 'Failed to confirm assignment');
      }

      setActionSuccess('Complaint verified and assigned to your department queue.');
      setSuggestions((prev) => prev.filter((s) => s.id !== complaintId));
    } catch (err: any) {
      setError(err.message || 'Failed to confirm suggestion');
    } finally {
      setProcessingId(null);
    }
  };

  const handleRejectSuggestion = async (complaintId: string) => {
    setProcessingId(complaintId);
    setActionSuccess(null);
    setError(null);

    const reasonText = overrideReasons[complaintId]?.trim();

    try {
      const res = await fetch(`/api/complaints/${complaintId}/reject-suggestion`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reasonText ? { reason: reasonText } : {}),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.message || 'Failed to reject suggestion');
      }

      setActionSuccess('Complaint suggestion rejected and returned to Admin Triage Queue.');
      setSuggestions((prev) => prev.filter((s) => s.id !== complaintId));
    } catch (err: any) {
      setError(err.message || 'Failed to reject suggestion');
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <AppShell user={user}>
      <div className="space-y-6 p-6 max-w-7xl mx-auto">
        <div className="border-b border-slate-200 pb-4">
          <div className="flex items-center gap-2 font-bold text-sm text-ai-indigo mb-1">
            <Sparkles className="h-4 w-4" />
            <span>AI Triage Verification (Human-in-the-Loop)</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            AI Suggestions Pending Department Confirmation
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Inspect model category/priority predictions, SHAP feature explanations, and summaries before confirming or overriding.
          </p>
        </div>

        {actionSuccess && (
          <Alert className="border-emerald-200 bg-emerald-50 text-emerald-800">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            <AlertTitle className="text-xs font-bold">Action Completed</AlertTitle>
            <AlertDescription className="text-xs">{actionSuccess}</AlertDescription>
          </Alert>
        )}

        {error && (
          <Alert variant="destructive">
            <XCircle className="h-4 w-4" />
            <AlertTitle className="text-xs font-bold">Error</AlertTitle>
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        {loading ? (
          <div className="space-y-4">
            {[1, 2, 3].map((n) => (
              <Card key={n} className="p-6 space-y-3">
                <Skeleton className="h-5 w-1/3" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-2/3" />
              </Card>
            ))}
          </div>
        ) : suggestions.length === 0 ? (
          <Card className="border-dashed py-16 text-center bg-white rounded-xl">
            <CardContent className="flex flex-col items-center justify-center space-y-3">
              <div className="h-12 w-12 rounded-full bg-emerald-50 flex items-center justify-center text-emerald-600">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <CardTitle className="text-base font-bold text-slate-800">No Pending AI Suggestions</CardTitle>
              <CardDescription className="text-xs text-slate-500 max-w-sm">
                All AI complaint suggestions for your department have been reviewed and confirmed.
              </CardDescription>
              <Link href="/dept-head/complaints">
                <Button size="sm" variant="outline" className="mt-2">
                  Go to Department Queue
                </Button>
              </Link>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {suggestions.map((item) => {
              const ai = item.aiPrediction;
              const rawScore = ai?.confidenceScore ?? item.aiSuggestion?.confidenceScore;
              const confText = typeof rawScore === 'number' ? `${Math.round(rawScore * 100)}% Confidence` : 'Unscored';

              const reasoning =
                ai?.explanationJson?.reasoning ||
                ai?.rawResponse?.explanation?.reasoning ||
                ai?.rawResponse?.aiRouting?.reasoning ||
                item.aiSuggestion?.reasoning;
              const factors = ai?.explanationJson?.categoryFactors || ai?.rawResponse?.explanation?.categoryFactors || [];
              const summary = ai?.suggestedSummary || ai?.rawResponse?.summary;
              const lang = ai?.detectedLanguage || item.language || 'en';
              const categoryLabel =
                ai?.suggestedCategory?.name || item.category?.name || 'General Issue';
              const suggestedPriority =
                priorityOverrides[item.id] ||
                ai?.suggestedPriority ||
                item.aiSuggestion?.suggestedPriority ||
                item.priority ||
                'MEDIUM';

              const { displayTitle, displayDescription, isTitleFallback, isDescFallback } = getStaffComplaintText(item, staffLanguage);

              return (
                <AICard
                  key={item.id}
                  title={
                    <span className="flex items-center gap-2">
                      <span>{displayTitle}</span>
                      {isTitleFallback && <OriginalLanguageBadge />}
                    </span>
                  }
                  subtitle={`Ticket #${item.ticketId} • ${categoryLabel} • Priority: ${suggestedPriority}`}
                  badgeText={confText}
                  variant="subtle"
                >
                  <div className="space-y-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      <span className="inline-flex items-center gap-1 bg-white px-2 py-0.5 rounded border border-slate-200">
                        <Globe className="h-3 w-3" /> Language: {lang.toUpperCase()}
                      </span>
                      {ai?.suggestedDepartment?.name && (
                        <span className="bg-white px-2 py-0.5 rounded border border-slate-200">
                          Recommended Dept: <strong>{ai.suggestedDepartment.name}</strong>
                        </span>
                      )}
                    </div>

                    {summary && (
                      <div className="p-2.5 rounded-lg border border-slate-200 bg-white text-slate-800">
                        <span className="font-semibold">AI Summary: </span>
                        {summary}
                      </div>
                    )}

                    <p className="text-slate-700 leading-relaxed bg-white p-3 rounded-lg border border-slate-100">
                      {displayDescription}
                      {isDescFallback && <span className="block mt-2"><OriginalLanguageBadge /></span>}
                    </p>

                    {reasoning && (
                      <div className="p-3 rounded-lg border border-indigo-100 bg-indigo-50/50 space-y-1.5">
                        <div className="flex items-center gap-1.5 font-bold text-indigo-900">
                          <Brain className="h-4 w-4 text-indigo-600" />
                          <span>Explainable AI Reasoning</span>
                        </div>
                        <p className="text-indigo-800 italic leading-normal">&ldquo;{reasoning}&rdquo;</p>
                        {factors.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-1">
                            {factors.slice(0, 5).map((f: any, idx: number) => (
                              <span
                                key={`${f.token}-${idx}`}
                                className="px-1.5 py-0.5 rounded bg-white text-indigo-900 border border-indigo-200 font-mono text-[10px]"
                              >
                                {f.token} ({f.impact >= 0 ? '+' : ''}
                                {Number(f.impact).toFixed(2)})
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <Select
                        value={suggestedPriority}
                        onChange={(e) =>
                          setPriorityOverrides((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        className="sm:w-44 h-9 text-xs"
                      >
                        <option value="LOW">Priority: LOW</option>
                        <option value="MEDIUM">Priority: MEDIUM</option>
                        <option value="HIGH">Priority: HIGH</option>
                        <option value="CRITICAL">Priority: CRITICAL</option>
                      </Select>
                      <Input
                        placeholder="Optional override/rejection reason..."
                        value={overrideReasons[item.id] || ''}
                        onChange={(e) =>
                          setOverrideReasons((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        className="flex-1 h-9 text-xs"
                      />
                    </div>

                    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-slate-200/60">
                      <span className="text-[11px] text-slate-400 flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5" />
                        Submitted {new Date(item.createdAt).toLocaleDateString()}
                      </span>

                      <div className="flex items-center gap-2 w-full sm:w-auto">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={processingId === item.id}
                          onClick={() => handleRejectSuggestion(item.id)}
                          className="w-full sm:w-auto text-xs text-rose-600 hover:bg-rose-50 border-rose-200"
                        >
                          <X className="w-3.5 h-3.5 mr-1" />
                          Not My Department
                        </Button>
                        <Button
                          variant="ai"
                          size="sm"
                          disabled={processingId === item.id}
                          onClick={() => handleConfirmSuggestion(item.id)}
                          className="w-full sm:w-auto text-xs"
                        >
                          {processingId === item.id ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                              Confirming...
                            </>
                          ) : (
                            <>
                              <Check className="w-3.5 h-3.5 mr-1" />
                              Confirm & Assign to My Dept
                            </>
                          )}
                        </Button>
                      </div>
                    </div>
                  </div>
                </AICard>
              );
            })}
          </div>
        )}
      </div>
    </AppShell>
  );
}

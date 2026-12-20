'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  Brain,
  Clock,
  Globe,
  History,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AICard } from '@/components/ui/ai-card';

export interface AiExplanationFactor {
  token: string;
  impact: number;
  direction: 'supports' | 'opposes';
}

export interface AiPredictionHistoryItem {
  id: string;
  eventType: string;
  modelName: string;
  modelVersion: string;
  provider: string;
  suggestedCategoryId?: string | null;
  suggestedDepartmentId?: string | null;
  suggestedPriority?: string | null;
  confidenceScore?: number | null;
  detectedLanguage?: string | null;
  summary?: string | null;
  explanationJson?: any;
  actorUser?: { id: string; name: string; role?: string | null } | null;
  notes?: string | null;
  inferenceMs?: number | null;
  createdAt: string;
}

export interface AiPredictionData {
  id?: string;
  suggestedCategoryId?: string | null;
  suggestedCategory?: { id?: string; name: string } | null;
  suggestedDepartmentId?: string | null;
  suggestedDepartment?: { id?: string; name: string } | null;
  suggestedPriority?: string | null;
  confidenceScore?: number | null;
  isRejected?: boolean;
  suggestedSummary?: string | null;
  detectedLanguage?: string | null;
  modelVersion?: string | null;
  explanationJson?: any;
  overriddenByUser?: { id?: string; name: string; role?: string | null } | null;
  overriddenAt?: string | null;
  overrideReason?: string | null;
  inferenceMs?: number | null;
  createdAt?: string | null;
  history?: AiPredictionHistoryItem[];
  rawResponse?: Record<string, any>;
}

interface ExplainableAiCardProps {
  complaintId: string;
  aiPrediction: AiPredictionData | null | undefined;
  complaintLanguage?: string | null;
  canReanalyze?: boolean;
  onUpdated?: () => void;
  title?: string;
}

const LANG_NAMES: Record<string, string> = {
  en: 'English',
  hi: 'Hindi / Hinglish',
  ta: 'Tamil',
  te: 'Telugu',
  kn: 'Kannada',
  ml: 'Malayalam',
  bn: 'Bengali',
};

export function ExplainableAiCard({
  complaintId,
  aiPrediction,
  complaintLanguage,
  canReanalyze = false,
  onUpdated,
  title = 'Explainable AI Triage & Intelligence',
}: ExplainableAiCardProps) {
  const [reanalyzing, setReanalyzing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [loadedHistory, setLoadedHistory] = useState<AiPredictionHistoryItem[] | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!aiPrediction) {
    return null;
  }

  const raw = aiPrediction.rawResponse || {};
  const explanation = aiPrediction.explanationJson || raw.explanation || {};
  const reasoning =
    explanation?.reasoning ||
    raw?.aiRouting?.reasoning ||
    raw?.reasoning ||
    raw?.recommendation ||
    null;

  const summary = aiPrediction.suggestedSummary || raw.summary || null;
  const langCode = aiPrediction.detectedLanguage || complaintLanguage || 'en';
  const langLabel = raw.languageLabel || LANG_NAMES[langCode] || langCode.toUpperCase();
  const provider = raw.provider || raw?.aiRouting?.provider || 'unknown';
  const modelVersion = aiPrediction.modelVersion || raw.modelVersion || null;
  const inferenceMs = aiPrediction.inferenceMs ?? null;
  const isFallback =
    provider === 'fallback' ||
    Boolean(raw?.aiRouting?.fallbackTriggered) ||
    Boolean(raw?.needsManualTriage) ||
    String(reasoning || '').toLowerCase().includes('fallback used');

  const factors: AiExplanationFactor[] = Array.isArray(explanation?.categoryFactors)
    ? explanation.categoryFactors
    : [];
  const priorityReasons: string[] = Array.isArray(explanation?.priorityReasons)
    ? explanation.priorityReasons
    : [];
  const runnerUp = explanation?.runnerUp || null;
  const historyList = loadedHistory ?? aiPrediction.history ?? [];

  async function handleReanalyze() {
    setReanalyzing(true);
    setError(null);
    try {
      const res = await fetch(`/api/complaints/${complaintId}/reanalyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Manual staff AI re-evaluation requested from complaint view.' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.message || 'Unable to re-run AI analysis.');
      }
      if (data?.historyEntry) {
        setLoadedHistory((prev) => [data.historyEntry, ...(prev ?? historyList)]);
      }
      if (onUpdated) {
        onUpdated();
      }
    } catch (err: any) {
      setError(err?.message || 'AI re-analysis failed.');
    } finally {
      setReanalyzing(false);
    }
  }

  async function handleToggleHistory() {
    const nextState = !showHistory;
    setShowHistory(nextState);
    if (nextState && loadedHistory === null) {
      setLoadingHistory(true);
      try {
        const res = await fetch(`/api/complaints/${complaintId}/ai-history`);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data?.history)) {
            setLoadedHistory(data.history);
          }
        }
      } catch {
        // Use embedded history slice on network error
      } finally {
        setLoadingHistory(false);
      }
    }
  }

  const confPct =
    typeof aiPrediction.confidenceScore === 'number'
      ? `${Math.round(aiPrediction.confidenceScore * 100)}%`
      : 'N/A';

  return (
    <AICard
      title={title}
      subtitle={`Model: ${raw.modelName || (provider === 'python-ml' ? 'Scikit-learn ML + Linear SHAP' : provider)}${modelVersion ? ` (${modelVersion})` : ''}${inferenceMs ? ` • ${inferenceMs}ms` : ''}`}
      badgeText={`${confPct} Confidence`}
      variant="subtle"
    >
      <div className="space-y-3 text-xs">
        {isFallback && (
          <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-800 font-semibold flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
            <span>AI unavailable - fallback used</span>
          </div>
        )}

        {aiPrediction.isRejected && (
          <div className="p-2.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 font-medium flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
            <span>
              Department recommendation was rejected by reviewer
              {aiPrediction.overrideReason ? `: "${aiPrediction.overrideReason}"` : '.'}
            </span>
          </div>
        )}

        {aiPrediction.overriddenAt && !aiPrediction.isRejected && (
          <div className="p-2.5 rounded-lg border border-indigo-200 bg-indigo-50/60 text-indigo-900 flex items-start gap-2">
            <ShieldCheck className="h-4 w-4 text-indigo-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">Human Override Recorded</span>
              {aiPrediction.overriddenByUser?.name ? ` by ${aiPrediction.overriddenByUser.name}` : ''}
              {aiPrediction.overrideReason ? ` — ${aiPrediction.overrideReason}` : ''}
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="p-2.5 rounded-lg border border-indigo-100 bg-white">
            <span className="text-slate-500 block text-[10px] uppercase">Suggested Category</span>
            <span className="font-bold text-slate-900">
              {aiPrediction.suggestedCategory?.name || 'Manual Triage Needed'}
            </span>
          </div>
          <div className="p-2.5 rounded-lg border border-indigo-100 bg-white">
            <span className="text-slate-500 block text-[10px] uppercase">Suggested Dept</span>
            <span className="font-bold text-slate-900">
              {aiPrediction.suggestedDepartment?.name || 'Unmapped'}
            </span>
          </div>
          <div className="p-2.5 rounded-lg border border-indigo-100 bg-white">
            <span className="text-slate-500 block text-[10px] uppercase">Suggested Priority</span>
            <span className="font-bold text-slate-900">
              {aiPrediction.suggestedPriority || 'Pending'}
            </span>
          </div>
          <div className="p-2.5 rounded-lg border border-indigo-100 bg-white">
            <span className="text-slate-500 block text-[10px] uppercase flex items-center gap-1">
              <Globe className="h-3 w-3" /> Language
            </span>
            <span className="font-bold text-slate-900">
              {langLabel}
              {raw.isCodeMixed ? ' (Code-Mixed)' : ''}
            </span>
          </div>
        </div>

        {summary && (
          <div className="p-3 rounded-lg border border-slate-200 bg-white space-y-1">
            <span className="font-semibold text-slate-700 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
              AI Complaint Summary
            </span>
            <p className="text-slate-800 leading-relaxed">{summary}</p>
          </div>
        )}

        {reasoning && (
          <div className="p-3 rounded-lg border border-indigo-100 bg-white/90 space-y-2">
            <span className="font-semibold text-indigo-950 flex items-center gap-1.5">
              <Brain className="h-3.5 w-3.5 text-indigo-600" />
              Explainable AI Reasoning & Signals
            </span>
            <p className="text-slate-700 leading-relaxed">{reasoning}</p>

            {factors.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {factors.map((f, idx) => (
                  <Badge
                    key={`${f.token}-${idx}`}
                    variant="outline"
                    className={
                      f.direction === 'supports'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200 font-mono text-[11px]'
                        : 'bg-slate-50 text-slate-600 border-slate-200 font-mono text-[11px]'
                    }
                  >
                    {f.token} ({f.impact >= 0 ? '+' : ''}
                    {f.impact.toFixed(2)})
                  </Badge>
                ))}
              </div>
            )}

            {priorityReasons.length > 0 && (
              <ul className="list-disc list-inside text-[11px] text-slate-600 space-y-0.5 pt-1">
                {priorityReasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            )}

            {runnerUp?.category && (
              <p className="text-[11px] text-slate-500">
                Secondary candidate: {runnerUp.category} ({Math.round(runnerUp.confidence * 100)}%)
              </p>
            )}
          </div>
        )}

        {error && <p className="text-rose-700 font-medium">{error}</p>}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleToggleHistory}
            className="h-8 text-xs"
          >
            <History className="h-3.5 w-3.5 mr-1.5" />
            {showHistory ? 'Hide Prediction History' : `Prediction History (${historyList.length})`}
          </Button>

          {canReanalyze && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleReanalyze}
              disabled={reanalyzing}
              className="h-8 text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${reanalyzing ? 'animate-spin' : ''}`} />
              {reanalyzing ? 'Analyzing...' : 'Re-run AI Analysis'}
            </Button>
          )}
        </div>

        {showHistory && (
          <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
            <div className="font-semibold text-slate-700 flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-slate-500" />
              Prediction & Override Audit Trail
            </div>
            {loadingHistory ? (
              <p className="text-slate-400">Loading prediction history...</p>
            ) : historyList.length === 0 ? (
              <p className="text-slate-400">No historical events recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {historyList.map((entry) => (
                  <div key={entry.id} className="py-2 first:pt-0 last:pb-0 space-y-0.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800">{entry.eventType}</span>
                      <span className="text-[11px] text-slate-400">
                        {new Date(entry.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600">
                      {entry.modelName} ({entry.provider})
                      {typeof entry.confidenceScore === 'number'
                        ? ` • ${Math.round(entry.confidenceScore * 100)}% conf`
                        : ''}
                      {entry.suggestedPriority ? ` • ${entry.suggestedPriority}` : ''}
                      {entry.actorUser?.name ? ` • By ${entry.actorUser.name}` : ''}
                    </div>
                    {entry.notes && <p className="text-[11px] text-slate-500 italic">{entry.notes}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </AICard>
  );
}

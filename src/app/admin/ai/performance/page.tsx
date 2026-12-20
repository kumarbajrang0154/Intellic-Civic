'use client';

import React, { useEffect, useState } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { PageHeader } from '@/components/admin/page-header';
import { StatCard } from '@/components/admin/stat-card';
import { Bot, CheckCircle2, Cpu, TrendingUp, XCircle } from 'lucide-react';

interface Complaint {
  status: string;
  priority: string | null;
  categoryId: string | null;
  language?: string | null;
  aiPrediction?: {
    isRejected: boolean;
    overriddenAt?: string | null;
    suggestedPriority?: string | null;
    confidenceScore?: number | null;
    detectedLanguage?: string | null;
    modelVersion?: string | null;
    inferenceMs?: number | null;
    suggestedCategory?: { name: string } | null;
    suggestedDepartment?: { name: string } | null;
  } | null;
}

interface AiHealthPayload {
  ok: boolean;
  provider?: string;
  model?: string;
  mlEngine?: {
    ok: boolean;
    model: string | null;
    version: string | null;
    duplicateVersion?: string | null;
    duplicateBackend?: string | null;
    duplicateEmbedderCached?: boolean;
    visionVersion?: string | null;
    visionWeightsCached?: boolean;
    rssMb: number | null;
    latencyMs: number;
    error?: string;
  };
}

export default function AiPerformancePage() {
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [aiHealth, setAiHealth] = useState<AiHealthPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState({ name: 'Admin', role: 'ADMIN' });

  useEffect(() => {
    async function load() {
      try {
        const [cRes, meRes, healthRes] = await Promise.all([
          fetch('/api/complaints?limit=500'),
          fetch('/api/auth/me'),
          fetch('/api/admin/ai-health'),
        ]);
        if (cRes.ok) {
          const data = await cRes.json();
          setComplaints(data.data || []);
        }
        if (meRes.ok) {
          const me = await meRes.json();
          setUser({ name: me.user?.name || 'Admin', role: me.user?.role || 'ADMIN' });
        }
        if (healthRes.ok) {
          setAiHealth(await healthRes.json());
        }
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  const withAi = complaints.filter((c) => c.aiPrediction);
  const total = withAi.length;
  const rejected = withAi.filter((c) => c.aiPrediction?.isRejected).length;
  const overridden = withAi.filter((c) => !c.aiPrediction?.isRejected && Boolean(c.aiPrediction?.overriddenAt)).length;
  const accepted = Math.max(0, total - rejected - overridden);
  const scored = withAi.filter((c) => typeof c.aiPrediction?.confidenceScore === 'number');
  const avgConf =
    scored.length > 0
      ? Math.round(
          (scored.reduce((s, c) => s + (c.aiPrediction?.confidenceScore ?? 0), 0) / scored.length) * 100,
        )
      : 0;
  const acceptanceRate = total > 0 ? Math.round((accepted / total) * 100) : 0;

  const confBuckets = [
    { label: '>= 80%', min: 0.8, max: 1.01, color: 'bg-emerald-400' },
    { label: '60-79%', min: 0.6, max: 0.8, color: 'bg-amber-400' },
    { label: '< 60%', min: 0, max: 0.6, color: 'bg-red-400' },
  ];
  const confDist = confBuckets.map((b) => ({
    ...b,
    count: scored.filter(
      (c) =>
        (c.aiPrediction?.confidenceScore ?? 0) >= b.min &&
        (c.aiPrediction?.confidenceScore ?? 0) < b.max,
    ).length,
  }));
  const confMax = Math.max(...confDist.map((b) => b.count), 1);

  const langCounts: Record<string, number> = {};
  withAi.forEach((c) => {
    const lang = (c.aiPrediction?.detectedLanguage || c.language || 'unknown').toUpperCase();
    langCounts[lang] = (langCounts[lang] || 0) + 1;
  });

  return (
    <AppShell user={{ name: user.name, role: user.role as any }}>
      <div className="space-y-6">
        <PageHeader
          title="AI Performance"
          description="Live ML + LLM triage accuracy, confidence score distribution, override rate, and service diagnostics"
        />

        {aiHealth?.mlEngine && (
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${aiHealth.mlEngine.ok ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'}`}>
                <Cpu className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  Python ML Engine: {aiHealth.mlEngine.ok ? 'Online' : 'Offline (TS/LLM Failover Active)'}
                </div>
                <div className="text-xs text-slate-500">
                  {aiHealth.mlEngine.model || 'No ML service reachable'}
                  {aiHealth.mlEngine.version ? ` (${aiHealth.mlEngine.version})` : ''}
                  {aiHealth.mlEngine.duplicateVersion
                    ? ` • Semantic Duplicates: ${aiHealth.mlEngine.duplicateEmbedderCached ? 'all-MiniLM-L6-v2 (Local)' : aiHealth.mlEngine.duplicateBackend}`
                    : ''}
                  {aiHealth.mlEngine.visionVersion
                    ? ` • Vision CV: ${aiHealth.mlEngine.visionWeightsCached ? 'YOLOv8n + OpenCV (Cached)' : aiHealth.mlEngine.visionVersion}`
                    : ''}
                  {typeof aiHealth.mlEngine.rssMb === 'number' ? ` • ${aiHealth.mlEngine.rssMb} MB RSS` : ''}
                </div>
              </div>
            </div>
            <div className="text-xs text-slate-500">
              LLM Failover: <span className="font-semibold text-slate-800">{aiHealth.ok ? `${aiHealth.provider} (${aiHealth.model})` : 'Fallback / Unconfigured'}</span>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            title="AI Processed"
            value={loading ? '—' : total}
            description={`${complaints.length} total complaints`}
            icon={Bot}
            iconColor="text-ic-action"
            iconBg="bg-blue-50"
          />
          <StatCard
            title="Accepted As-Is"
            value={loading ? '—' : accepted}
            description={`${acceptanceRate}% unedited acceptance`}
            icon={CheckCircle2}
            iconColor="text-emerald-600"
            iconBg="bg-emerald-50"
          />
          <StatCard
            title="Overridden / Rejected"
            value={loading ? '—' : rejected + overridden}
            description={`${overridden} overridden, ${rejected} rejected`}
            icon={XCircle}
            iconColor="text-red-600"
            iconBg="bg-red-50"
          />
          <StatCard
            title="Avg. Confidence"
            value={loading ? '—' : `${avgConf}%`}
            description={`Mean across ${scored.length} scored predictions`}
            icon={TrendingUp}
            iconColor="text-amber-600"
            iconBg="bg-amber-50"
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <h2 className="text-base font-semibold text-slate-800 mb-1">Confidence Score Distribution</h2>
            <p className="text-xs text-slate-400 mb-5">
              Distribution across calibrated model probability bands
            </p>
            <div className="flex items-end gap-8 h-32">
              {confDist.map((b) => (
                <div key={b.label} className="flex-1 flex flex-col items-center gap-2">
                  <div className="w-full flex items-end justify-center" style={{ height: '90px' }}>
                    <div
                      className={`w-full rounded-t transition-all duration-500 ${b.color}`}
                      style={{
                        height: `${Math.round((b.count / confMax) * 90)}px`,
                        minHeight: b.count > 0 ? '6px' : '0',
                      }}
                    />
                  </div>
                  <div className="text-center">
                    <div className="text-sm font-bold text-slate-700">{b.count}</div>
                    <div className="text-[10px] text-slate-400">{b.label}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <h2 className="text-base font-semibold text-slate-800 mb-4">Human Review & Language Mix</h2>
            <div className="flex flex-col sm:flex-row gap-6 items-start sm:items-center">
              <div className="relative w-28 h-28 flex items-center justify-center shrink-0">
                <svg className="w-28 h-28 transform -rotate-90" viewBox="0 0 36 36">
                  <path
                    className="text-slate-100"
                    strokeWidth="3.8"
                    stroke="currentColor"
                    fill="none"
                    d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                  />
                  <path
                    className="text-emerald-500"
                    strokeDasharray={`${acceptanceRate}, 100`}
                    strokeWidth="3.8"
                    strokeLinecap="round"
                    stroke="currentColor"
                    fill="none"
                    d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                  />
                </svg>
                <div className="absolute text-center">
                  <div className="text-xl font-bold text-slate-900">{acceptanceRate}%</div>
                </div>
              </div>
              <div className="space-y-2.5 flex-1 w-full">
                <div className="flex items-center gap-3 text-sm">
                  <div className="w-3 h-3 rounded-sm bg-emerald-400 shrink-0" />
                  <span className="text-slate-600">Accepted without override</span>
                  <span className="ml-auto font-semibold text-slate-800">{accepted}</span>
                </div>
                <div className="flex items-center gap-3 text-sm">
                  <div className="w-3 h-3 rounded-sm bg-amber-400 shrink-0" />
                  <span className="text-slate-600">Human overridden</span>
                  <span className="ml-auto font-semibold text-slate-800">{overridden}</span>
                </div>
                <div className="flex items-center gap-3 text-sm">
                  <div className="w-3 h-3 rounded-sm bg-red-400 shrink-0" />
                  <span className="text-slate-600">Rejected by department</span>
                  <span className="ml-auto font-semibold text-slate-800">{rejected}</span>
                </div>
                {Object.keys(langCounts).length > 0 && (
                  <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-1.5">
                    {Object.entries(langCounts).map(([lang, count]) => (
                      <span key={lang} className="text-[11px] bg-slate-100 text-slate-700 px-2 py-0.5 rounded font-mono">
                        {lang}: {count}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}

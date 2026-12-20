'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { GitMerge, Layers, RefreshCw, ExternalLink, CheckCircle2, XCircle, MapPin } from 'lucide-react';
import { toast } from 'sonner';
import { AppShell } from '@/components/layout/app-shell';
import { PageHeader } from '@/components/admin/page-header';
import { StatCard } from '@/components/admin/stat-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

interface ClusterRecord {
  id: string;
  clusterCode: string;
  title: string;
  primaryComplaintId: string | null;
  categoryName: string | null;
  departmentName: string | null;
  centroidLatitude: number | null;
  centroidLongitude: number | null;
  memberCount: number;
  members: Array<{
    id: string;
    ticketId: string;
    title: string;
    status: string;
    priority: string | null;
  }>;
}

interface PendingMatchRecord {
  id: string;
  similarityScore: number;
  semanticScore: number;
  lexicalScore: number;
  categoryMatch: boolean;
  geoDistanceMeters: number | null;
  reasons: string[];
  cautions: string[];
  complaint: { id: string; ticketId: string; title: string; status: string; departmentName: string | null };
  matchedComplaint: { id: string; ticketId: string; title: string; status: string; departmentName: string | null };
}

export default function AdminDuplicateClustersPage() {
  const [clusters, setClusters] = useState<ClusterRecord[]>([]);
  const [pendingMatches, setPendingMatches] = useState<PendingMatchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [user, setUser] = useState({ name: 'Admin', role: 'ADMIN' });

  async function loadData() {
    setLoading(true);
    try {
      const [meRes, clRes] = await Promise.all([
        fetch('/api/auth/me'),
        fetch('/api/admin/duplicates/clusters'),
      ]);
      if (meRes.ok) {
        const me = await meRes.json();
        setUser({ name: me.user?.name || 'Admin', role: me.user?.role || 'ADMIN' });
      }
      if (clRes.ok) {
        const data = await clRes.json();
        setClusters(data.clusters || []);
        setPendingMatches(data.pendingMatches || []);
      }
    } catch {
      toast.error('Failed to load duplicate clusters.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  async function handleQuickReview(
    complaintId: string,
    matchedComplaintId: string,
    action: 'LINK_RELATED' | 'DISMISS',
  ) {
    setBusyKey(`${complaintId}-${matchedComplaintId}-${action}`);
    try {
      const res = await fetch(`/api/admin/complaints/${complaintId}/duplicates/review`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matchedComplaintId, action }),
      });
      if (!res.ok) {
        toast.error('Failed to update duplicate decision.');
        return;
      }
      toast.success(action === 'LINK_RELATED' ? 'Linked into issue cluster.' : 'Match dismissed.');
      await loadData();
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <AppShell user={{ name: user.name, role: user.role as any }}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PageHeader
            title="Semantic Duplicate Clusters"
            description="Review candidate duplicate complaints detected via Sentence-Transformer embeddings, geo proximity, and temporal decay"
          />
          <Button variant="outline" size="sm" onClick={loadData} disabled={loading} className="gap-1.5">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <StatCard
            title="Active Issue Clusters"
            value={loading ? '—' : clusters.length}
            description="Grouped related citizen reports"
            icon={Layers}
            iconColor="text-indigo-600"
            iconBg="bg-indigo-50"
          />
          <StatCard
            title="Pending Duplicate Pairs"
            value={loading ? '—' : pendingMatches.length}
            description="Awaiting human officer/head decision"
            icon={GitMerge}
            iconColor="text-amber-600"
            iconBg="bg-amber-50"
          />
          <StatCard
            title="Clustered Reports"
            value={loading ? '—' : clusters.reduce((s, c) => s + c.memberCount, 0)}
            description="Individual tickets preserved inside clusters"
            icon={CheckCircle2}
            iconColor="text-emerald-600"
            iconBg="bg-emerald-50"
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <GitMerge className="h-4 w-4 text-amber-600" />
              Pending Semantic Matches
            </h2>
            {loading ? (
              <p className="text-xs text-slate-500 py-6 text-center">Loading pending duplicate pairs...</p>
            ) : pendingMatches.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No pending duplicate candidates in the review queue.
              </p>
            ) : (
              <div className="space-y-3">
                {pendingMatches.map((m) => (
                  <div key={m.id} className="rounded-lg border border-slate-200 p-3.5 space-y-2 bg-slate-50/40">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-amber-900 bg-amber-100 border border-amber-200 px-2 py-0.5 rounded">
                        {Math.round(m.similarityScore * 100)}% Match (Sem {Math.round(m.semanticScore * 100)}%)
                      </span>
                      {m.geoDistanceMeters !== null && (
                        <span className="text-[11px] font-mono text-slate-600 flex items-center gap-1">
                          <MapPin className="h-3 w-3" />
                          {Math.round(m.geoDistanceMeters)}m apart
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      <div className="p-2 bg-white rounded border border-slate-200">
                        <Link
                          href={`/admin/complaints/${m.complaint.id}`}
                          className="font-mono font-bold text-ic-blue hover:underline inline-flex items-center gap-1"
                        >
                          #{m.complaint.ticketId} <ExternalLink className="h-3 w-3" />
                        </Link>
                        <p className="font-medium text-slate-800 line-clamp-2 mt-0.5">{m.complaint.title}</p>
                      </div>
                      <div className="p-2 bg-white rounded border border-slate-200">
                        <Link
                          href={`/admin/complaints/${m.matchedComplaint.id}`}
                          className="font-mono font-bold text-ic-blue hover:underline inline-flex items-center gap-1"
                        >
                          #{m.matchedComplaint.ticketId} <ExternalLink className="h-3 w-3" />
                        </Link>
                        <p className="font-medium text-slate-800 line-clamp-2 mt-0.5">
                          {m.matchedComplaint.title}
                        </p>
                      </div>
                    </div>
                    {m.reasons.length > 0 && (
                      <p className="text-[11px] text-emerald-700">{m.reasons.join(' · ')}</p>
                    )}
                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyKey !== null}
                        onClick={() => handleQuickReview(m.complaint.id, m.matchedComplaint.id, 'LINK_RELATED')}
                        className="h-7 text-xs gap-1 border-indigo-300 text-indigo-800"
                      >
                        <Layers className="h-3 w-3" /> Link Cluster
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyKey !== null}
                        onClick={() => handleQuickReview(m.complaint.id, m.matchedComplaint.id, 'DISMISS')}
                        className="h-7 text-xs gap-1 text-slate-600 ml-auto"
                      >
                        <XCircle className="h-3 w-3" /> Dismiss
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Layers className="h-4 w-4 text-indigo-600" />
              Grouped Incident Clusters
            </h2>
            {loading ? (
              <p className="text-xs text-slate-500 py-6 text-center">Loading active issue clusters...</p>
            ) : clusters.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No grouped incident clusters yet. Link related reports from any complaint detail page.
              </p>
            ) : (
              <div className="space-y-3">
                {clusters.map((c) => (
                  <div key={c.id} className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-indigo-900">{c.clusterCode}</span>
                      <Badge variant="outline" className="text-[10px] bg-white border-indigo-200">
                        {c.memberCount} reports
                      </Badge>
                    </div>
                    <p className="text-xs font-semibold text-slate-900">{c.title}</p>
                    <p className="text-[11px] text-slate-500">
                      {c.categoryName || 'General'} • {c.departmentName || 'Pending Dept'}
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {c.members.map((mem) => (
                        <Link
                          key={mem.id}
                          href={`/admin/complaints/${mem.id}`}
                          className="rounded bg-white border border-indigo-200 px-2 py-0.5 text-[11px] font-mono text-slate-700 hover:bg-indigo-100"
                        >
                          #{mem.ticketId} ({mem.status})
                        </Link>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}

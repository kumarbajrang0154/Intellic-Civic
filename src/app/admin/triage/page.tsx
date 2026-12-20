'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Building2, Check, Globe, RefreshCw, Sparkles } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { PriorityBadge } from '@/components/admin/priority-badge';
import { getStaffComplaintText } from '@/lib/complaint-language';
import { useStaffComplaintLanguage } from '@/lib/use-staff-language';
import { OriginalLanguageBadge } from '@/components/ui/original-language-badge';

interface Department {
  id: string;
  name: string;
}

interface Complaint {
  id: string;
  ticketId: string;
  title: string;
  description: string;
  language?: string | null;
  titleEn?: string | null;
  descriptionEn?: string | null;
  status: string;
  priority?: string | null;
  createdAt: string;
  category?: { name: string };
  aiPrediction?: {
    suggestedCategory?: { id?: string; name: string } | null;
    suggestedDepartmentId?: string | null;
    suggestedDepartment?: { id?: string; name: string } | null;
    suggestedPriority?: string | null;
    confidenceScore?: number | null;
    isRejected?: boolean;
    suggestedSummary?: string | null;
    detectedLanguage?: string | null;
    overrideReason?: string | null;
    explanationJson?: {
      reasoning?: string;
      categoryFactors?: Array<{ token: string; impact: number; direction: string }>;
    } | null;
    rawResponse?: Record<string, any>;
  } | null;
}

export default function AdminTriagePage() {
  const staffLanguage = useStaffComplaintLanguage();
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [selectedDepts, setSelectedDepts] = useState<Record<string, string>>({});
  const [overrideReasons, setOverrideReasons] = useState<Record<string, string>>({});
  const [user, setUser] = useState({ name: 'Super Admin', role: 'SUPER_ADMIN' });

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => r.json())
      .then((me) => {
        if (me.user) {
          setUser({ name: me.user.name || 'Super Admin', role: me.user.role || 'SUPER_ADMIN' });
        }
      })
      .catch(() => {});
    fetchData();
  }, []);

  async function fetchData() {
    setLoading(true);
    try {
      const [cmpRes, deptRes] = await Promise.all([
        fetch('/api/complaints?needsTriage=true&limit=50'),
        fetch('/api/departments'),
      ]);

      if (cmpRes.ok) {
        const cmpData = await cmpRes.json();
        const items: Complaint[] = cmpData.data || [];
        setComplaints(items);

        // Pre-populate dropdown with AI recommendation when available and not rejected
        const initialSel: Record<string, string> = {};
        items.forEach((c) => {
          if (c.aiPrediction?.suggestedDepartmentId && !c.aiPrediction.isRejected) {
            initialSel[c.id] = c.aiPrediction.suggestedDepartmentId;
          }
        });
        setSelectedDepts((prev) => ({ ...initialSel, ...prev }));
      }
      if (deptRes.ok) {
        const deptData = await deptRes.json();
        setDepartments(Array.isArray(deptData) ? deptData : deptData.data || []);
      }
    } catch (err) {
      console.error('Failed to load triage data:', err);
    } finally {
      setLoading(false);
    }
  }

  async function handleManualAssign(complaintId: string) {
    const deptId = selectedDepts[complaintId];
    if (!deptId) return;

    const note = overrideReasons[complaintId]?.trim();
    setAssigningId(complaintId);
    try {
      const res = await fetch(`/api/complaints/${complaintId}/assign`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          departmentId: deptId,
          ...(note ? { notes: note } : {}),
        }),
      });

      if (res.ok) {
        setComplaints((prev) => prev.filter((c) => c.id !== complaintId));
      }
    } catch (err) {
      console.error('Failed to assign department:', err);
    } finally {
      setAssigningId(null);
    }
  }

  return (
    <AppShell user={{ name: user.name, role: user.role as any }}>
      <div className="space-y-6 p-6 max-w-7xl mx-auto">
        <div className="flex justify-between items-center">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Admin Triage Queue
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Review AI triage predictions, inspect explanations, and confirm or override department allocation
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={fetchData} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>

        {loading ? (
          <div className="p-12 text-center text-slate-500">Loading triage queue...</div>
        ) : complaints.length === 0 ? (
          <Card className="border p-12 text-center">
            <Check className="w-12 h-12 text-emerald-500 mx-auto mb-3" />
            <h3 className="text-lg font-semibold text-slate-800">Triage Queue Clear!</h3>
            <p className="text-slate-500 text-sm mt-1">
              All complaints have been allocated to active departments.
            </p>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4">
            {complaints.map((c) => {
              const selectedDept = selectedDepts[c.id] || '';
              const ai = c.aiPrediction;
              const { displayTitle, displayDescription, isTitleFallback, isDescFallback } = getStaffComplaintText(c, staffLanguage);
              const summary = ai?.suggestedSummary || ai?.rawResponse?.summary;
              const reasoning =
                ai?.explanationJson?.reasoning ||
                ai?.rawResponse?.explanation?.reasoning ||
                ai?.rawResponse?.aiRouting?.reasoning;
              const factors = ai?.explanationJson?.categoryFactors || [];
              const langCode = ai?.detectedLanguage || c.language || 'en';
              const isOverriding = Boolean(
                selectedDept && ai?.suggestedDepartmentId && selectedDept !== ai.suggestedDepartmentId,
              );

              return (
                <Card key={c.id} className="border shadow-sm bg-white">
                  <CardHeader className="pb-3">
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                            {c.ticketId}
                          </span>
                          <span className="text-xs bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full font-medium">
                            Needs Triage
                          </span>
                          {ai?.suggestedPriority && <PriorityBadge priority={ai.suggestedPriority} />}
                          <span className="inline-flex items-center gap-1 text-[11px] bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full">
                            <Globe className="w-3 h-3" /> {langCode.toUpperCase()}
                          </span>
                          {ai?.isRejected && (
                            <span className="text-xs bg-rose-100 text-rose-800 px-2 py-0.5 rounded-full font-medium">
                              Dept Rejected
                            </span>
                          )}
                        </div>
                        <Link href={`/admin/complaints/${c.id}`}>
                          <CardTitle className="text-lg font-bold text-slate-900 mt-1 hover:text-blue-600 flex items-center gap-2">
                            <span>{displayTitle}</span>
                            {isTitleFallback && <OriginalLanguageBadge />}
                          </CardTitle>
                        </Link>
                      </div>
                      <span className="text-xs text-slate-500">
                        {new Date(c.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <p className="text-sm text-slate-600 line-clamp-2">
                      {displayDescription}
                      {isDescFallback && <OriginalLanguageBadge className="ml-1.5" />}
                    </p>

                    {ai ? (
                      <div className="p-3 bg-slate-50 border rounded-md text-xs space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-semibold text-slate-700 flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                            <span>Explainable AI Assessment</span>
                          </div>
                          {typeof ai.confidenceScore === 'number' && (
                            <span className="font-semibold text-indigo-700">
                              Confidence: {Math.round(ai.confidenceScore * 100)}%
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-600">
                          <div>
                            Suggested Category:{' '}
                            <span className="font-medium text-slate-900">
                              {ai.suggestedCategory?.name || 'Uncategorized'}
                            </span>
                          </div>
                          <div>
                            Suggested Dept:{' '}
                            <span className="font-medium text-slate-900">
                              {ai.suggestedDepartment?.name || 'Unmapped'}
                            </span>
                          </div>
                        </div>
                        {summary && (
                          <div className="text-slate-700 bg-white border border-slate-200 rounded p-2">
                            <span className="font-semibold">Summary: </span>
                            {summary}
                          </div>
                        )}
                        {reasoning && <p className="text-slate-600 italic">{reasoning}</p>}
                        {factors.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {factors.slice(0, 5).map((f, idx) => (
                              <span
                                key={`${f.token}-${idx}`}
                                className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${
                                  f.direction === 'supports'
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : 'bg-white text-slate-500 border-slate-200'
                                }`}
                              >
                                {f.token} ({f.impact >= 0 ? '+' : ''}
                                {f.impact.toFixed(2)})
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="p-2.5 bg-slate-50 border rounded-md text-xs text-slate-500">
                        No automated AI prediction attached to this complaint yet.
                      </div>
                    )}

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2 border-t">
                      <div className="flex-1 min-w-[200px]">
                        <Select
                          value={selectedDept}
                          onChange={(e) =>
                            setSelectedDepts((prev) => ({ ...prev, [c.id]: e.target.value }))
                          }
                        >
                          <option value="">Select Target Department</option>
                          {departments.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div className="flex-1 min-w-[180px]">
                        <Input
                          placeholder={isOverriding ? 'Reason for overriding AI suggestion...' : 'Optional triage note...'}
                          value={overrideReasons[c.id] || ''}
                          onChange={(e) =>
                            setOverrideReasons((prev) => ({ ...prev, [c.id]: e.target.value }))
                          }
                        />
                      </div>
                      <Button
                        className="bg-blue-600 hover:bg-blue-700 text-white"
                        disabled={!selectedDept || assigningId === c.id}
                        onClick={() => handleManualAssign(c.id)}
                      >
                        <Building2 className="w-4 h-4 mr-2" />
                        {assigningId === c.id
                          ? 'Assigning...'
                          : isOverriding
                          ? 'Override & Assign'
                          : 'Assign Department'}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </AppShell>
  );
}

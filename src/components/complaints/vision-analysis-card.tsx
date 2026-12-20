'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Eye,
  Loader2,
  ScanSearch,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

interface VisionDetection {
  className: string;
  label: string;
  confidence: number;
  bbox: [number, number, number, number];
  areaPct: number;
  suggestedCategory: string;
  suggestedDepartment: string;
}

interface VisionSourceItem {
  sourceId: string;
  evidenceId: string | null;
  imageSourceType: 'INTAKE_IMAGE' | 'EVIDENCE_BEFORE' | 'EVIDENCE_DURING' | 'EVIDENCE_AFTER';
  label: string;
  imageUrl: string;
  uploadedAt: string;
}

interface PersistedVisionAnalysis {
  id: string;
  evidenceId: string | null;
  imageSourceType: string;
  imageUrlHash: string;
  imageUrlPreview: string | null;
  modelName: string;
  modelVersion: string;
  provider: string;
  status: string;
  predictedClass: string | null;
  suggestedCategory: string | null;
  suggestedDepartment: string | null;
  detectionCount: number;
  topConfidence: number | null;
  imageWidth: number | null;
  imageHeight: number | null;
  sharpnessScore: number | null;
  brightnessScore: number | null;
  isBlurry: boolean;
  isPoorLighting: boolean;
  detectionsJson: VisionDetection[] | null;
  qualityNotesJson: string[] | null;
  inferenceMs: number | null;
  analyzedAt: string;
}

interface VisionAnalysisCardProps {
  complaintId: string;
  canAnalyze?: boolean;
}

function classColor(className: string): { stroke: string; bg: string; badge: string } {
  switch (className) {
    case 'pothole':
      return {
        stroke: '#DC2626',
        bg: 'rgba(220, 38, 38, 0.14)',
        badge: 'bg-rose-100 text-rose-800 border-rose-200',
      };
    case 'garbage_accumulation':
      return {
        stroke: '#D98E2B',
        bg: 'rgba(217, 142, 43, 0.16)',
        badge: 'bg-amber-100 text-amber-800 border-amber-200',
      };
    case 'infrastructure_damage':
      return {
        stroke: '#3468A1',
        bg: 'rgba(52, 104, 161, 0.16)',
        badge: 'bg-blue-100 text-blue-800 border-blue-200',
      };
    default:
      return {
        stroke: '#475569',
        bg: 'rgba(71, 85, 105, 0.14)',
        badge: 'bg-slate-100 text-slate-800 border-slate-200',
      };
  }
}

function statusBadgeStyle(status: string): string {
  switch (status) {
    case 'DETECTED':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'POOR_IMAGE_QUALITY':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'NO_TRAINED_DETECTION':
      return 'bg-slate-100 text-slate-700 border-slate-200';
    default:
      return 'bg-rose-50 text-rose-700 border-rose-200';
  }
}

export function VisionAnalysisCard({
  complaintId,
  canAnalyze = true,
}: VisionAnalysisCardProps) {
  const [sources, setSources] = useState<VisionSourceItem[]>([]);
  const [analyses, setAnalyses] = useState<PersistedVisionAnalysis[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string>('');
  const [scopeNote, setScopeNote] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [running, setRunning] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const loadVision = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/complaints/${complaintId}/vision`, {
        headers: { 'x-handled-inline': 'true' },
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        setError(errBody.error || errBody.message || 'Unable to load computer vision analysis.');
        return;
      }
      const data = await res.json();
      const loadedSources: VisionSourceItem[] = data.sources || [];
      setSources(loadedSources);
      setAnalyses(data.analyses || []);
      setScopeNote(data.scopeNote || '');
      if (loadedSources.length > 0) {
        setSelectedSourceId((prev) =>
          prev && loadedSources.some((s) => s.sourceId === prev) ? prev : loadedSources[0].sourceId,
        );
      }
    } catch {
      setError('Network error loading image analysis records.');
    } finally {
      setLoading(false);
    }
  }, [complaintId]);

  useEffect(() => {
    loadVision();
  }, [loadVision]);

  const activeSource = sources.find((s) => s.sourceId === selectedSourceId) ?? sources[0] ?? null;

  const activeAnalysis =
    (activeSource &&
      analyses.find((a) =>
        activeSource.evidenceId
          ? a.evidenceId === activeSource.evidenceId
          : a.imageSourceType === activeSource.imageSourceType,
      )) ??
    analyses[0] ??
    null;

  async function handleRunCvScan() {
    if (!activeSource) return;
    setRunning(true);
    setError(null);
    try {
      const res = await fetch(`/api/complaints/${complaintId}/vision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-handled-inline': 'true',
        },
        body: JSON.stringify({
          evidenceId: activeSource.evidenceId || undefined,
          imageSourceType: activeSource.imageSourceType,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error || 'Failed to run CV detection on selected photo.');
        return;
      }
      toast.success(
        json.cvResult?.status === 'DETECTED'
          ? `Detected ${json.cvResult.predictedLabel} (${Math.round((json.cvResult.topConfidence || 0) * 100)}%)`
          : 'Computer vision image quality & detection inspection completed.',
      );
      await loadVision();
    } catch {
      toast.error('Failed to contact Computer Vision endpoint.');
    } finally {
      setRunning(false);
    }
  }

  const detections: VisionDetection[] = Array.isArray(activeAnalysis?.detectionsJson)
    ? activeAnalysis!.detectionsJson
    : [];
  const qualityNotes: string[] = Array.isArray(activeAnalysis?.qualityNotesJson)
    ? activeAnalysis!.qualityNotesJson
    : [];

  return (
    <Card className="border-[#E5E2D9] bg-white shadow-xs">
      <CardHeader className="pb-3 flex flex-row flex-wrap items-center justify-between gap-2 border-b border-slate-100">
        <div>
          <CardTitle className="text-sm font-bold flex items-center gap-2 text-[#131E20]">
            <ScanSearch className="h-4 w-4 text-[#3468A1]" />
            AI Computer Vision & Evidence Inspection
          </CardTitle>
          <CardDescription className="text-xs">
            YOLOv8n trained civic detection (`pothole`, `garbage_accumulation`, `infrastructure_damage`) + OpenCV photo quality checks.
          </CardDescription>
        </div>

        {canAnalyze && activeSource && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={running || loading}
            onClick={handleRunCvScan}
            className="h-8 text-xs gap-1.5"
          >
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 text-[#3468A1]" />}
            {running ? 'Analyzing...' : activeAnalysis ? 'Re-Inspect Photo' : 'Inspect with CV'}
          </Button>
        )}
      </CardHeader>

      <CardContent className="p-4 space-y-4">
        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {loading && sources.length === 0 ? (
          <div className="text-xs text-slate-500 py-4 text-center">Loading photo analysis history...</div>
        ) : sources.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500 text-center">
            No complaint photographs or evidence attachments found on this ticket.
          </div>
        ) : (
          <>
            {sources.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {sources.map((src) => {
                  const active = src.sourceId === activeSource?.sourceId;
                  return (
                    <button
                      key={src.sourceId}
                      type="button"
                      onClick={() => setSelectedSourceId(src.sourceId)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium border transition-colors ${
                        active
                          ? 'bg-[#3468A1] text-white border-[#3468A1]'
                          : 'bg-[#F9F8F6] text-[#131E20] border-[#E5E2D9] hover:bg-slate-100'
                      }`}
                    >
                      <Camera className="h-3 w-3 inline mr-1" />
                      {src.label}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
              {/* Image Preview + Bounding Box Overlay */}
              {activeSource && (
                <div className="md:col-span-5 relative rounded-lg border border-[#E5E2D9] overflow-hidden bg-slate-900 aspect-[4/3]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={activeSource.imageUrl}
                    alt={activeSource.label}
                    className="w-full h-full object-contain"
                  />
                  {detections.map((det, idx) => {
                    const [x1, y1, x2, y2] = det.bbox;
                    const colors = classColor(det.className);
                    return (
                      <div
                        key={`${det.className}-${idx}`}
                        style={{
                          left: `${Math.max(0, Math.min(100, x1 * 100))}%`,
                          top: `${Math.max(0, Math.min(100, y1 * 100))}%`,
                          width: `${Math.max(2, (x2 - x1) * 100)}%`,
                          height: `${Math.max(2, (y2 - y1) * 100)}%`,
                          borderColor: colors.stroke,
                          backgroundColor: colors.bg,
                        }}
                        className="absolute border-2 pointer-events-none"
                      >
                        <span
                          style={{ backgroundColor: colors.stroke }}
                          className="absolute -top-5 left-0 px-1.5 py-0.5 text-[10px] font-bold text-white rounded-t whitespace-nowrap"
                        >
                          {det.className} {Math.round(det.confidence * 100)}%
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Structured CV & Evidence Assistance Output */}
              <div className="md:col-span-7 space-y-3 text-xs">
                {!activeAnalysis ? (
                  <div className="rounded-lg border border-[#E5E2D9] bg-[#F9F8F6] p-3 text-slate-600 space-y-1.5">
                    <div className="font-semibold text-[#131E20]">Not yet scanned by Computer Vision</div>
                    <p>Click &ldquo;Inspect with CV&rdquo; to detect pothole/garbage/damage boxes and check photo clarity.</p>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className={`border text-[11px] ${statusBadgeStyle(activeAnalysis.status)}`}>
                        {activeAnalysis.status === 'DETECTED' ? (
                          <CheckCircle2 className="h-3 w-3 mr-1 inline" />
                        ) : activeAnalysis.status === 'UNVERIFIED_OFFLINE' ? (
                          <ShieldAlert className="h-3 w-3 mr-1 inline" />
                        ) : (
                          <Eye className="h-3 w-3 mr-1 inline" />
                        )}
                        {activeAnalysis.status.replace(/_/g, ' ')}
                      </Badge>

                      {activeAnalysis.predictedClass && (
                        <Badge className={`border text-[11px] ${classColor(activeAnalysis.predictedClass).badge}`}>
                          Class: {activeAnalysis.predictedClass}
                        </Badge>
                      )}

                      {typeof activeAnalysis.topConfidence === 'number' && (
                        <Badge variant="outline" className="text-[11px] tabular-nums">
                          Confidence: {Math.round(activeAnalysis.topConfidence * 100)}%
                        </Badge>
                      )}

                      <Badge variant="outline" className="text-[10px] font-mono">
                        {activeAnalysis.provider} · {activeAnalysis.inferenceMs ?? 0}ms
                      </Badge>
                    </div>

                    {activeAnalysis.suggestedCategory && (
                      <div className="rounded-md border border-blue-200 bg-blue-50/70 px-3 py-2 text-[#131E20]">
                        <strong>Image-Based Classification:</strong> {activeAnalysis.suggestedCategory}
                        {activeAnalysis.suggestedDepartment ? ` -> ${activeAnalysis.suggestedDepartment}` : ''}
                      </div>
                    )}

                    {/* OpenCV Physical Diagnostics */}
                    {(activeAnalysis.imageWidth || activeAnalysis.sharpnessScore !== null) && (
                      <div className="grid grid-cols-3 gap-2 rounded-lg border border-[#E5E2D9] bg-[#F9F8F6] p-2.5 text-[11px]">
                        <div>
                          <span className="text-slate-500 block">Resolution</span>
                          <strong className="text-[#131E20]">
                            {activeAnalysis.imageWidth ?? 0}×{activeAnalysis.imageHeight ?? 0}px
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Sharpness (Laplacian)</span>
                          <strong className={activeAnalysis.isBlurry ? 'text-amber-700' : 'text-emerald-700'}>
                            {activeAnalysis.sharpnessScore?.toFixed(1) ?? 'N/A'}{' '}
                            {activeAnalysis.isBlurry ? '(Blurry)' : '(Sharp)'}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Brightness</span>
                          <strong className={activeAnalysis.isPoorLighting ? 'text-amber-700' : 'text-[#131E20]'}>
                            {activeAnalysis.brightnessScore?.toFixed(0) ?? 'N/A'}/255{' '}
                            {activeAnalysis.isPoorLighting ? '(Low/High)' : '(Balanced)'}
                          </strong>
                        </div>
                      </div>
                    )}

                    {detections.length > 0 && (
                      <div className="space-y-1">
                        <div className="font-semibold text-[#131E20]">
                          Detected Bounding Boxes ({detections.length}):
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {detections.map((det, idx) => (
                            <span
                              key={idx}
                              className="inline-flex items-center gap-1 rounded border border-[#E5E2D9] bg-slate-50 px-2 py-0.5 text-[11px]"
                            >
                              <span className="font-medium text-[#131E20]">{det.label}</span>
                              <span className="text-slate-500">
                                ({Math.round(det.confidence * 100)}%, {det.areaPct.toFixed(1)}% area)
                              </span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {qualityNotes.length > 0 && (
                      <ul className="space-y-1 text-[11px] text-slate-600">
                        {qualityNotes.map((note, idx) => (
                          <li key={idx}>• {note}</li>
                        ))}
                      </ul>
                    )}
                  </>
                )}

                {scopeNote && (
                  <p className="text-[11px] text-slate-500 border-t border-slate-100 pt-2">{scopeNote}</p>
                )}
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}


interface CitizenPhotoVisionAssistProps {
  imageUrl?: string | null;
  complaintHint?: string;
  categories: Array<{ id: string; name: string }>;
  selectedCategoryId: string;
  onApplySuggestedCategory: (categoryId: string) => void;
}

export function CitizenPhotoVisionAssist({
  imageUrl,
  complaintHint,
  categories,
  selectedCategoryId,
  onApplySuggestedCategory,
}: CitizenPhotoVisionAssistProps) {
  const [analyzing, setAnalyzing] = useState(false);
  const [previewResult, setPreviewResult] = useState<{
    status: string;
    predictedClass: string | null;
    predictedLabel: string | null;
    suggestedCategory: string | null;
    topConfidence: number | null;
    provider: string;
    quality: {
      width: number;
      height: number;
      sharpnessScore: number;
      brightnessScore: number;
      isBlurry: boolean;
      isPoorLighting: boolean;
    } | null;
    qualityNotes: string[];
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!imageUrl || imageUrl.trim().length < 5) {
      setPreviewResult(null);
      return;
    }

    setAnalyzing(true);
    fetch('/api/vision/analyze', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-handled-inline': 'true',
      },
      body: JSON.stringify({
        imageSource: imageUrl,
        complaintHint: complaintHint?.slice(0, 200) || undefined,
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        setPreviewResult(data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setAnalyzing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [imageUrl, complaintHint]);

  if (!imageUrl) return null;

  const matchedCat =
    previewResult?.suggestedCategory &&
    categories.find(
      (c) =>
        c.name.toLowerCase() === previewResult.suggestedCategory!.toLowerCase() ||
        c.name.toLowerCase().includes(previewResult.suggestedCategory!.split(' ')[0].toLowerCase()),
    );

  return (
    <div className="rounded-lg border border-[#E5E2D9] bg-[#F9F8F6] p-3 text-xs space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-[#131E20] flex items-center gap-1.5">
          <ScanSearch className="h-3.5 w-3.5 text-[#3468A1]" />
          AI Photo Evidence Assistance
        </span>
        {analyzing ? (
          <span className="text-slate-500 inline-flex items-center gap-1">
            <Loader2 className="h-3 w-3 animate-spin" />
            Checking image clarity & hazard boxes...
          </span>
        ) : previewResult ? (
          <Badge className={`border text-[10px] ${statusBadgeStyle(previewResult.status)}`}>
            {previewResult.status.replace(/_/g, ' ')}
          </Badge>
        ) : null}
      </div>

      {previewResult && (
        <div className="space-y-1.5">
          {previewResult.predictedLabel && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-blue-200 bg-blue-50/70 px-2.5 py-1.5">
              <span>
                Detected <strong>{previewResult.predictedLabel}</strong>{' '}
                {typeof previewResult.topConfidence === 'number'
                  ? `(${Math.round(previewResult.topConfidence * 100)}%)`
                  : ''}
                {previewResult.suggestedCategory ? ` -> ${previewResult.suggestedCategory}` : ''}
              </span>
              {matchedCat && matchedCat.id !== selectedCategoryId && (
                <button
                  type="button"
                  onClick={() => onApplySuggestedCategory(matchedCat.id)}
                  className="rounded bg-[#3468A1] px-2 py-0.5 text-[11px] font-medium text-white hover:bg-[#2a5483]"
                >
                  Use {matchedCat.name}
                </button>
              )}
            </div>
          )}

          {previewResult.quality && (previewResult.quality.isBlurry || previewResult.quality.isPoorLighting) && (
            <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-900">
              {previewResult.qualityNotes[0] || 'Photo quality warning: retake closer in clearer lighting if possible.'}
            </div>
          )}

          {!previewResult.predictedLabel && previewResult.qualityNotes?.[0] && (
            <p className="text-[11px] text-slate-600">{previewResult.qualityNotes[0]}</p>
          )}
        </div>
      )}
    </div>
  );
}

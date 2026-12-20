'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  MapPin,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Mic,
  MicOff,
  Navigation,
  Wand2,
  Volume2,
  ExternalLink,
  ShieldAlert,
  ArrowRight,
  WifiOff,
  AlertTriangle,
  Clock,
  RefreshCw,
  Globe,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select } from '@/components/ui/select';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { PhotoUpload } from '@/components/ui/photo-upload';
import { CitizenPhotoVisionAssist } from '@/components/complaints/vision-analysis-card';
import { AppShell } from '@/components/shared/app-shell';
import { LocationPicker } from '@/components/location-picker';
import { compressPhoto, saveDraft, registerBackgroundSync, syncDrafts } from '@/lib/offline-queue';
import { appendTranscript } from '@/lib/voice-transcript';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';

interface Category {
  id: string;
  name: string;
  description?: string;
}

interface PotentialDuplicate {
  id: string;
  ticketId: string;
  title: string;
  description: string;
  address?: string;
  similarityScore: number;
  distanceMeters?: number | null;
  reasons?: string[];
  clusterId?: string | null;
  clusterCode?: string | null;
  createdAt: string;
}

const SUPPORTED_VOICE_LANGS = [
  { code: 'en-IN', shortLabel: 'EN', label: 'English (en-IN)' },
  { code: 'ta-IN', shortLabel: 'TA', label: 'Tamil (ta-IN)' },
  { code: 'hi-IN', shortLabel: 'HI', label: 'Hindi (hi-IN)' },
  { code: 'ml-IN', shortLabel: 'ML', label: 'Malayalam (ml-IN)' },
  { code: 'te-IN', shortLabel: 'TE', label: 'Telugu (te-IN)' },
  { code: 'kn-IN', shortLabel: 'KN', label: 'Kannada (kn-IN)' },
];

export default function NewComplaintPage() {
  const router = useRouter();

  const [user, setUser] = React.useState<{ id?: string; name: string; role: 'CITIZEN' }>({
    name: 'Citizen',
    role: 'CITIZEN',
  });

  const [categories, setCategories] = React.useState<Category[]>([]);
  const [loadingCategories, setLoadingCategories] = React.useState(true);

  // Form state
  const [title, setTitle] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [categoryId, setCategoryId] = React.useState('');
  const [address, setAddress] = React.useState('');
  const [latitude, setLatitude] = React.useState<number | null>(null);
  const [longitude, setLongitude] = React.useState<number | null>(null);
  const [evidenceUrls, setEvidenceUrls] = React.useState<string[]>([]);

  // Geolocation & Landmark state
  const [gettingLocation, setGettingLocation] = React.useState(false);
  const [fetchingLandmark, setFetchingLandmark] = React.useState(false);
  const [locationSuccess, setLocationSuccess] = React.useState(false);

  // Voice Assistant state
  const [speechSupported, setSpeechSupported] = React.useState(false);
  const [listeningTarget, setListeningTarget] = React.useState<'title' | 'description' | 'address' | 'full' | null>(null);
  const [transcriptPreview, setTranscriptPreview] = React.useState('');
  const [usedVoiceInput, setUsedVoiceInput] = React.useState(false);
  const [voiceLang, setVoiceLang] = React.useState('en-IN');
  const [isOnline, setIsOnline] = React.useState(true);
  const [parsingVoice, setParsingVoice] = React.useState(false);
  const [voiceFallbackActive, setVoiceFallbackActive] = React.useState(false);
  const [voiceErrorModal, setVoiceErrorModal] = React.useState<{
    open: boolean;
    title: string;
    message: string;
  } | null>(null);

  const recognitionRef = React.useRef<any>(null);
  const isListeningRef = React.useRef<boolean>(false);
  const finalTextRef = React.useRef<string>('');
  const activeTargetRef = React.useRef<'title' | 'description' | 'address' | 'full' | null>(null);
  const sessionIdRef = React.useRef<number>(0);
  const fullTranscriptRef = React.useRef<string>('');
  const lastProcessedIndexRef = React.useRef<number>(-1);
  const titleRef = React.useRef<string>('');
  const descriptionRef = React.useRef<string>('');
  const addressRef = React.useRef<string>('');

  React.useEffect(() => {
    titleRef.current = title;
  }, [title]);

  React.useEffect(() => {
    descriptionRef.current = description;
  }, [description]);

  React.useEffect(() => {
    addressRef.current = address;
  }, [address]);

  // Duplicate Check State
  const [duplicateWarning, setDuplicateWarning] = React.useState<PotentialDuplicate[] | null>(null);
  const [checkingDuplicates, setCheckingDuplicates] = React.useState(false);
  const [bypassDuplicateCheck, setBypassDuplicateCheck] = React.useState(false);

  // Submission state
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [createdTicketId, setCreatedTicketId] = React.useState<string | null>(null);
  const [createdComplaintId, setCreatedComplaintId] = React.useState<string | null>(null);
  const [evidenceWarning, setEvidenceWarning] = React.useState<string | null>(null);
  const [isSavedOffline, setIsSavedOffline] = React.useState(false);
  const [savedOfflineDraftId, setSavedOfflineDraftId] = React.useState<string | null>(null);
  const [savedOfflineStatus, setSavedOfflineStatus] = React.useState<'pending' | 'syncing' | 'synced' | 'failed'>('pending');
  const [isManualSyncing, setIsManualSyncing] = React.useState(false);

  // Inline validation errors
  const [errors, setErrors] = React.useState<{
    title?: string;
    description?: string;
    photos?: string;
  }>({});

  React.useEffect(() => {
    async function loadUser() {
      try {
        const res = await fetch('/api/auth/me');
        if (res.ok) {
          const data = await res.json();
          if (data.user) {
            setUser({ id: data.user.id, name: data.user.name || 'Citizen User', role: 'CITIZEN' });
          }
        }
      } catch (err) {}
    }
    loadUser();
  }, []);

  React.useEffect(() => {
    async function fetchCategories() {
      try {
        const res = await fetch('/api/categories');
        if (res.ok) {
          const data = await res.json();
          setCategories(Array.isArray(data) ? data : []);
        }
      } catch (err) {
        console.error('Failed to load categories', err);
      } finally {
        setLoadingCategories(false);
      }
    }
    fetchCategories();

    if (typeof window !== 'undefined') {
      const SpeechRecognition =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      setSpeechSupported(Boolean(SpeechRecognition));

      const savedLang = localStorage.getItem('ic_voice_lang');
      if (savedLang) {
        setVoiceLang(savedLang);
      }

      setIsOnline(navigator.onLine);
      const handleOnline = () => {
        setIsOnline(true);
        syncDrafts().catch(() => {});
      };
      const handleOffline = () => setIsOnline(false);
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);

      if (navigator.onLine) {
        syncDrafts().catch(() => {});
      }

      return () => {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
        isListeningRef.current = false;
        if (recognitionRef.current) {
          try { recognitionRef.current.abort(); } catch (e) {}
          recognitionRef.current = null;
        }
      };
    }
  }, []);

  // Listen for draft-synced events to update saved offline screen
  React.useEffect(() => {
    if (!savedOfflineDraftId) return;

    const handleSynced = (e: any) => {
      if (e.detail?.draftId === savedOfflineDraftId) {
        setSavedOfflineStatus('synced');
        setCreatedTicketId(e.detail.ticketId);
        setCreatedComplaintId(e.detail.complaintId);
        setIsSavedOffline(false);
        toast.success(`Complaint synced successfully! Ticket #${e.detail.ticketId}`);
      }
    };

    const handleDraftsChanged = async () => {
      try {
        const { getDraft } = await import('@/lib/offline-queue');
        const draft = await getDraft(savedOfflineDraftId);
        if (draft) {
          setSavedOfflineStatus(draft.status);
          if (draft.status === 'synced' && draft.ticketId && draft.complaintId) {
            setCreatedTicketId(draft.ticketId);
            setCreatedComplaintId(draft.complaintId);
            setIsSavedOffline(false);
          }
        }
      } catch {}
    };

    window.addEventListener('intellicivic:draft-synced', handleSynced);
    window.addEventListener('intellicivic:drafts-changed', handleDraftsChanged);

    return () => {
      window.removeEventListener('intellicivic:draft-synced', handleSynced);
      window.removeEventListener('intellicivic:drafts-changed', handleDraftsChanged);
    };
  }, [savedOfflineDraftId]);

  // Reverse Geocoding (Auto-fetch Landmark Address from GPS or Map Pin)
  const reverseGeocode = async (lat: number, lng: number) => {
    setFetchingLandmark(true);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`,
        {
          headers: {
            'Accept-Language': 'en',
            'User-Agent': 'IntelliCivicPlatform/1.0 (smart-city-intelligence-platform)',
          },
        },
      );
      if (res.ok) {
        const data = await res.json();
        const displayAddr = data.display_name;
        if (displayAddr) {
          setAddress(displayAddr);
          toast.success('Landmark address auto-fetched from location coordinates!');
        }
      }
    } catch (err) {
      console.warn('Failed to reverse geocode location', err);
    } finally {
      setFetchingLandmark(false);
    }
  };

  const handleGetCurrentLocation = () => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      const err = 'Geolocation is not supported by your browser. Please select location manually on the interactive map.';
      setSubmitError(err);
      toast.error(err);
      return;
    }

    setGettingLocation(true);
    setLocationSuccess(false);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        setLatitude(lat);
        setLongitude(lng);
        setGettingLocation(false);
        setLocationSuccess(true);
        setSubmitError(null);
        toast.success('GPS coordinates captured!');

        reverseGeocode(lat, lng);
      },
      (error) => {
        setGettingLocation(false);
        let errorMsg = 'Unable to retrieve your location.';
        if (error.code === error.PERMISSION_DENIED) {
          errorMsg = 'Location permission denied. You can select your incident location by clicking on the map below or typing an address.';
        } else if (error.code === error.POSITION_UNAVAILABLE) {
          errorMsg = 'Location position is unavailable on your device. Please pick location manually on the map.';
        } else if (error.code === error.TIMEOUT) {
          errorMsg = 'Location request timed out. Please try again or pick location manually on the map.';
        }
        setSubmitError(errorMsg);
        toast.error(errorMsg);
      },
      { timeout: 10000, enableHighAccuracy: true },
    );
  };

  const handleMapLocationChange = (lat: number, lng: number) => {
    setLatitude(lat);
    setLongitude(lng);
    setLocationSuccess(true);
    setSubmitError(null);
    reverseGeocode(lat, lng);
  };

  // Voice Assistant & Speech-to-Text Dictation
  const handleFullVoiceTranscript = async (transcript: string) => {
    setParsingVoice(true);
    setVoiceFallbackActive(false);

    const applyFallback = () => {
      let sentence = transcript.split(/[.\n।!?]/)[0]?.trim() || transcript.trim();
      let fallbackTitle = sentence;
      if (fallbackTitle.length > 80) {
        fallbackTitle = fallbackTitle.slice(0, 80);
        const lastSpace = fallbackTitle.lastIndexOf(' ');
        if (lastSpace > 20) {
          fallbackTitle = fallbackTitle.slice(0, lastSpace).trim();
        }
      }
      if (!fallbackTitle) {
        fallbackTitle = transcript.slice(0, 80).trim() || 'Civic Complaint';
      }

      setTitle(fallbackTitle);
      setDescription(transcript);
      setVoiceFallbackActive(true);
    };

    try {
      const res = await fetch('/api/citizen/voice-parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript, language: voiceLang }),
      });

      if (!res.ok) {
        applyFallback();
        return;
      }

      const data = await res.json();
      if (data && typeof data.title === 'string' && typeof data.description === 'string' && data.title.trim()) {
        let cleanTitle = data.title.trim();
        if (cleanTitle.length > 80) {
          cleanTitle = cleanTitle.slice(0, 80);
          const lastSpace = cleanTitle.lastIndexOf(' ');
          if (lastSpace > 20) cleanTitle = cleanTitle.slice(0, lastSpace).trim();
        }
        setTitle(cleanTitle);
        setDescription(data.description.trim());
        if (data.category && !categoryId) {
          setCategoryId(data.category);
        }
        toast.success('AI structured your complaint!');
      } else {
        applyFallback();
      }
    } catch (err) {
      applyFallback();
    } finally {
      setParsingVoice(false);
    }
  };

  const startListening = (target: 'title' | 'description' | 'address' | 'full') => {
    if (!isOnline) {
      toast.error('Voice dictation requires an active internet connection.');
      return;
    }

    // Toggle off if already listening to the same target
    if (isListeningRef.current && listeningTarget === target) {
      stopListening();
      return;
    }

    // Stop/abort any prior active recognition session immediately
    if (recognitionRef.current) {
      try { recognitionRef.current.abort(); } catch (e) {}
      try { recognitionRef.current.stop(); } catch (e) {}
      recognitionRef.current = null;
    }

    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setVoiceErrorModal({
        open: true,
        title: 'Voice Input Unsupported',
        message: 'Speech recognition is not supported on this browser. Try Google Chrome or Microsoft Edge.',
      });
      toast.error('Voice dictation is not supported on this browser. Try Chrome or Edge.');
      return;
    }

    const currentSessionId = ++sessionIdRef.current;
    activeTargetRef.current = target;
    isListeningRef.current = true;
    lastProcessedIndexRef.current = -1;
    finalTextRef.current = '';
    fullTranscriptRef.current = '';

    const recognition = new SpeechRecognition();
    // Prefer continuous=false with auto-restart on end per spec
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = voiceLang;

    recognition.onstart = () => {
      if (sessionIdRef.current !== currentSessionId) return;
      setListeningTarget(target);
      setUsedVoiceInput(true);
      setTranscriptPreview('');
      setVoiceFallbackActive(false);
      toast.info(
        target === 'full'
          ? '🎙️ Smart Voice Assistant listening... Describe your entire issue naturally.'
          : '🎙️ Voice dictation active... Speak into microphone.',
      );
    };

    recognition.onresult = (event: any) => {
      if (sessionIdRef.current !== currentSessionId) return;

      const currentTarget = activeTargetRef.current;
      if (!currentTarget) return;

      if (currentTarget === 'full') {
        const result = appendTranscript(fullTranscriptRef.current, event, lastProcessedIndexRef.current);
        lastProcessedIndexRef.current = result.lastProcessedIndex;
        fullTranscriptRef.current = result.text;
        finalTextRef.current = result.text;
        setTranscriptPreview(result.interimText);
        return;
      }

      if (currentTarget === 'title') {
        const result = appendTranscript(titleRef.current, event, lastProcessedIndexRef.current);
        lastProcessedIndexRef.current = result.lastProcessedIndex;
        titleRef.current = result.text;
        setTitle(result.text);
        setTranscriptPreview(result.interimText);
      } else if (currentTarget === 'description') {
        const result = appendTranscript(descriptionRef.current, event, lastProcessedIndexRef.current);
        lastProcessedIndexRef.current = result.lastProcessedIndex;
        descriptionRef.current = result.text;
        setDescription(result.text);
        setTranscriptPreview(result.interimText);
      } else if (currentTarget === 'address') {
        const result = appendTranscript(addressRef.current, event, lastProcessedIndexRef.current);
        lastProcessedIndexRef.current = result.lastProcessedIndex;
        addressRef.current = result.text;
        setAddress(result.text);
        setTranscriptPreview(result.interimText);
      }
    };

    recognition.onerror = (event: any) => {
      if (sessionIdRef.current !== currentSessionId) return;
      console.error('Speech recognition error', event.error);
      let errorMsg = `Voice dictation error (${event.error}).`;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        errorMsg = 'Microphone permission denied. Please allow microphone access in your browser settings to use AI voice dictation.';
        setVoiceErrorModal({
          open: true,
          title: 'Microphone Permission Denied',
          message: 'Microphone access was denied. Please allow microphone permissions in your browser settings to use voice input.',
        });
      } else if (event.error === 'language-not-supported') {
        errorMsg = `The selected language (${voiceLang}) is not supported by your browser's speech recognition engine. Try English (en-IN) or Google Chrome.`;
      } else if (event.error === 'network') {
        errorMsg = 'Voice recognition network error. Please check your internet connection.';
      } else if (event.error === 'no-speech') {
        errorMsg = 'No speech detected. Please speak clearly into your microphone.';
      } else if (event.error === 'audio-capture') {
        errorMsg = 'No working microphone found on your device.';
      }
      setSubmitError(errorMsg);
      toast.error(errorMsg);
      stopListening();
    };

    recognition.onend = async () => {
      if (sessionIdRef.current !== currentSessionId) return;
      setTranscriptPreview('');

      if (activeTargetRef.current === 'full') {
        isListeningRef.current = false;
        setListeningTarget(null);
        const transcript = (finalTextRef.current || fullTranscriptRef.current).trim();
        if (transcript) {
          await handleFullVoiceTranscript(transcript);
        }
        return;
      }

      // Auto-restart on end if user has not explicitly clicked stop
      if (isListeningRef.current) {
        try {
          recognition.start();
          return;
        } catch (e) {
          isListeningRef.current = false;
          setListeningTarget(null);
        }
      }

      setListeningTarget(null);
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch (e) {
      console.warn('Recognition start failed', e);
      isListeningRef.current = false;
      setListeningTarget(null);
    }
  };

  const stopListening = () => {
    isListeningRef.current = false;
    if (recognitionRef.current) {
      try { recognitionRef.current.abort(); } catch (e) {}
      try { recognitionRef.current.stop(); } catch (e) {}
      recognitionRef.current = null;
    }
    setListeningTarget(null);
    setTranscriptPreview('');
  };

  // Form Validation & Submission
  const validateForm = () => {
    const newErrors: { title?: string; description?: string; photos?: string } = {};

    if (!title.trim() || title.trim().length < 5 || title.trim().length > 200) {
      newErrors.title = 'Title must be between 5 and 200 characters.';
    }

    if (!description.trim() || description.trim().length < 20) {
      newErrors.description = 'Description must be at least 20 characters long.';
    }

    if (evidenceUrls.length === 0) {
      newErrors.photos = 'At least 1 photo evidence is required to submit a complaint.';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const dataUrlToBlob = (dataUrl: string): Blob => {
    try {
      const arr = dataUrl.split(',');
      const mimeMatch = arr[0].match(/:(.*?);/);
      const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
      const bstr = atob(arr[1] || '');
      let n = bstr.length;
      const u8arr = new Uint8Array(n);
      while (n--) {
        u8arr[n] = bstr.charCodeAt(n);
      }
      return new Blob([u8arr], { type: mime });
    } catch {
      return new Blob(['photo-evidence'], { type: 'image/jpeg' });
    }
  };

  const saveOfflineDraft = async () => {
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const clientRequestId = crypto.randomUUID();
      const photos: { name: string; type: string; blob: Blob }[] = [];

      for (let i = 0; i < evidenceUrls.length; i++) {
        const url = evidenceUrls[i];
        let blob: Blob;
        if (url.startsWith('data:')) {
          blob = dataUrlToBlob(url);
        } else if (typeof navigator !== 'undefined' && !navigator.onLine) {
          blob = new Blob(['photo-evidence'], { type: 'image/jpeg' });
        } else {
          try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 2000);
            const res = await fetch(url, { signal: controller.signal });
            clearTimeout(timeoutId);
            blob = await res.blob();
          } catch {
            blob = new Blob(['photo-evidence'], { type: 'image/jpeg' });
          }
        }
        const compressed = await compressPhoto(blob);
        photos.push({
          name: `evidence-${i + 1}.jpg`,
          type: compressed.type || 'image/jpeg',
          blob: compressed,
        });
      }

      await saveDraft({
        id: clientRequestId,
        userId: user.id || 'current_citizen',
        fields: {
          title: title.trim(),
          description: description.trim(),
          categoryId: categoryId || undefined,
          isVoiceInput: usedVoiceInput || Boolean(fullTranscriptRef.current || finalTextRef.current),
          voiceTranscript: fullTranscriptRef.current || finalTextRef.current || undefined,
        },
        latitude: latitude !== 0 && latitude !== null ? latitude : null,
        longitude: longitude !== 0 && longitude !== null ? longitude : null,
        photos,
        capturedAt: new Date().toISOString(),
        status: 'pending',
        attempts: 0,
      });

      registerBackgroundSync();
      setSavedOfflineDraftId(clientRequestId);
      setIsSavedOffline(true);
      toast.success('Saved offline, will submit when online');
    } catch (err: any) {
      console.error('Failed to save offline draft', err);
      setSubmitError('Failed to save draft locally. Please ensure device storage is available.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const executeFinalSubmit = async (linkOverride?: { relatedComplaintId?: string; clusterId?: string | null }) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await saveOfflineDraft();
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);
    setEvidenceWarning(null);

    const clientRequestId = crypto.randomUUID();
    const capturedAt = new Date().toISOString();

    try {
      const complaintPayload: any = {
        clientRequestId,
        capturedAt,
        title: title.trim(),
        description: description.trim(),
        evidence: evidenceUrls,
        isVoiceInput: usedVoiceInput || Boolean(fullTranscriptRef.current || finalTextRef.current),
        voiceTranscript: fullTranscriptRef.current || finalTextRef.current || undefined,
        language: voiceLang ? voiceLang.slice(0, 2) : undefined,
        ...(linkOverride?.relatedComplaintId ? { relatedComplaintId: linkOverride.relatedComplaintId } : {}),
        ...(linkOverride?.clusterId ? { linkToClusterId: linkOverride.clusterId } : {}),
      };

      if (categoryId) {
        complaintPayload.categoryId = categoryId;
      }

      // Only attach location if valid non-zero coordinates were selected via GPS or interactive map
      if (latitude !== null && longitude !== null && (latitude !== 0 || longitude !== 0)) {
        complaintPayload.location = {
          address: address.trim() || undefined,
          latitude,
          longitude,
        };
      }

      const res = await fetch('/api/complaints', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(complaintPayload),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.message || 'Failed to submit complaint');
      }

      const complaintId = data.id;
      const ticketId = data.ticketId;

      setCreatedComplaintId(complaintId);
      setCreatedTicketId(ticketId);

      const extraImages = evidenceUrls.slice(1);
      if (extraImages.length > 0) {
        const results = await Promise.allSettled(
          extraImages.map(imageUrl =>
            fetch(`/api/complaints/${complaintId}/evidence`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ imageUrl, stage: 'BEFORE' }),
            }).then(r => {
              if (!r.ok) throw new Error('Upload failed');
            })
          )
        );

        const uploadFailedCount = results.filter(r => r.status === 'rejected').length;
        if (uploadFailedCount > 0) {
          setEvidenceWarning(
            `Complaint created successfully, but ${uploadFailedCount} photo(s) failed to attach. You can upload additional photos on the detail page.`,
          );
        }
      }
    } catch (err: any) {
      const isNetworkFail =
        (typeof navigator !== 'undefined' && !navigator.onLine) ||
        err.message?.includes('Failed to fetch') ||
        err.message?.includes('NetworkError') ||
        err.name === 'TypeError';

      if (isNetworkFail) {
        await saveOfflineDraft();
        return;
      }
      setSubmitError(err.message || 'An unexpected error occurred during submission.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const newErrors: { title?: string; description?: string; photos?: string } = {};
    if (!title.trim() || title.trim().length < 5 || title.trim().length > 200) {
      newErrors.title = 'Title must be between 5 and 200 characters.';
    }
    if (!description.trim() || description.trim().length < 20) {
      newErrors.description = 'Description must be at least 20 characters long.';
    }
    if (newErrors.title || newErrors.description) {
      setErrors(newErrors);
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (evidenceUrls.length === 0) {
        setErrors({ photos: 'At least 1 photo evidence is required to submit a complaint.' });
        return;
      }
      await saveOfflineDraft();
      return;
    }

    if (!bypassDuplicateCheck) {
      setCheckingDuplicates(true);
      setSubmitError(null);
      try {
        const dupRes = await fetch('/api/complaints/check-duplicate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: title.trim(),
            description: description.trim(),
            categoryId: categoryId || undefined,
            latitude,
            longitude,
          }),
        });

        if (dupRes.ok) {
          const dupData = await dupRes.json();
          if (dupData.matched && dupData.potentialDuplicates?.length > 0) {
            setDuplicateWarning(dupData.potentialDuplicates);
            setCheckingDuplicates(false);
            return;
          }
        }
      } catch (err) {
        console.warn('Duplicate check failed, proceeding to submit', err);
      } finally {
        setCheckingDuplicates(false);
      }
    }

    if (evidenceUrls.length === 0) {
      setErrors({ photos: 'At least 1 photo evidence is required to submit a complaint.' });
      return;
    }

    await executeFinalSubmit();
  };

  if (isSavedOffline) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <Card className="w-full max-w-lg shadow-md border border-amber-300 bg-white rounded-xl text-center">
          <CardHeader className="space-y-2">
            <div className="mx-auto h-16 w-16 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mb-2">
              <WifiOff className="h-10 w-10" />
            </div>
            <CardTitle className="text-2xl font-bold text-slate-900">Saved Offline</CardTitle>
            <CardDescription className="text-slate-600 text-sm">
              Saved offline, will submit when online
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 pt-2">
            <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-3 text-xs text-amber-900 text-left space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 text-sm">{title}</span>
                <span
                  data-testid="offline-draft-status"
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold border ${
                    savedOfflineStatus === 'syncing'
                      ? 'bg-blue-100 text-blue-800 border-blue-300'
                      : savedOfflineStatus === 'synced'
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      : savedOfflineStatus === 'failed'
                      ? 'bg-rose-100 text-rose-800 border-rose-300'
                      : 'bg-amber-100 text-amber-800 border-amber-300'
                  }`}
                >
                  {savedOfflineStatus === 'syncing' && <Loader2 className="w-3 h-3 animate-spin" />}
                  {savedOfflineStatus === 'synced' && <CheckCircle2 className="w-3 h-3 text-emerald-600" />}
                  {savedOfflineStatus === 'failed' && <AlertTriangle className="w-3 h-3 text-rose-600" />}
                  {savedOfflineStatus === 'pending' && <Clock className="w-3 h-3 text-amber-600" />}
                  {savedOfflineStatus === 'syncing'
                    ? 'Syncing...'
                    : savedOfflineStatus === 'synced'
                    ? 'Synced'
                    : savedOfflineStatus === 'failed'
                    ? 'Failed'
                    : 'Pending'}
                </span>
              </div>
              <p className="line-clamp-2 text-slate-600">{description}</p>
              <div className="text-[11px] text-amber-700 font-mono pt-1">
                Draft ID: {savedOfflineDraftId}
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <Button
                disabled={!isOnline || isManualSyncing}
                onClick={async () => {
                  setIsManualSyncing(true);
                  try {
                    const res = await syncDrafts(user.id || '');
                    if (res.synced > 0) {
                      toast.success('Complaint synced successfully!');
                    } else if (res.failed > 0) {
                      toast.error('Sync failed. Please check connection.');
                    }
                  } catch (e: any) {
                    toast.error(e?.message || 'Failed to sync');
                  } finally {
                    setIsManualSyncing(false);
                  }
                }}
                className="flex-1 bg-amber-600 hover:bg-amber-700 text-white font-medium"
              >
                {isManualSyncing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-2" />}
                {isManualSyncing ? 'Syncing...' : 'Sync Now'}
              </Button>
              <Button
                onClick={() => router.push('/citizen')}
                variant="outline"
                className="flex-1 bg-white hover:bg-slate-50 text-slate-700 font-medium"
              >
                View in Citizen Dashboard
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setTitle('');
                  setDescription('');
                  setEvidenceUrls([]);
                  setCategoryId('');
                  setIsSavedOffline(false);
                  setSavedOfflineDraftId(null);
                  setSavedOfflineStatus('pending');
                }}
                className="flex-1 text-slate-600 hover:text-slate-900"
              >
                File Another
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (createdTicketId && createdComplaintId) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <Card className="w-full max-w-lg shadow-md border border-slate-200 bg-white rounded-xl text-center">
          <CardHeader className="space-y-2">
            <div className="mx-auto h-16 w-16 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mb-2">
              <CheckCircle2 className="h-10 w-10" />
            </div>
            <CardTitle className="text-2xl font-bold text-slate-900">Complaint Submitted Successfully!</CardTitle>
            <CardDescription className="text-xs text-slate-500">
              Your ticket has been logged in the system and is queued for automated AI triage.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 inline-block w-full">
              <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block mb-1">
                Ticket Reference ID
              </span>
              <span className="text-2xl font-extrabold text-ic-blue font-mono">
                #{createdTicketId}
              </span>
            </div>
 
            {evidenceWarning && (
              <Alert variant="destructive" className="text-left text-xs">
                <AlertCircle className="h-4 w-4" />
                <AlertTitle>Evidence Upload Warning</AlertTitle>
                <AlertDescription>{evidenceWarning}</AlertDescription>
              </Alert>
            )}

            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <Link href={`/citizen/complaints/${createdComplaintId}`} className="w-full">
                <Button className="w-full bg-ic-blue hover:bg-blue-700 text-white font-medium">Track This Complaint</Button>
              </Link>
              <Link href="/citizen" className="w-full">
                <Button variant="outline" className="w-full border-slate-200">
                  Return to Dashboard
                </Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <AppShell user={user}>
      <div className="mx-auto w-full max-w-5xl px-4 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-6">
        {/* Header */}
        <div className="flex items-center gap-4 border-b border-slate-200 pb-4">
          <Link href="/citizen">
            <Button variant="ghost" size="icon" aria-label="Back to Dashboard" className="text-slate-600">
              <ArrowLeft className="h-5 w-5" />
            </Button>
          </Link>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">File a New Complaint</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Report municipal issues via text typing or Voice Assistant for automated AI triage.
            </p>
          </div>
        </div>

        {/* Duplicate Complaint Warning Modal Card */}
        {duplicateWarning && duplicateWarning.length > 0 && (
          <Card className="border border-amber-300 bg-amber-50/60 shadow-xs rounded-xl">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2 text-amber-900">
                <ShieldAlert className="h-5 w-5 text-amber-600 shrink-0" />
                <CardTitle className="text-base font-bold">
                  Similar Complaint Already Reported Nearby
                </CardTitle>
              </div>
              <CardDescription className="text-xs text-amber-800">
                Our system detected potential duplicate complaints matching your issue and location:
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {duplicateWarning.map((dup) => (
                <div
                  key={dup.id}
                  className="p-3 bg-white border border-amber-200 rounded-lg flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-ic-blue">#{dup.ticketId}</span>
                      <span className="bg-amber-100 text-amber-800 text-[10px] font-bold px-2 py-0.5 rounded-full border border-amber-200">
                        {Math.round(dup.similarityScore * 100)}% Match
                      </span>
                      {typeof dup.distanceMeters === 'number' && (
                        <span className="bg-emerald-50 text-emerald-700 text-[10px] font-mono px-2 py-0.5 rounded border border-emerald-200">
                          {dup.distanceMeters < 1000
                            ? `${Math.round(dup.distanceMeters)}m away`
                            : `${(dup.distanceMeters / 1000).toFixed(1)}km away`}
                        </span>
                      )}
                      {dup.clusterCode && (
                        <span className="bg-indigo-50 text-indigo-700 text-[10px] font-mono px-2 py-0.5 rounded border border-indigo-200">
                          Cluster {dup.clusterCode}
                        </span>
                      )}
                    </div>
                    <div className="font-semibold text-slate-900 truncate">{dup.title}</div>
                    {dup.address && <div className="text-slate-500 truncate">{dup.address}</div>}
                    {dup.reasons && dup.reasons.length > 0 && (
                      <div className="text-[11px] text-emerald-700 truncate">{dup.reasons.slice(0, 2).join(' · ')}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setBypassDuplicateCheck(true);
                        setDuplicateWarning(null);
                        executeFinalSubmit({ relatedComplaintId: dup.id, clusterId: dup.clusterId });
                      }}
                      className="text-xs border-indigo-300 text-indigo-800 hover:bg-indigo-50"
                    >
                      Submit &amp; Link
                    </Button>
                    <Link href={`/citizen/complaints/${dup.id}`} target="_blank">
                      <Button variant="outline" size="sm" className="text-xs gap-1 shrink-0 border-slate-200">
                        View <ExternalLink className="h-3 w-3" />
                      </Button>
                    </Link>
                  </div>
                </div>
              ))}

              <div className="pt-2 flex flex-col sm:flex-row items-center justify-end gap-3 border-t border-amber-200">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setDuplicateWarning(null)}
                  className="w-full sm:w-auto text-xs border-slate-200"
                >
                  Edit My Complaint
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setBypassDuplicateCheck(true);
                    setDuplicateWarning(null);
                    executeFinalSubmit();
                  }}
                  className="w-full sm:w-auto text-xs bg-amber-600 hover:bg-amber-700 text-white font-semibold gap-1.5"
                >
                  This is Different, Submit Anyway <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Smart Voice Assistant Banner Card */}
        {speechSupported && (
          <div className="p-4 rounded-xl border border-slate-200 bg-white shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-3 sm:gap-4 border-l-4 border-l-indigo-600">
            <div className="w-full md:w-auto">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-lg bg-indigo-100 flex items-center justify-center text-ai-indigo shrink-0">
                  <Wand2 className="h-4.5 w-4.5" />
                </div>
                <div className="font-bold text-sm text-slate-900 truncate">
                  Smart AI Voice Assistant
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-[10px] px-2 py-0.5 bg-indigo-100 text-indigo-950 border border-indigo-300 font-bold rounded-full uppercase whitespace-nowrap shrink-0">
                  Voice Dictation
                </span>
                {!isOnline && (
                  <span className="text-[11px] text-amber-600 font-medium flex items-center gap-1">
                    <WifiOff className="h-3 w-3" /> Voice needs internet
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Click the mic to dictate your whole complaint by speaking naturally. Our AI fills out title and description automatically.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              {/* Language Chooser */}
              <div className="flex items-center gap-1.5 h-11 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-800 text-xs shrink-0">
                <Globe className="h-4 w-4 text-indigo-600 shrink-0" />
                <select
                  id="voice-lang-select"
                  value={voiceLang}
                  onChange={(e) => {
                    const newLang = e.target.value;
                    setVoiceLang(newLang);
                    if (typeof window !== 'undefined') {
                      localStorage.setItem('ic_voice_lang', newLang);
                    }
                  }}
                  className="bg-transparent font-semibold text-xs text-slate-800 focus:outline-none cursor-pointer pr-1 h-11 min-h-[44px]"
                  aria-label="Speech recognition language"
                >
                  {SUPPORTED_VOICE_LANGS.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.shortLabel} - {l.label}
                    </option>
                  ))}
                </select>
              </div>

              <Button
                type="button"
                variant={listeningTarget === 'full' ? 'destructive' : 'ai'}
                size="sm"
                onClick={() => startListening('full')}
                disabled={!isOnline || parsingVoice}
                title={!isOnline ? 'Voice needs internet' : undefined}
                className="shrink-0 gap-2 font-semibold shadow-xs flex-1 sm:flex-initial h-11 px-4 text-xs"
              >
                {parsingVoice ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    AI Structuring...
                  </>
                ) : listeningTarget === 'full' ? (
                  <>
                    <span className="relative flex h-2.5 w-2.5">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-white"></span>
                    </span>
                    Listening... Stop
                  </>
                ) : (
                  <>
                    <Mic className="h-4 w-4" />
                    Speak Full Complaint
                  </>
                )}
              </Button>
            </div>
          </div>
        )}

        {/* Voice AI Fallback Notice */}
        {voiceFallbackActive && (
          <div
            data-testid="voice-fallback-notice"
            className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-start gap-2.5"
          >
            <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold block">Please check the generated title:</span>
              AI auto-formatting was unavailable, so your spoken text was used directly. You can edit the title or description before submitting.
            </div>
          </div>
        )}

        {/* Live Speech Dictation Transcript Box */}
        {listeningTarget && transcriptPreview && (
          <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-lg text-xs flex items-start gap-2">
            <Volume2 className="h-4 w-4 text-ai-indigo shrink-0 mt-0.5 animate-pulse" />
            <div>
              <span className="font-bold text-ai-indigo block">Live Speech Transcript:</span>
              <span data-testid="voice-interim-preview" className="italic text-slate-700">{transcriptPreview}</span>
            </div>
          </div>
        )}

        {/* Main Form Card */}
        <Card className="shadow-xs border border-slate-200 bg-white rounded-xl">
          <CardContent className="p-4 sm:p-6 space-y-6">
            {submitError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertTitle>Error</AlertTitle>
                <AlertDescription>{submitError}</AlertDescription>
              </Alert>
            )}

            <form onSubmit={handleSubmit} className="space-y-6">
              {/* Title with Voice Dictation */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="title" className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                    Complaint Title <span className="text-rose-500">*</span>
                  </label>

                  {speechSupported && (
                    <Button
                      type="button"
                      variant={listeningTarget === 'title' ? 'destructive' : 'ghost'}
                      size="sm"
                      onClick={() => startListening('title')}
                      disabled={!isOnline}
                      className="h-11 px-2.5 gap-1.5 text-ai-indigo hover:text-indigo-700 shrink-0"
                      aria-label={listeningTarget === 'title' ? 'Stop listening' : 'Dictate Title'}
                      title={!isOnline ? 'Voice needs internet' : listeningTarget === 'title' ? 'Stop listening' : 'Dictate Title'}
                    >
                      {listeningTarget === 'title' ? (
                        <>
                          <MicOff className="h-4 w-4 shrink-0" />
                          <span className="hidden md:inline">Stop</span>
                          <span className="sr-only md:hidden">Stop</span>
                        </>
                      ) : (
                        <>
                          <Mic className="h-4 w-4 shrink-0" />
                          <span className="hidden md:inline">Dictate Title</span>
                          <span className="sr-only md:hidden">Dictate Title</span>
                        </>
                      )}
                    </Button>
                  )}
                </div>

                <Input
                  id="title"
                  placeholder="e.g. Pothole on Main Street"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={200}
                  required
                />
                {errors.title && <p className="text-xs text-rose-600">{errors.title}</p>}
              </div>

              {/* Category Dropdown */}
              <div className="space-y-2">
                <label htmlFor="category" className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                  Category (Optional)
                </label>
                <Select
                  id="category"
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  disabled={loadingCategories}
                >
                  <option value="">Select category</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </Select>
                <p className="text-xs text-slate-600 font-medium">
                  Optional. If omitted, Gemini AI will auto-detect category from your description.
                </p>
              </div>

              {/* Description with Voice Dictation */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="description" className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                    Detailed Description <span className="text-rose-500">*</span>
                  </label>

                  {speechSupported && (
                    <Button
                      type="button"
                      variant={listeningTarget === 'description' ? 'destructive' : 'ghost'}
                      size="sm"
                      onClick={() => startListening('description')}
                      disabled={!isOnline}
                      className="h-11 px-2.5 gap-1.5 text-ai-indigo hover:text-indigo-700 shrink-0"
                      aria-label={listeningTarget === 'description' ? 'Stop listening' : 'Dictate Description'}
                      title={!isOnline ? 'Voice needs internet' : listeningTarget === 'description' ? 'Stop listening' : 'Dictate Description'}
                    >
                      {listeningTarget === 'description' ? (
                        <>
                          <MicOff className="h-4 w-4 shrink-0" />
                          <span className="hidden md:inline">Stop</span>
                          <span className="sr-only md:hidden">Stop</span>
                        </>
                      ) : (
                        <>
                          <Mic className="h-4 w-4 shrink-0" />
                          <span className="hidden md:inline">Dictate Description</span>
                          <span className="sr-only md:hidden">Dictate Description</span>
                        </>
                      )}
                    </Button>
                  )}
                </div>

                <Textarea
                  id="description"
                  placeholder="Describe the issue..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={4}
                  required
                />
                {errors.description && (
                  <p className="text-xs text-rose-600">{errors.description}</p>
                )}
              </div>

              {/* Location Section with Auto-Fetch Landmark, GPS & Interactive Map */}
              <div className="space-y-3 p-4 rounded-xl border border-slate-200 bg-slate-50/50 min-w-0">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2 font-bold text-xs text-slate-800 uppercase tracking-wide min-w-0">
                    <MapPin className="h-4 w-4 text-ic-blue shrink-0" />
                    <span className="truncate">Issue Location &amp; Map Pin</span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {speechSupported && (
                      <Button
                        type="button"
                        variant={listeningTarget === 'address' ? 'destructive' : 'outline'}
                        size="sm"
                        onClick={() => startListening('address')}
                        disabled={!isOnline}
                        className="gap-1.5 h-11 px-3 border-slate-200"
                        aria-label={listeningTarget === 'address' ? 'Stop listening' : 'Dictate Landmark'}
                        title={!isOnline ? 'Voice needs internet' : listeningTarget === 'address' ? 'Stop listening' : 'Dictate Landmark'}
                      >
                        <Mic className="h-4 w-4 shrink-0" />
                        <span className="hidden md:inline">Dictate Landmark</span>
                        <span className="sr-only md:hidden">Dictate Landmark</span>
                      </Button>
                    )}

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleGetCurrentLocation}
                      disabled={gettingLocation || fetchingLandmark}
                      className="gap-1.5 h-11 px-3 border-slate-200 text-ic-blue"
                      aria-label="Use My Current Location"
                      title="Use My Current Location"
                    >
                      {gettingLocation || fetchingLandmark ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                          <span className="hidden md:inline">Auto-Fetching Landmark...</span>
                          <span className="sr-only md:hidden">Auto-Fetching Landmark...</span>
                        </>
                      ) : (
                        <>
                          <Navigation className="h-4 w-4 text-ic-blue shrink-0" />
                          <span className="hidden md:inline">Use My Current Location</span>
                          <span className="sr-only md:hidden">Use My Current Location</span>
                        </>
                      )}
                    </Button>
                  </div>
                </div>

                <Input
                  id="address"
                  placeholder="Street or landmark"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />

                {/* Interactive Leaflet Map Pin Picker */}
                <div className="space-y-1 w-full overflow-hidden">
                  <span className="text-[11px] font-semibold text-slate-500 block">
                    Interactive Location Map (Click or drag pin to adjust exact location):
                  </span>
                  <div className="h-[260px] w-full rounded-xl overflow-hidden border border-slate-200">
                    <LocationPicker
                      latitude={latitude}
                      longitude={longitude}
                      onChange={handleMapLocationChange}
                      className="h-full w-full"
                    />
                  </div>
                </div>

                {locationSuccess && latitude !== null && longitude !== null && (
                  <p className="text-xs text-emerald-600 font-semibold flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    GPS / Map Coordinates selected ({latitude.toFixed(5)}, {longitude.toFixed(5)})
                  </p>
                )}
              </div>

              {/* Photo Evidence Upload */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                    Photo Evidence <span className="text-rose-500">*</span>
                  </label>
                  <span className="text-xs text-ai-indigo font-semibold flex items-center gap-1">
                    <Sparkles className="h-3.5 w-3.5" />
                    At least 1 photo required for AI triage
                  </span>
                </div>

                <PhotoUpload
                  value={evidenceUrls}
                  onChange={setEvidenceUrls}
                  maxFiles={5}
                />
                <CitizenPhotoVisionAssist
                  imageUrl={evidenceUrls[0] || null}
                  complaintHint={description || title}
                  categories={categories}
                  selectedCategoryId={categoryId}
                  onApplySuggestedCategory={(suggestedId) => {
                    setCategoryId(suggestedId);
                    toast.success('Applied visual issue category suggestion.');
                  }}
                />
                {errors.photos && <p className="text-xs text-rose-600">{errors.photos}</p>}
              </div>

              {/* Form Actions */}
              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-3 pt-4 border-t border-slate-100">
                <Link href="/citizen" className="w-full sm:w-auto">
                  <Button variant="outline" type="button" disabled={isSubmitting || checkingDuplicates} className="w-full sm:w-auto border-slate-200">
                    Cancel
                  </Button>
                </Link>
                <Button type="submit" disabled={isSubmitting || checkingDuplicates} className="w-full sm:w-auto min-w-[140px] bg-ic-blue hover:bg-blue-700 text-white font-medium">
                  {checkingDuplicates ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin mr-2" />
                      Checking Duplicates...
                    </>
                  ) : isSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin mr-2" />
                      Submitting...
                    </>
                  ) : (
                    'Submit Complaint'
                  )}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Voice Dictation Error / Permission Modal */}
        <Dialog open={!!voiceErrorModal} onOpenChange={(open) => !open && setVoiceErrorModal(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-rose-600">
                <MicOff className="h-5 w-5 text-rose-600 shrink-0" />
                {voiceErrorModal?.title}
              </DialogTitle>
              <DialogDescription className="text-slate-700 text-sm pt-2">
                {voiceErrorModal?.message}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="default" onClick={() => setVoiceErrorModal(null)}>
                Understood
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}


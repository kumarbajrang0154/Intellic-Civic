'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { User, Mail, MapPin, Phone, CheckCircle2, Sparkles, Loader2, UploadCloud, LogOut } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { toast } from 'sonner';

function CitizenProfileForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isFirstTimeParam = searchParams.get('firstTime') === 'true';

  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [uploadingAvatar, setUploadingAvatar] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const [mobileNumber, setMobileNumber] = React.useState('');
  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [address, setAddress] = React.useState('');
  const [avatarUrl, setAvatarUrl] = React.useState('');
  const [isProfileComplete, setIsProfileComplete] = React.useState(false);

  const handleAvatarFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingAvatar(true);
    try {
      let secureUrl = '';
      try {
        const sigRes = await fetch('/api/upload/signature', { method: 'POST' });
        if (sigRes.ok) {
          const sigData = await sigRes.json();
          if (sigData.cloudName && sigData.cloudName !== 'demo' && sigData.apiKey !== '1234567890') {
            const { timestamp, signature, cloudName, apiKey } = sigData;
            const formData = new FormData();
            formData.append('file', file);
            formData.append('api_key', apiKey);
            formData.append('timestamp', String(timestamp));
            formData.append('signature', signature);

            const uploadRes = await fetch(
              `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
              { method: 'POST', body: formData },
            );

            if (uploadRes.ok) {
              const uploadData = await uploadRes.json();
              secureUrl = uploadData.secure_url;
            }
          }
        }
      } catch (cloudErr) {
        // Cloudinary unavailable, proceed to data URL fallback
      }

      if (!secureUrl) {
        secureUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
      }

      setAvatarUrl(secureUrl);
      toast.success('Profile photo uploaded! Click "Save & Continue" to persist.');
    } catch (err: any) {
      toast.error('Failed to upload image: ' + (err.message || 'Unknown error'));
    } finally {
      setUploadingAvatar(false);
    }
  };

  // Fetch current citizen profile
  React.useEffect(() => {
    async function loadProfile() {
      try {
        const res = await fetch('/api/citizen/profile');
        if (res.ok) {
          const data = await res.json();
          if (data.profile) {
            setMobileNumber(data.profile.mobileNumber || '');
            setName(data.profile.name || '');
            setEmail(data.profile.email || '');
            setAddress(data.profile.address || '');
            setAvatarUrl(data.profile.avatarUrl || '');
            setIsProfileComplete(Boolean(data.profile.isProfileComplete));
          }
        }
      } catch (err) {
        console.error('Failed to load citizen profile', err);
      } finally {
        setLoading(false);
      }
    }
    loadProfile();
  }, []);

  const redirectTimerRef = React.useRef<NodeJS.Timeout | null>(null);

  React.useEffect(() => {
    const cancelRedirect = () => {
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
        redirectTimerRef.current = null;
      }
    };
    window.addEventListener('beforeunload', cancelRedirect);
    window.addEventListener('pagehide', cancelRedirect);
    return () => {
      cancelRedirect();
      window.removeEventListener('beforeunload', cancelRedirect);
      window.removeEventListener('pagehide', cancelRedirect);
    };
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('Please enter your full name');
      return;
    }
    if (!email.trim() || !email.includes('@')) {
      setError('Please enter a valid Gmail / Email address');
      return;
    }
    if (!address.trim()) {
      setError('Please enter your residential address');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/citizen/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          email,
          address,
          avatarUrl,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Failed to update profile');
      }

      setIsProfileComplete(true);
      toast.success('Profile saved successfully!');
      if (isFirstTimeParam || !isProfileComplete) {
        if (redirectTimerRef.current) {
          clearTimeout(redirectTimerRef.current);
        }
        redirectTimerRef.current = setTimeout(() => {
          router.push('/citizen');
        }, 1000);
      }
    } catch (err: any) {
      setError(err.message || 'Error saving profile');
      toast.error(err.message || 'Error saving profile');
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      window.location.href = '/login/citizen';
    }
  };

  return (
    <AppShell
      user={{
        name: name || 'Citizen',
        role: 'CITIZEN',
        avatarUrl: avatarUrl || null,
      }}
    >
      <div className="mx-auto w-full max-w-5xl px-4 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-6">
        {/* Welcome Banner for First Time Users */}
        {(isFirstTimeParam || !isProfileComplete) && (
          <Alert className="border-primary/40 bg-primary/5 text-primary">
            <Sparkles className="h-5 w-5 text-primary shrink-0" />
            <AlertTitle className="font-bold text-base">Complete Your Citizen Profile</AlertTitle>
            <AlertDescription className="text-sm mt-1">
              Welcome to IntelliCivic! Please fill out your profile details (Name, Gmail, Address & Profile Picture) before filing complaints.
            </AlertDescription>
          </Alert>
        )}

        <div className="border-b pb-4">
          <h1 className="hidden md:block text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            Citizen Profile Settings
          </h1>
          <p className="text-muted-foreground text-xs sm:text-sm mt-1">
            Manage your personal contact details, verified mobile number, address, and profile picture.
          </p>
        </div>

        {loading ? (
          <Card className="p-8 text-center">
            <Loader2 className="h-8 w-8 animate-spin mx-auto text-primary mb-2" />
            <p className="text-sm text-muted-foreground">Loading profile details...</p>
          </Card>
        ) : (
          <form onSubmit={handleSaveProfile} className="space-y-6">
            <Card className="shadow-sm">
              <CardHeader>
                <CardTitle className="text-lg">Personal Information</CardTitle>
                <CardDescription>
                  Your details are used for official complaint resolution notifications and municipal records.
                </CardDescription>
              </CardHeader>

              <CardContent className="p-4 sm:p-6 space-y-5">
                {error && (
                  <Alert variant="destructive">
                    <AlertTitle>Profile Update Error</AlertTitle>
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}

                {/* Profile Avatar Selector / Upload */}
                <div className="flex flex-col sm:flex-row items-center gap-4 p-4 bg-muted/40 rounded-xl border">
                  <div className="relative h-20 w-20 rounded-full border-2 border-primary/30 overflow-hidden bg-muted flex items-center justify-center shrink-0">
                    {avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={avatarUrl} alt={name || 'Avatar'} className="h-full w-full object-cover" referrerPolicy="no-referrer" />
                    ) : (
                      <User className="h-10 w-10 text-muted-foreground" />
                    )}
                  </div>

                  <div className="space-y-2 text-center sm:text-left flex-1 min-w-0 w-full">
                    <div className="font-semibold text-sm">Profile Picture</div>
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full min-w-0">
                      <Input
                        type="url"
                        placeholder="Image URL or upload"
                        value={avatarUrl}
                        onChange={(e) => setAvatarUrl(e.target.value)}
                        className="font-mono w-full sm:flex-1 min-w-0 text-base md:text-sm"
                      />
                      <input
                        type="file"
                        ref={fileInputRef}
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={handleAvatarFileUpload}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={uploadingAvatar}
                        onClick={() => fileInputRef.current?.click()}
                        className="h-11 px-3 md:h-9 md:px-3 text-xs gap-1.5 shrink-0"
                        aria-label="Upload Photo"
                        title="Upload Photo"
                      >
                        {uploadingAvatar ? (
                          <Loader2 className="h-4 w-4 md:h-3.5 md:h-3.5 animate-spin shrink-0" />
                        ) : (
                          <UploadCloud className="h-4 w-4 md:h-3.5 md:h-3.5 shrink-0" />
                        )}
                        <span className="hidden md:inline">{uploadingAvatar ? 'Uploading...' : 'Upload Photo'}</span>
                        <span className="sr-only md:hidden">Upload Photo</span>
                      </Button>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Upload a photo from your device, enter an image URL, or choose a sample avatar below.
                    </p>

                    {/* Quick Preset Avatars */}
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 pt-1 min-w-0">
                      <span className="text-[11px] font-medium text-muted-foreground shrink-0">Preset:</span>
                      {[
                        'https://api.dicebear.com/7.x/avataaars/svg?seed=Citizen1',
                        'https://api.dicebear.com/7.x/avataaars/svg?seed=Citizen2',
                        'https://api.dicebear.com/7.x/avataaars/svg?seed=Citizen3',
                      ].map((url, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setAvatarUrl(url)}
                          className="inline-flex items-center justify-center h-11 px-3 rounded border bg-background hover:bg-accent text-foreground font-medium text-sm"
                        >
                          Avatar {idx + 1}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Verified Mobile Number (Disabled) */}
                <div className="space-y-2">
                  <label className="text-sm font-medium flex items-center gap-1.5">
                    <Phone className="h-4 w-4 text-primary" />
                    <span>Verified Mobile Number</span>
                  </label>
                  <div className="relative">
                    <Input
                      type="text"
                      value={mobileNumber ? `+91 ${mobileNumber}` : ''}
                      disabled
                      className="bg-muted text-muted-foreground font-medium"
                    />
                    <span className="absolute right-3 top-2.5 text-xs text-emerald-600 font-semibold flex items-center gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Verified
                    </span>
                  </div>
                </div>

                {/* Full Name */}
                <div className="space-y-2">
                  <label htmlFor="name" className="text-sm font-medium flex items-center gap-1.5">
                    <User className="h-4 w-4 text-primary" />
                    <span>Full Name <span className="text-destructive">*</span></span>
                  </label>
                  <Input
                    id="name"
                    type="text"
                    placeholder="e.g. Bajrang Kumar"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>

                {/* Gmail / Email Address */}
                <div className="space-y-2">
                  <label htmlFor="email" className="text-sm font-medium flex items-center gap-1.5">
                    <Mail className="h-4 w-4 text-primary" />
                    <span>Gmail / Email Address <span className="text-destructive">*</span></span>
                  </label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="e.g. citizen@gmail.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>

                {/* Residential / Locality Address */}
                <div className="space-y-2">
                  <label htmlFor="address" className="text-sm font-medium flex items-center gap-1.5">
                    <MapPin className="h-4 w-4 text-primary" />
                    <span>Residential / Area Address <span className="text-destructive">*</span></span>
                  </label>
                  <Textarea
                    id="address"
                    rows={3}
                    placeholder="e.g. House 42, Main Road"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    required
                  />
                </div>
              </CardContent>
            </Card>

            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-4 border-t border-slate-200">
              <Button
                type="button"
                variant="outline"
                onClick={handleLogout}
                className="w-full sm:w-auto text-rose-700 border-rose-200 hover:bg-rose-50 h-11 px-4 gap-1.5 md:hidden"
              >
                <LogOut className="h-4 w-4" />
                Sign Out / Logout
              </Button>
              <div className="flex flex-col sm:flex-row items-center gap-3 w-full sm:w-auto sm:ml-auto">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => router.push('/citizen')}
                  className="w-full sm:w-auto h-11 px-4"
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={saving} className="w-full sm:w-auto h-11 px-4">
                  {saving ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Saving Profile...
                    </>
                  ) : (
                    'Save & Continue'
                  )}
                </Button>
              </div>
            </div>
          </form>
        )}
      </div>
    </AppShell>
  );
}

export default function CitizenProfilePage() {
  return (
    <React.Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center p-8">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      }
    >
      <CitizenProfileForm />
    </React.Suspense>
  );
}

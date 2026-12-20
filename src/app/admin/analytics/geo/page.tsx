'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { PageHeader } from '@/components/admin/page-header';
import { GeoIntelligenceDashboard } from '@/components/admin/geo-intelligence-dashboard';

export default function AdminGeoIntelligencePage() {
  const [user, setUser] = useState({ name: 'Admin', role: 'ADMIN' });

  useEffect(() => {
    fetch('/api/auth/me', { headers: { 'x-handled-inline': 'true' } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.user) {
          setUser({
            name: data.user.name || 'Admin',
            role: data.user.role || 'ADMIN',
          });
        }
      })
      .catch(() => {});
  }, []);

  return (
    <AppShell user={{ name: user.name, role: user.role as 'ADMIN' | 'SUPER_ADMIN' }}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PageHeader
            title="Geo-Spatial Civic Intelligence"
            description="DBSCAN Haversine clustering, convex-hull hotspot polygons, ward dispersion diagnostics, and spatial-temporal trends"
          />
          <Link
            href="/admin/analytics"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E2D9] bg-white px-3 py-1.5 text-xs font-medium text-[#131E20] hover:bg-[#F9F8F6]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Analytics & Reports
          </Link>
        </div>

        <GeoIntelligenceDashboard detailRoutePrefix="/admin/complaints" />
      </div>
    </AppShell>
  );
}

'use client';

import React, { useEffect, useState } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { PageHeader } from '@/components/admin/page-header';
import { ResourceAllocationDashboard } from '@/components/admin/resource-allocation-dashboard';

export default function AdminResourceAllocationPage() {
  const [user, setUser] = useState({ name: 'Admin', role: 'ADMIN' });

  useEffect(() => {
    fetch('/api/auth/me', { headers: { 'x-handled-inline': 'true' } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.user) {
          setUser({ name: data.user.name || 'Admin', role: data.user.role || 'ADMIN' });
        }
      })
      .catch(() => {});
  }, []);

  return (
    <AppShell user={{ name: user.name, role: user.role as 'ADMIN' | 'SUPER_ADMIN' }}>
      <div className="space-y-6">
        <PageHeader
          title="Intelligent Resource Allocation"
          description="Google OR-Tools constraint-based worker assignment recommendations with workload balancing and officer approval"
        />
        <ResourceAllocationDashboard detailBasePath="/admin/complaints" />
      </div>
    </AppShell>
  );
}

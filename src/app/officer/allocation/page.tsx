'use client';

import React, { useEffect, useState } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { PageHeader } from '@/components/admin/page-header';
import { ResourceAllocationDashboard } from '@/components/admin/resource-allocation-dashboard';

export default function OfficerResourceAllocationPage() {
  const [user, setUser] = useState({ name: 'Department Officer', role: 'DEPARTMENT_OFFICER' });

  useEffect(() => {
    fetch('/api/auth/me', { headers: { 'x-handled-inline': 'true' } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.user) {
          setUser({
            name: data.user.name || 'Department Officer',
            role: data.user.role || 'DEPARTMENT_OFFICER',
          });
        }
      })
      .catch(() => {});
  }, []);

  return (
    <AppShell user={{ name: user.name, role: user.role as 'DEPARTMENT_OFFICER' }}>
      <div className="space-y-6">
        <PageHeader
          title="Field Worker Resource Allocation"
          description="Optimize task allocation across your assigned field workers with explicit approval before dispatch"
        />
        <ResourceAllocationDashboard detailBasePath="/officer/complaints" />
      </div>
    </AppShell>
  );
}

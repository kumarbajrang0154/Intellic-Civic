'use client';

import React, { useEffect, useState } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { PageHeader } from '@/components/admin/page-header';
import { ResourceAllocationDashboard } from '@/components/admin/resource-allocation-dashboard';

export default function DeptHeadResourceAllocationPage() {
  const [user, setUser] = useState({ name: 'Department Head', role: 'DEPARTMENT_HEAD' });

  useEffect(() => {
    fetch('/api/auth/me', { headers: { 'x-handled-inline': 'true' } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.user) {
          setUser({
            name: data.user.name || 'Department Head',
            role: data.user.role || 'DEPARTMENT_HEAD',
          });
        }
      })
      .catch(() => {});
  }, []);

  return (
    <AppShell user={{ name: user.name, role: user.role as 'DEPARTMENT_HEAD' }}>
      <div className="space-y-6">
        <PageHeader
          title="Department Resource Allocation"
          description="Balance open complaints across active department field workers with officer review before dispatch"
        />
        <ResourceAllocationDashboard detailBasePath="/dept-head/complaints" />
      </div>
    </AppShell>
  );
}

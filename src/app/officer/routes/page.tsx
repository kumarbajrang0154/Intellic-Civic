'use client';

import React, { useEffect, useState } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { PageHeader } from '@/components/admin/page-header';
import { StaffRoutePlanner } from '@/components/admin/staff-route-planner';

export default function OfficerRoutesPage() {
  const [user, setUser] = useState({ name: 'Department Officer', role: 'DEPARTMENT_OFFICER' });

  useEffect(() => {
    fetch('/api/auth/me', { headers: { 'x-handled-inline': 'true' } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.user) setUser({ name: data.user.name || 'Department Officer', role: data.user.role || 'DEPARTMENT_OFFICER' });
      })
      .catch(() => {});
  }, []);

  return (
    <AppShell user={{ name: user.name, role: user.role as 'DEPARTMENT_OFFICER' }}>
      <div className="space-y-6">
        <PageHeader
          title="Field Route Optimization"
          description="Inspect optimized multi-stop visiting routes for field workers assigned to you"
        />
        <StaffRoutePlanner detailRoutePrefix="/officer/complaints" />
      </div>
    </AppShell>
  );
}

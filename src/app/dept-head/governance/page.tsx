'use client';

import React, { useEffect, useState } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { PageHeader } from '@/components/admin/page-header';
import { GovernanceIntelligenceDashboard } from '@/components/admin/governance-intelligence-dashboard';

export default function DeptHeadGovernanceIntelligencePage() {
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
          title="Department Governance Intelligence"
          description="SLA compliance, turnaround percentiles, reopened case rates, citizen satisfaction, and explainable ward fairness metrics scoped to your department"
        />

        <GovernanceIntelligenceDashboard departmentLockedLabel="Locked to Your Department" />
      </div>
    </AppShell>
  );
}

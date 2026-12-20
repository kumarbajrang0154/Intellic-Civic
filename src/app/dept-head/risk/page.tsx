'use client';

import React, { useEffect, useState } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { PageHeader } from '@/components/admin/page-header';
import { RiskIntelligenceDashboard } from '@/components/admin/risk-intelligence-dashboard';

export default function DeptHeadRiskIntelligencePage() {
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
          title="Department Predictive Risk Intelligence"
          description="Explainable ward risk scores, recurring complaint zones, and weekly volume forecasts scoped strictly to your department"
        />

        <RiskIntelligenceDashboard departmentLockedLabel="Locked to Your Department" />
      </div>
    </AppShell>
  );
}

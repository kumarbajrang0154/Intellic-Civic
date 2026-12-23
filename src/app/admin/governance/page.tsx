'use client';

import React, { useEffect, useState } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { PageHeader } from '@/components/admin/page-header';
import { GovernanceIntelligenceDashboard } from '@/components/admin/governance-intelligence-dashboard';

export default function AdminGovernanceIntelligencePage() {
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
        <PageHeader
          title="Explainable Governance Intelligence"
          description="Auditable department and ward scorecards covering SLA compliance, median turnaround, reopened complaints, citizen satisfaction, and fairness context"
        />

        <GovernanceIntelligenceDashboard />
      </div>
    </AppShell>
  );
}

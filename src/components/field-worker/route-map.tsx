'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import type { PlannedRouteStop } from '@/services/route-planning-service';

const RouteMapInner = dynamic(() => import('./route-map-inner'), {
  ssr: false,
  loading: () => (
    <div className="h-[320px] w-full rounded-xl border border-[#E5E2D9] bg-[#F9F8F6] flex items-center justify-center text-xs text-slate-500">
      Loading interactive route map...
    </div>
  ),
});

export interface RouteMapProps {
  origin: { lat: number; lng: number } | null;
  stops: PlannedRouteStop[];
  returnToOrigin?: boolean;
  detailRoutePrefix?: string;
  className?: string;
}

export function RouteMap(props: RouteMapProps) {
  return <RouteMapInner {...props} />;
}

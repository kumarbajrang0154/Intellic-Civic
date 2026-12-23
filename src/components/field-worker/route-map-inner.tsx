'use client';

import React, { useEffect, useMemo } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from 'react-leaflet';
import type { PlannedRouteStop } from '@/services/route-planning-service';

interface RouteMapInnerProps {
  origin: { lat: number; lng: number } | null;
  stops: PlannedRouteStop[];
  returnToOrigin?: boolean;
  detailRoutePrefix?: string;
  className?: string;
}

function createSequenceIcon(seq: number, priority: string | null) {
  const color =
    priority === 'CRITICAL'
      ? '#dc2626'
      : priority === 'HIGH'
      ? '#ea580c'
      : priority === 'LOW'
      ? '#059669'
      : '#3468A1';
  return L.divIcon({
    className: 'ic-route-marker',
    html: `<div style="width:26px;height:26px;border-radius:9999px;background:${color};color:#fff;font-size:12px;font-weight:700;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.28);">${seq}</div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
}

function createDepotIcon() {
  return L.divIcon({
    className: 'ic-route-depot',
    html: `<div style="width:22px;height:22px;border-radius:4px;background:#131E20;color:#fff;font-size:10px;font-weight:700;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 2px 5px rgba(0,0,0,0.25);">S</div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

function FitRouteBounds({ points }: { points: Array<[number, number]> }) {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0], 15);
      return;
    }
    const bounds = L.latLngBounds(points);
    map.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
  }, [map, points]);
  return null;
}

export default function RouteMapInner({
  origin,
  stops,
  returnToOrigin = false,
  detailRoutePrefix = '/field-worker/complaints',
  className = 'h-[320px] w-full rounded-xl overflow-hidden border border-[#E5E2D9]',
}: RouteMapInnerProps) {
  const validStops = useMemo(
    () =>
      stops.filter(
        (s): s is PlannedRouteStop & { latitude: number; longitude: number } =>
          typeof s.latitude === 'number' &&
          Number.isFinite(s.latitude) &&
          typeof s.longitude === 'number' &&
          Number.isFinite(s.longitude),
      ),
    [stops],
  );

  const pathPoints = useMemo(() => {
    const pts: Array<[number, number]> = [];
    if (origin) pts.push([origin.lat, origin.lng]);
    for (const s of validStops) pts.push([s.latitude, s.longitude]);
    return pts;
  }, [origin, validStops]);

  const showExplicitDepot = Boolean(
    origin &&
      (validStops.length === 0 ||
        Math.abs(origin.lat - validStops[0].latitude) > 0.0001 ||
        Math.abs(origin.lng - validStops[0].longitude) > 0.0001),
  );

  const center: [number, number] = pathPoints[0] ?? [28.6139, 77.209];

  if (validStops.length === 0) {
    return (
      <div className={`${className} flex items-center justify-center bg-[#F9F8F6] text-xs text-slate-500`}>
        No GPS-tagged stops available to plot.
      </div>
    );
  }

  const returnLine: Array<[number, number]> | null =
    returnToOrigin && origin && validStops.length > 0
      ? [
          [validStops[validStops.length - 1].latitude, validStops[validStops.length - 1].longitude],
          [origin.lat, origin.lng],
        ]
      : null;

  return (
    <div className={className}>
      <MapContainer center={center} zoom={13} scrollWheelZoom={false} className="h-full w-full z-0">
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitRouteBounds points={pathPoints} />

        {pathPoints.length >= 2 && (
          <Polyline positions={pathPoints} pathOptions={{ color: '#3468A1', weight: 4, opacity: 0.85 }} />
        )}
        {returnLine && (
          <Polyline
            positions={returnLine}
            pathOptions={{ color: '#0D6E6E', weight: 3, opacity: 0.8, dashArray: '6,8' }}
          />
        )}

        {showExplicitDepot && origin && (
          <Marker position={[origin.lat, origin.lng]} icon={createDepotIcon()}>
            <Popup>
              <div className="text-xs font-semibold">Route Start / Depot</div>
            </Popup>
          </Marker>
        )}

        {validStops.map((stop) => (
          <Marker
            key={stop.id}
            position={[stop.latitude, stop.longitude]}
            icon={createSequenceIcon(stop.sequence, stop.priority)}
          >
            <Popup>
              <div className="text-xs space-y-1">
                <div className="font-bold">
                  Stop #{stop.sequence} · {stop.ticketId}
                </div>
                <div>{stop.titleEn || stop.title}</div>
                <div className="text-slate-600">
                  {stop.priority || 'MEDIUM'} · +{stop.legDistanceKm} km (~{stop.estimatedTravelMinutes} min)
                </div>
                <a href={`${detailRoutePrefix}/${stop.id}`} className="text-[#3468A1] underline font-semibold">
                  Open complaint
                </a>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}

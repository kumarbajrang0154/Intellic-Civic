import { test, expect } from '@playwright/test';
import {
  DEFAULT_DUPLICATE_THRESHOLD,
  computeGeoProximityScore,
  computeTemporalProximityScore,
  scoreCandidatesWithTsFallback,
  scoreSemanticDuplicates,
} from '@/services/semantic-duplicate-service';
import { validateDuplicateCheckInput } from '@/lib/validation';

test.describe('Module 2 — Intelligent Semantic Duplicate Detection (TypeScript Services)', () => {
  test('computeGeoProximityScore and computeTemporalProximityScore decay accurately', () => {
    expect(computeGeoProximityScore(0)).toBe(1);
    expect(computeGeoProximityScore(100)!).toBeGreaterThan(0.9);
    expect(computeGeoProximityScore(1500)).toBe(0);

    const now = new Date('2026-12-18T12:00:00Z');
    const recent = computeTemporalProximityScore(now, new Date('2026-12-18T06:00:00Z'));
    const stale = computeTemporalProximityScore(now, new Date('2026-09-01T12:00:00Z'));
    expect(recent.score!).toBeGreaterThan(0.95);
    expect(recent.hoursApart).toBe(6);
    expect(stale.score).toBe(0);
  });

  test('TS multi-factor fallback matches Hinglish-to-English issue while rejecting co-located, far, and stale negatives', () => {
    const res = scoreCandidatesWithTsFallback({
      query: {
        id: 'q-1',
        ticketId: 'IC-Q1',
        title: 'School ke paas sadak par bada gaddha',
        description: 'School ke paas road par bahut bada pothole hai aur baarish ke time paani bhar jata hai.',
        categoryId: 'cat-roads',
        latitude: 28.6139,
        longitude: 77.209,
        createdAt: '2026-12-18T10:00:00Z',
      },
      candidates: [
        {
          id: 'c-match',
          ticketId: 'IC-M1',
          title: 'Deep pothole road crater filled with rainwater near school',
          description: 'Flooded asphalt crater outside school entrance trapping traffic.',
          categoryId: 'cat-roads',
          category: 'Roads & Infrastructure',
          latitude: 28.6142,
          longitude: 77.2092,
          createdAt: '2026-12-18T04:00:00Z',
        },
        {
          id: 'c-colocated-unrelated',
          ticketId: 'IC-M2',
          title: 'Uncollected garbage dump overflowing near market',
          description: 'Sanitation bin emitting foul odor on curb.',
          categoryId: 'cat-sanitation',
          category: 'Sanitation & Solid Waste',
          latitude: 28.61391,
          longitude: 77.20901,
          createdAt: '2026-12-18T09:00:00Z',
        },
        {
          id: 'c-far-away',
          ticketId: 'IC-M3',
          title: 'Deep pothole road crater filled with rainwater near school',
          description: 'Flooded asphalt crater outside school entrance trapping traffic.',
          categoryId: 'cat-roads',
          category: 'Roads & Infrastructure',
          latitude: 28.72,
          longitude: 77.31,
          createdAt: '2026-12-18T08:00:00Z',
        },
        {
          id: 'c-stale',
          ticketId: 'IC-M4',
          title: 'Deep pothole road crater filled with rainwater near school',
          description: 'Flooded asphalt crater outside school entrance trapping traffic.',
          categoryId: 'cat-roads',
          category: 'Roads & Infrastructure',
          latitude: 28.614,
          longitude: 77.2091,
          createdAt: '2026-09-01T08:00:00Z',
        },
      ],
      threshold: DEFAULT_DUPLICATE_THRESHOLD,
    });

    expect(res.ok).toBe(true);
    expect(res.semanticBackend).toBe('ts-multifactor-fallback');
    expect(res.matches.map((m) => m.id)).toEqual(['c-match']);
    expect(res.matches[0].categoryMatch).toBe(true);
    expect(res.matches[0].reasons.length).toBeGreaterThan(0);
    expect(res.clusters.length).toBe(1);
    expect(res.clusters[0].memberCount).toBe(2);
  });

  test('scoreSemanticDuplicates gracefully falls back when ML_SERVICE_URL is disabled', async () => {
    const prev = process.env.ML_SERVICE_URL;
    process.env.ML_SERVICE_URL = 'false';
    try {
      const out = await scoreSemanticDuplicates({
        query: {
          title: 'Open sewer drain overflowing outside hospital',
          description: 'Blocked drainage line flooding road with sewage.',
          categoryId: 'cat-water',
          latitude: 28.6182,
          longitude: 77.2021,
          createdAt: '2026-12-18T10:00:00Z',
        },
        candidates: [
          {
            id: 'cand-drain',
            ticketId: 'IC-D1',
            title: 'Blocked sewer drain flooding street near civil hospital',
            description: 'Sewage drainage overflow outside main hospital gate.',
            categoryId: 'cat-water',
            latitude: 28.6185,
            longitude: 77.2023,
            createdAt: '2026-12-18T06:00:00Z',
          },
        ],
      });
      expect(out.ok).toBe(true);
      expect(out.semanticBackend).toBe('ts-multifactor-fallback');
      expect(out.matches.length).toBe(1);
      expect(out.matches[0].ticketId).toBe('IC-D1');
    } finally {
      if (prev === undefined) delete process.env.ML_SERVICE_URL;
      else process.env.ML_SERVICE_URL = prev;
    }
  });

  test('validateDuplicateCheckInput accepts optional categoryId safely', () => {
    const valid = validateDuplicateCheckInput({
      title: 'Burst pipe leak',
      description: 'Water supply pipe leaking heavily near market corner.',
      categoryId: 'cat-water',
      latitude: 28.61,
      longitude: 77.21,
    });
    expect(valid.success).toBe(true);
    expect(valid.data?.categoryId).toBe('cat-water');
  });
});

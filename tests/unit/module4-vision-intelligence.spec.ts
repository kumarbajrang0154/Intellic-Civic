import { test, expect } from '@playwright/test';
import {
  analyzeImageWithPythonCv,
  buildSafeImagePreview,
  complaintVisionAnalyzeSchema,
  hashImageSource,
  isSupportedVisionImageSource,
  visionPrecheckSchema,
} from '@/services/vision-intelligence-service';
import {
  beforeAfterVerifyRequestSchema,
  verifyComplaintBeforeAfterPhotos,
} from '@/services/before-after-verification-service';

test.describe('Module 4 — AI Computer Vision Service & Before/After Verification', () => {
  test('vision schemas and safe preview helpers sanitize data URIs cleanly', () => {
    expect(isSupportedVisionImageSource('data:image/jpeg;base64,abc123')).toBe(true);
    expect(isSupportedVisionImageSource('https://example.com/photo.jpg')).toBe(true);
    expect(isSupportedVisionImageSource('ftp://example.com/photo.jpg')).toBe(false);
    expect(isSupportedVisionImageSource('')).toBe(false);

    const tinyUri = 'data:image/jpeg;base64,' + 'A'.repeat(2000);
    const hash = hashImageSource(tinyUri);
    const preview = buildSafeImagePreview(tinyUri, hash);
    expect(preview.length).toBeLessThan(120);
    expect(preview).toContain('sha256:');

    const pre = visionPrecheckSchema.parse({ imageSource: tinyUri, confThreshold: 0.35 });
    expect(pre.confThreshold).toBe(0.35);

    const req = complaintVisionAnalyzeSchema.parse({ imageSourceType: 'EVIDENCE_AFTER' });
    expect(req.imageSourceType).toBe('EVIDENCE_AFTER');
    expect(() => beforeAfterVerifyRequestSchema.parse({ beforeEvidenceId: '' })).toThrow();
  });

  test('analyzeImageWithPythonCv degrades honestly without fake detections when ML_SERVICE_URL is disabled', async () => {
    const prevUrl = process.env.ML_SERVICE_URL;
    delete process.env.ML_SERVICE_URL;
    try {
      const out = await analyzeImageWithPythonCv('data:image/jpeg;base64,/9j/4AAQSkZJRg==');
      expect(out.ok).toBe(false);
      expect(out.status).toBe('UNVERIFIED_OFFLINE');
      expect(out.provider).toBe('ts-fallback-unverified');
      expect(out.detections).toEqual([]);
      expect(out.topConfidence).toBeNull();
      expect(out.supportedClasses).toEqual([
        'pothole',
        'garbage_accumulation',
        'infrastructure_damage',
      ]);

      const bad = await analyzeImageWithPythonCv('file:///etc/passwd');
      expect(bad.status).toBe('IMAGE_UNREADABLE');
      expect(bad.detections).toEqual([]);
    } finally {
      if (prevUrl !== undefined) process.env.ML_SERVICE_URL = prevUrl;
    }
  });

  test('verifyComplaintBeforeAfterPhotos enforces DEPARTMENT_OFFICER RBAC and uses real schema fields cleanly', async () => {
    const mockDb = {
      complaint: {
        findUnique: async (args: any) => {
          // Verify fixed Prisma field names (no nonexistent assignedOfficerId / createdAt on Evidence)
          expect(args.select.images.orderBy).toEqual({ uploadedAt: 'asc' });
          expect(args.select.evidence.orderBy).toEqual({ uploadedAt: 'asc' });
          expect(args.select.assignment.select).toEqual({ departmentOfficerId: true });
          expect(args.select.assignedOfficerId).toBeUndefined();

          return {
            id: 'c-cv-1',
            ticketId: 'INC-2026-CV1',
            title: 'Broken road outside gate',
            titleEn: 'Broken road outside gate',
            description: 'Large pothole repaired',
            descriptionEn: 'Large pothole repaired',
            departmentId: 'dept-roads',
            municipalityId: 'mun-1',
            category: { name: 'Roads & Infrastructure' },
            images: [{ id: 'img-1', imageUrl: 'https://cdn.example.com/intake.jpg' }],
            evidence: [
              {
                id: 'ev-after',
                stage: 'AFTER',
                imageUrl: 'https://cdn.example.com/after.jpg',
                uploadedAt: new Date('2026-12-18T10:00:00Z'),
              },
            ],
            assignment: { departmentOfficerId: 'off-roads-1' },
            aiPrediction: null,
          };
        },
      },
      aiPrediction: { update: async () => ({}) },
    };

    const res = await verifyComplaintBeforeAfterPhotos(
      'c-cv-1',
      {
        id: 'off-roads-1',
        name: 'Officer One',
        role: 'DEPARTMENT_OFFICER',
        departmentId: 'dept-roads',
        municipalityId: 'mun-1',
      },
      {
        db: mockDb,
        skipAudit: true,
        verifier: async () => ({
          workVerified: true,
          issueResolved: true,
          sameLocationLikelihood: 0.88,
          confidence: 0.86,
          summary: 'Asphalt patched cleanly.',
          provider: 'gemini',
        }),
      },
    );

    expect(res.ok).toBe(true);
    expect(res.verification.workVerified).toBe(true);

    await expect(
      verifyComplaintBeforeAfterPhotos(
        'c-cv-1',
        {
          id: 'off-other',
          name: 'Other Officer',
          role: 'DEPARTMENT_OFFICER',
          departmentId: 'dept-sanitation',
          municipalityId: 'mun-1',
        },
        { db: mockDb, skipAudit: true },
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});

import { test, expect } from '@playwright/test';
import {
  analyzeComplaintIntelligence,
  resolveDbCategoryAndDepartment,
  mlAnalyzeResponseSchema,
} from '@/services/ai-intelligence-service';
import { DEFAULT_CATEGORIES } from '@/services/ai-provider';

const SAMPLE_DEPARTMENTS = [
  { id: 'dept_roads_infra', name: 'Roads & Infrastructure' },
  { id: 'dept_water_sanitation', name: 'Water Supply & Sanitation' },
  { id: 'dept_solid_waste', name: 'Sanitation & Solid Waste' },
  { id: 'dept_electricity_lights', name: 'Electricity & Streetlights' },
  { id: 'dept_health_sanitation', name: 'Health & Public Sanitation' },
  { id: 'dept_urban_planning', name: 'Urban Planning & Encroachment' },
];

const SAMPLE_CATEGORIES = DEFAULT_CATEGORIES.map((c) => ({
  ...c,
  departmentId:
    c.id === 'cat-roads'
      ? 'dept_roads_infra'
      : c.id === 'cat-water'
      ? 'dept_water_sanitation'
      : c.id === 'cat-sanitation'
      ? 'dept_solid_waste'
      : 'dept_electricity_lights',
}));

test.describe('Module 1 — Advanced AI Complaint Intelligence (TypeScript Adapter & Fallback)', () => {
  test('resolveDbCategoryAndDepartment maps ML labels to live DB IDs cleanly', () => {
    const roadMatch = resolveDbCategoryAndDepartment(
      'Roads & Infrastructure',
      'Roads & Infrastructure',
      SAMPLE_CATEGORIES,
      SAMPLE_DEPARTMENTS,
    );
    expect(roadMatch.category?.id).toBe('cat-roads');
    expect(roadMatch.departmentId).toBe('dept_roads_infra');

    const healthMatch = resolveDbCategoryAndDepartment(
      'Health & Public Sanitation',
      'Health & Public Sanitation',
      SAMPLE_CATEGORIES,
      SAMPLE_DEPARTMENTS,
    );
    expect(healthMatch.departmentId).toBe('dept_health_sanitation');
  });

  test('mockAiProvider="fallback" returns honest manual triage without fake confidence', async () => {
    const result = await analyzeComplaintIntelligence({
      title: 'Road pothole',
      description: 'Large pothole obstructing busy intersection near hospital',
      mockAiProvider: 'fallback',
      availableCategories: SAMPLE_CATEGORIES,
      availableDepartments: SAMPLE_DEPARTMENTS,
    });

    expect(result.provider).toBe('fallback');
    expect(result.fallbackTriggered).toBe(true);
    expect(result.needsManualTriage).toBe(true);
    expect(result.categoryId).toBeNull();
    expect(result.departmentId).toBeNull();
    expect(result.confidenceScore).toBe(0);
  });

  test('offline fallback handles Romanized Hinglish example accurately with XAI reasons & summary', async () => {
    const prevMlUrl = process.env.ML_SERVICE_URL;
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevGroq = process.env.GROQ_API_KEY;
    process.env.ML_SERVICE_URL = 'disabled';
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;

    try {
      const result = await analyzeComplaintIntelligence({
        title: 'School Road Pothole',
        description:
          'School ke paas road par bahut bada pothole hai aur baarish ke time paani bhar jata hai.',
        availableCategories: SAMPLE_CATEGORIES,
        availableDepartments: SAMPLE_DEPARTMENTS,
      });

      expect(result.provider).toBe('fallback');
      expect(result.language).toBe('hi');
      expect(result.isCodeMixed).toBe(true);
      expect(result.categoryId).toBe('cat-roads');
      expect(result.departmentId).toBe('dept_roads_infra');
      expect(result.priority).toBe('HIGH');
      expect(result.summary.length).toBeGreaterThan(15);
      expect(result.explanation.reasoning.length).toBeGreaterThan(20);
      expect((result.explanation.categoryFactors || []).length).toBeGreaterThan(0);
    } finally {
      if (prevMlUrl === undefined) delete process.env.ML_SERVICE_URL;
      else process.env.ML_SERVICE_URL = prevMlUrl;
      if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
      if (prevGroq !== undefined) process.env.GROQ_API_KEY = prevGroq;
    }
  });

  test('analyzeComplaintIntelligence integrates live Python ML FastAPI JSON schema when ML URL responds', async () => {
    const prevFetch = globalThis.fetch;
    const prevMlUrl = process.env.ML_SERVICE_URL;
    const prevGemini = process.env.GEMINI_API_KEY;
    process.env.ML_SERVICE_URL = 'http://127.0.0.1:8001';
    delete process.env.GEMINI_API_KEY;

    const mockMlPayload = {
      categoryName: 'Roads & Infrastructure',
      departmentName: 'Roads & Infrastructure',
      priority: 'HIGH',
      confidenceScore: 0.78,
      priorityConfidence: 0.82,
      needsManualTriage: false,
      needsDepartmentConfirmation: false,
      detectedLanguage: {
        code: 'hi',
        label: 'Hindi (Hinglish)',
        script: 'Latin (Code-Mixed)',
        isCodeMixed: true,
        confidence: 0.91,
        matchedMarkers: ['ke', 'paas', 'pothole', 'paani', 'baarish'],
      },
      summary: 'Reported pothole/road surface defect & waterlogging (near school).',
      explanation: {
        reasoning: 'Key civic terms influencing Roads & Infrastructure: "pothole" (+0.85), "road" (+0.44).',
        categoryFactors: [
          { token: 'pothole', impact: 0.85, direction: 'supports' as const },
          { token: 'road', impact: 0.44, direction: 'supports' as const },
        ],
        priorityReasons: ['Located near school', 'Waterlogging risk'],
        prioritySignals: [
          {
            code: 'VULNERABLE_PUBLIC_ZONE',
            severity: 'HIGH',
            reason: 'Located near school',
            matchedTerms: ['school'],
          },
        ],
        runnerUp: { category: 'Water Supply & Sanitation', confidence: 0.14 },
      },
      model: {
        name: 'TF-IDF (Word+Char) + LogisticRegression',
        version: 'm1-sklearn-tfidf-v1.0.0',
        provider: 'python-ml',
        inferenceMs: 6,
      },
    };

    expect(mlAnalyzeResponseSchema.safeParse(mockMlPayload).success).toBe(true);

    (globalThis as any).fetch = async (url: string) => {
      if (String(url).includes('/api/v1/triage/analyze')) {
        return new Response(JSON.stringify(mockMlPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    try {
      const result = await analyzeComplaintIntelligence({
        title: 'Road issue',
        description:
          'School ke paas road par bahut bada pothole hai aur baarish ke time paani bhar jata hai.',
        availableCategories: SAMPLE_CATEGORIES,
        availableDepartments: SAMPLE_DEPARTMENTS,
      });

      expect(result.provider).toBe('python-ml');
      expect(result.fallbackTriggered).toBe(false);
      expect(result.modelVersion).toBe('m1-sklearn-tfidf-v1.0.0');
      expect(result.categoryId).toBe('cat-roads');
      expect(result.recommendedDepartmentId).toBe('dept_roads_infra');
      expect(result.priority).toBe('HIGH');
      expect(result.confidenceScore).toBe(0.78);
      expect(result.language).toBe('hi');
      expect(result.explanation.categoryFactors?.length).toBe(2);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevMlUrl === undefined) delete process.env.ML_SERVICE_URL;
      else process.env.ML_SERVICE_URL = prevMlUrl;
      if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    }
  });
});

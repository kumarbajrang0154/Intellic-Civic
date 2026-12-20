import { test, expect } from '@playwright/test';
import {
  authorizeStaffInvestigationAccess,
  detectInvestigationPlaybookTs,
  generateInvestigationSchema,
  reviewInvestigationSchema,
  runTsInvestigationFallback,
  type InvestigationCandidateInput,
  type InvestigationQueryInput,
} from '@/services/investigation-service';

const SAMPLE_CANDIDATES: InvestigationCandidateInput[] = [
  {
    id: 'c-hist-1',
    ticketId: 'INC-HIST-1001',
    title: 'Stormwater drain choked with plastic near bus stand',
    description: 'Heavy waterlogging on road after rain due to blocked storm drain grate.',
    status: 'RESOLVED',
    priority: 'HIGH',
    categoryName: 'Water Supply & Sanitation',
    departmentName: 'Stormwater & Drainage',
    ward: 'Ward 12',
    latitude: 28.644,
    longitude: 77.2115,
    resolutionNotes: 'Removed 140kg plastic and silt from catch basin and flushed culvert.',
    turnaroundHours: 18,
    feedbackRating: 5,
    reopenCount: 0,
  },
  {
    id: 'c-hist-2',
    ticketId: 'INC-HIST-1003',
    title: 'Stormwater drain flooding gate after monsoon rain',
    description: 'Blocked drain grate traps rainwater near school lane.',
    status: 'RESOLVED',
    priority: 'HIGH',
    categoryName: 'Water Supply & Sanitation',
    departmentName: 'Stormwater & Drainage',
    ward: 'Ward 12',
    latitude: 28.6443,
    longitude: 77.2119,
    resolutionNotes: 'Spot-cleared grate only without desilting downstream pipe; reopened once.',
    turnaroundHours: 36,
    feedbackRating: 2,
    reopenCount: 1,
  },
  {
    id: 'c-near-active',
    ticketId: 'INC-ACT-901',
    title: 'Drainage water overflowing on adjacent lane',
    description: 'Standing rainwater outside shops.',
    status: 'IN_PROGRESS',
    priority: 'MEDIUM',
    categoryName: 'Water Supply & Sanitation',
    departmentName: 'Stormwater & Drainage',
    ward: 'Ward 12',
    latitude: 28.6444,
    longitude: 77.2121,
    resolutionNotes: null,
    reopenCount: 0,
  },
];

const SAMPLE_QUERY: InvestigationQueryInput = {
  id: 'c-target-1',
  ticketId: 'INC-Q-100',
  title: 'Naala block hone se sadak par paani bhar gaya hai',
  description: 'Baarish ke baad drain grate kachre se band hai aur waterlogging ho rahi hai.',
  categoryName: 'Water Supply & Sanitation',
  departmentName: 'Stormwater & Drainage',
  ward: 'Ward 12',
  priority: 'HIGH',
  latitude: 28.6442,
  longitude: 77.2118,
  visionClasses: ['pothole'],
  visionBlurry: true,
  visionPoorLighting: false,
  isInHotspot: true,
  hotspotLabel: 'HS-01 · Ward 12 Drainage',
};

test.describe('Module 5 — AI Investigation & Decision Support Assistant', () => {
  test('request schemas enforce strict bounds on generation and officer review payloads', () => {
    const gen = generateInvestigationSchema.parse({});
    expect(gen.maxCases).toBe(6);
    expect(gen.nearbyRadiusMeters).toBe(1500);
    expect(() => generateInvestigationSchema.parse({ maxCases: 50 })).toThrow();
    expect(() => generateInvestigationSchema.parse({ maxCases: 0 })).toThrow();
    expect(() => generateInvestigationSchema.parse({ nearbyRadiusMeters: 50 })).toThrow();
    expect(() => generateInvestigationSchema.parse({ nearbyRadiusMeters: 20000 })).toThrow();

    const rev = reviewInvestigationSchema.parse({
      reviewStatus: 'ACCEPTED',
      helpfulnessRating: 5,
      checkedItemIds: ['drn-1', 'ctx-hotspot'],
      confirmedRootCause: 'Silt blockage inside catch basin grate.',
    });
    expect(rev.helpfulnessRating).toBe(5);
    expect(() => reviewInvestigationSchema.parse({ helpfulnessRating: 6 })).toThrow();
    expect(() => reviewInvestigationSchema.parse({ helpfulnessRating: 0 })).toThrow();
    expect(() => reviewInvestigationSchema.parse({ reviewStatus: 'AUTO_APPROVED' })).toThrow();
  });

  test('detectInvestigationPlaybookTs routes Hinglish text and CV class hints accurately', () => {
    expect(detectInvestigationPlaybookTs('Naala band hai paani bhar raha hai', 'Water Supply')).toBe(
      'drainage_flooding',
    );
    expect(detectInvestigationPlaybookTs('Road par bada gaddha hai', 'Roads')).toBe('road_pothole');
    expect(detectInvestigationPlaybookTs('Kachra dher footpath par', 'Sanitation')).toBe(
      'garbage_sanitation',
    );
    expect(detectInvestigationPlaybookTs('Bijli ka khula taar spark kar raha', 'Electricity')).toBe(
      'streetlight_electrical',
    );
    expect(detectInvestigationPlaybookTs('Hazard reported on lane', '', ['pothole'])).toBe(
      'road_pothole',
    );
    expect(detectInvestigationPlaybookTs('Debris near park', '', ['garbage_accumulation'])).toBe(
      'garbage_sanitation',
    );
    expect(
      detectInvestigationPlaybookTs('Cracked wall beside lane', '', ['infrastructure_damage']),
    ).toBe('encroachment_structural');
  });

  test('runTsInvestigationFallback retrieves grounded cases, keeps root causes unconfirmed, and enriches checklist', () => {
    const out = runTsInvestigationFallback(SAMPLE_QUERY, SAMPLE_CANDIDATES, {
      maxCases: 6,
      nearbyRadiusMeters: 1500,
    });

    expect(out.ok).toBe(true);
    expect(out.retrievalBackend).toBe('ts-rag-fallback');
    expect(out.playbookKey).toBe('drainage_flooding');
    expect(out.similarCaseCount).toBeGreaterThanOrEqual(2);
    expect(out.resolvedCaseCount).toBe(2);
    expect(out.nearbyCount).toBe(3);
    expect(out.groundingCheck.allCitedTicketsValid).toBe(true);
    expect(out.groundingCheck.zeroHistoricalCases).toBe(false);

    // Every suggested root cause must explicitly stay unconfirmed
    for (const cause of out.possibleRootCauses) {
      expect(cause.confirmed).toBe(false);
      expect(cause.statusLabel).toContain('UNCONFIRMED');
    }

    // Dynamic context-enriched checklist entries
    const checklistIds = new Set(out.investigationChecklist.map((i) => i.id));
    expect(checklistIds.has('ctx-hotspot')).toBe(true);
    expect(checklistIds.has('ctx-cv-quality')).toBe(true);
    expect(checklistIds.has('ctx-cv-verify')).toBe(true);
    expect(checklistIds.has('ctx-nearby')).toBe(true);
    expect(checklistIds.has('ctx-reopen')).toBe(true);

    // Historical citations only reference real candidate ticket IDs
    const validTickets = new Set(SAMPLE_CANDIDATES.map((c) => c.ticketId));
    for (const rec of out.resolutionRecommendations) {
      if (rec.source === 'HISTORICAL_CASE') {
        expect(validTickets.has(rec.citedTicketId || '')).toBe(true);
      } else {
        expect(rec.citedTicketId).toBeNull();
      }
    }
  });

  test('runTsInvestigationFallback never fabricates citations when historical corpus is empty', () => {
    const out = runTsInvestigationFallback(
      { ...SAMPLE_QUERY, isInHotspot: false, visionBlurry: false, visionClasses: [] },
      [],
    );

    expect(out.ok).toBe(true);
    expect(out.similarCaseCount).toBe(0);
    expect(out.resolvedCaseCount).toBe(0);
    expect(out.nearbyCount).toBe(0);
    expect(out.groundingCheck.zeroHistoricalCases).toBe(true);
    expect(out.groundingCheck.allCitedTicketsValid).toBe(true);
    expect(out.resolutionRecommendations.every((r) => r.source === 'STANDARD_SOP' && r.citedTicketId === null)).toBe(
      true,
    );
  });

  test('authorizeStaffInvestigationAccess enforces strict role, municipality, and department scoping', () => {
    const complaint = {
      departmentId: 'dept-drain',
      municipalityId: 'mun-1',
      assignment: { departmentOfficerId: 'off-1' },
    };

    expect(
      authorizeStaffInvestigationAccess(complaint, {
        id: 'cit-1',
        name: 'Citizen',
        role: 'CITIZEN',
      }).allowed,
    ).toBe(false);

    expect(
      authorizeStaffInvestigationAccess(complaint, {
        id: 'fw-1',
        name: 'Worker',
        role: 'FIELD_WORKER',
        departmentId: 'dept-drain',
      }).allowed,
    ).toBe(false);

    expect(
      authorizeStaffInvestigationAccess(complaint, {
        id: 'adm-cross',
        name: 'Other Admin',
        role: 'ADMIN',
        municipalityId: 'mun-2',
      }).allowed,
    ).toBe(false);

    expect(
      authorizeStaffInvestigationAccess(complaint, {
        id: 'dh-other',
        name: 'Other Head',
        role: 'DEPARTMENT_HEAD',
        departmentId: 'dept-roads',
        municipalityId: 'mun-1',
      }).allowed,
    ).toBe(false);

    expect(
      authorizeStaffInvestigationAccess(complaint, {
        id: 'off-other',
        name: 'Other Officer',
        role: 'DEPARTMENT_OFFICER',
        departmentId: 'dept-roads',
        municipalityId: 'mun-1',
      }).allowed,
    ).toBe(false);

    expect(
      authorizeStaffInvestigationAccess(complaint, {
        id: 'off-1',
        name: 'Assigned Officer',
        role: 'DEPARTMENT_OFFICER',
        departmentId: 'dept-roads',
        municipalityId: 'mun-1',
      }).allowed,
    ).toBe(true);

    expect(
      authorizeStaffInvestigationAccess(complaint, {
        id: 'dh-same',
        name: 'Drainage Head',
        role: 'DEPARTMENT_HEAD',
        departmentId: 'dept-drain',
        municipalityId: 'mun-1',
      }).allowed,
    ).toBe(true);

    expect(
      authorizeStaffInvestigationAccess(complaint, {
        id: 'sa-1',
        name: 'Super Admin',
        role: 'SUPER_ADMIN',
        municipalityId: 'mun-2',
      }).allowed,
    ).toBe(true);
  });
});

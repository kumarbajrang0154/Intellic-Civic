import fs from 'fs';
import path from 'path';
import { GoogleGenerativeAI, SchemaType } from '@google/generative-ai';
import { reportGeminiFallback } from '@/lib/error-monitoring';

export interface PhotoVerificationResult {
  verified: boolean;
  confidence: number;
  reasoning: string;
}

export interface ComplaintRoutingResult {
  category: string | null;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | null;
  reasoning: string;
  confidence?: number;
  needsManualTriage?: boolean;
  language?: string | null;
  titleEn?: string | null;
  descriptionEn?: string | null;
  fallbackTriggered?: boolean;
  provider?: 'gemini' | 'groq' | 'fallback';
}

export interface CategoryInfo {
  id: string;
  name: string;
  description?: string;
  department?: string;
  departmentId?: string;
}

export interface VoiceParseResult {
  title: string;
  description: string;
  category?: string;
}

export interface AiHealthResult {
  ok: boolean;
  provider: 'gemini' | 'groq';
  model: string;
  status: number;
  latencyMs: number;
  error?: string;
  failoverActive?: boolean;
  failoverReason?: string;
}

export const DEFAULT_CATEGORIES: CategoryInfo[] = [
  { id: 'cat-sanitation', name: 'Sanitation & Solid Waste', description: 'Garbage collection, street cleaning, dumpsters, waste disposal' },
  { id: 'cat-roads', name: 'Roads & Infrastructure', description: 'Potholes, broken footpaths, damaged bridges, manhole covers' },
  { id: 'cat-water', name: 'Water Supply & Sanitation', description: 'Pipeline leaks, contaminated water supply, low pressure, drainage blockage' },
  { id: 'cat-electricity', name: 'Electricity & Streetlights', description: 'Non-functional streetlights, dangerous loose wiring, transformer spark' },
];

export const DEFAULT_GEMINI_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_GROQ_MODEL = 'qwen/qwen3.8-27b';

export function getGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

export function getGroqModel(): string {
  return process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;
}

export function getActiveAiProvider(): 'gemini' | 'groq' {
  const provider = (process.env.AI_PROVIDER || 'gemini').trim().toLowerCase();
  return provider === 'groq' ? 'groq' : 'gemini';
}

/**
 * Heuristic script/language detector for complaints.
 */
export function detectTextLanguage(text: string, defaultLang?: string): string {
  if (defaultLang && defaultLang.toLowerCase().trim() && defaultLang.toLowerCase().trim() !== 'en') {
    return defaultLang.toLowerCase().trim().slice(0, 2);
  }
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta'; // Tamil
  if (/[\u0900-\u097F]/.test(text)) return 'hi'; // Hindi
  if (/[\u0C00-\u0C7F]/.test(text)) return 'te'; // Telugu
  if (/[\u0C80-\u0CFF]/.test(text)) return 'kn'; // Kannada
  if (/[\u0D00-\u0D7F]/.test(text)) return 'ml'; // Malayalam
  if (/[\u0980-\u09FF]/.test(text)) return 'bn'; // Bengali
  if (/[\u0A80-\u0AFF]/.test(text)) return 'gu'; // Gujarati
  if (/[\u0A00-\u0A7F]/.test(text)) return 'pa'; // Punjabi
  if (/[\u0B00-\u0B7F]/.test(text)) return 'or'; // Odia
  return 'en';
}

/**
 * Heuristic keyword-based fallback function for complaint routing.
 */
export function fallbackKeywordRouting(
  title: string,
  description: string,
  hintLang?: string,
): ComplaintRoutingResult {
  const text = (title + ' ' + description).toLowerCase();

  let category: string | null = null;
  if (text.includes('garbage') || text.includes('waste') || text.includes('clean') || text.includes('trash')) {
    category = 'cat-sanitation';
  } else if (text.includes('road') || text.includes('pothole') || text.includes('path') || text.includes('bridge')) {
    category = 'cat-roads';
  } else if (text.includes('water') || text.includes('leak') || text.includes('sewer') || text.includes('drain')) {
    category = 'cat-water';
  } else if (text.includes('light') || text.includes('wire') || text.includes('electric') || text.includes('power')) {
    category = 'cat-electricity';
  }

  const descLower = description.toLowerCase();
  let priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | null = null;
  if (descLower.includes('danger') || descLower.includes('hazard') || descLower.includes('emergency') || descLower.includes('fire')) {
    priority = 'CRITICAL';
  } else if (descLower.includes('severe') || descLower.includes('urgent') || descLower.includes('block')) {
    priority = 'HIGH';
  } else if (category) {
    priority = 'MEDIUM';
  }

  const detected = detectTextLanguage(title + ' ' + description, hintLang);

  return {
    category,
    priority,
    confidence: category ? 0.35 : 0.0,
    needsManualTriage: true,
    reasoning: 'AI unavailable — fallback used (AI service unavailable or unconfigured). Will be reviewed by staff.',
    language: detected !== 'en' ? detected : (hintLang && hintLang !== 'en' ? hintLang : 'en'),
    titleEn: null,
    descriptionEn: null,
    fallbackTriggered: true,
    provider: 'fallback',
  };
}

/**
 * Sanitizes error messages by scrubbing any potential API keys and extracts HTTP status.
 */
export function sanitizeAiErrorMessage(error: any): { status: number; message: string } {
  let status = error?.status || error?.statusCode;
  let message = error?.message || String(error || 'Unknown AI error');

  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey && geminiKey.length > 5) {
    message = message.split(geminiKey).join('[REDACTED_API_KEY]');
  }
  const groqKey = process.env.GROQ_API_KEY;
  if (groqKey && groqKey.length > 5) {
    message = message.split(groqKey).join('[REDACTED_API_KEY]');
  }

  message = message.replace(/https?:\/\/[^\s"'<>]*(?:key=[a-zA-Z0-9_\-]+)[^\s"'<>]*/g, (url: string) => {
    return url.replace(/key=[a-zA-Z0-9_\-]+/g, 'key=[REDACTED_API_KEY]');
  });
  message = message.replace(/key=[a-zA-Z0-9_\-]+/g, 'key=[REDACTED_API_KEY]');
  message = message.replace(/Bearer\s+[a-zA-Z0-9_\-]+/gi, 'Bearer [REDACTED_API_KEY]');

  if (typeof status !== 'number') {
    if (message.includes('403') || message.includes('Forbidden')) status = 403;
    else if (message.includes('404') || message.includes('not found')) status = 404;
    else if (message.includes('429') || message.includes('quota') || message.includes('RESOURCE_EXHAUSTED')) status = 429;
    else if (message.includes('400') || message.includes('Bad Request')) status = 400;
    else if (message.includes('timed out') || message.includes('timeout')) status = 408;
    else status = 500;
  }

  return { status, message };
}

/**
 * Retries an async AI operation on HTTP 429 (rate limit) or 503 (service unavailable)
 * with exponential backoff (e.g. 1s then 2s) before falling back.
 */
export async function callWithRetry<T>(
  fn: () => Promise<T>,
  retries = 2,
  backoffMs = [1000, 2000],
  context = 'AI API',
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err: any) {
      const status = err?.status || err?.statusCode || 0;
      const msg = String(err?.message || '');
      const isRetryable =
        status === 429 ||
        status === 503 ||
        status === 408 ||
        msg.includes('429') ||
        msg.includes('503') ||
        msg.includes('408') ||
        msg.includes('timed out') ||
        msg.includes('timeout') ||
        msg.includes('ETIMEDOUT') ||
        msg.includes('ECONNRESET') ||
        msg.includes('Resource has been exhausted') ||
        msg.includes('Service Unavailable') ||
        msg.includes('overloaded');

      if (isRetryable && attempt < retries) {
        const delay = backoffMs[attempt] || 2000;
        console.warn(
          `[${context}] Retryable error (HTTP ${status || '429/503/timeout'}). Retrying attempt ${attempt + 1}/${retries} in ${delay}ms...`,
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
        attempt++;
      } else {
        throw err;
      }
    }
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs = 10000, errorMessage = 'AI API call timed out'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(errorMessage));
    }, timeoutMs);

    promise
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

// ---------------------------------------------------------------------------
// 1. GEMINI PROVIDER IMPLEMENTATION
// ---------------------------------------------------------------------------

function getGeminiClient(): GoogleGenerativeAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'your_gemini_api_key_here' || apiKey.trim() === '') {
    return null;
  }
  return new GoogleGenerativeAI(apiKey);
}

async function prepareGeminiImagePart(imageUrlOrBase64: string): Promise<{ inlineData: { data: string; mimeType: string } }> {
  if (imageUrlOrBase64.startsWith('data:')) {
    const matches = imageUrlOrBase64.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
    if (matches) {
      return {
        inlineData: {
          mimeType: matches[1],
          data: matches[2],
        },
      };
    }
  }

  if (imageUrlOrBase64.startsWith('http://') || imageUrlOrBase64.startsWith('https://')) {
    const res = await fetch(imageUrlOrBase64, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)',
        'Accept': 'image/*, */*',
      },
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch image from URL (${res.status} ${res.statusText})`);
    }
    const arrayBuffer = await res.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const contentType = res.headers.get('content-type') || 'image/jpeg';
    const mimeType = contentType.split(';')[0];
    return {
      inlineData: {
        mimeType: mimeType.startsWith('image/') ? mimeType : 'image/jpeg',
        data: buffer.toString('base64'),
      },
    };
  }

  // Check if it's a local file path
  if (typeof window === 'undefined' && typeof imageUrlOrBase64 === 'string') {
    try {
      const fs = require('fs');
      if (fs.existsSync(imageUrlOrBase64)) {
        const buffer = fs.readFileSync(imageUrlOrBase64);
        const lower = imageUrlOrBase64.toLowerCase();
        const mimeType = lower.endsWith('.png') ? 'image/png' : lower.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
        return {
          inlineData: {
            mimeType,
            data: buffer.toString('base64'),
          },
        };
      }
    } catch (e) {}
  }

  return {
    inlineData: {
      mimeType: 'image/jpeg',
      data: imageUrlOrBase64,
    },
  };
}

async function verifyComplaintPhotoGemini(
  imageUrlOrBase64: string,
  complaintDescription: string,
  category: string,
): Promise<PhotoVerificationResult> {
  const genAI = getGeminiClient();
  if (!genAI) {
    throw new Error('GEMINI_API_KEY is missing or unconfigured (Status 400).');
  }

  const imagePart = await prepareGeminiImagePart(imageUrlOrBase64);
  const currentModel = getGeminiModel();

  const model = genAI.getGenerativeModel({
    model: currentModel,
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: SchemaType.OBJECT,
        properties: {
          verified: { type: SchemaType.BOOLEAN },
          confidence: { type: SchemaType.NUMBER },
          reasoning: { type: SchemaType.STRING },
        },
        required: ['verified', 'confidence', 'reasoning'],
      },
    },
  });

  const prompt = `You are an expert AI urban infrastructure inspector for a Smart City Platform.
Analyze the provided evidence photo submitted for a civic complaint.
Category: ${category}
Description: ${complaintDescription}
Evaluate whether the photo plausibly shows the described civic issue or matches the category. Return JSON with verified (bool), confidence (0-1), reasoning (str).`;

  const response = await callWithRetry(
    () => withTimeout(model.generateContent([prompt, imagePart]), 8000, 'Gemini photo verification timed out after 8s'),
    1,
    [500],
    'Gemini Photo Verification',
  );
  const parsed = JSON.parse(response.response.text());

  return {
    verified: Boolean(parsed.verified),
    confidence: typeof parsed.confidence === 'number' ? Math.min(Math.max(parsed.confidence, 0), 1) : 0.5,
    reasoning: parsed.reasoning || 'Photo verification completed via Gemini.',
  };
}

async function classifyComplaintRoutingGemini(
  complaintDescription: string,
  complaintTitle: string,
  availableCategories: CategoryInfo[],
  hintLang?: string,
  imageUrlOrBase64?: string | null,
): Promise<ComplaintRoutingResult> {
  const genAI = getGeminiClient();
  if (!genAI) {
    throw new Error('GEMINI_API_KEY is missing or unconfigured (Status 400).');
  }

  const categoryOptionsStr = availableCategories
    .map(
      (c) =>
        `- ID: "${c.id}" | Name: "${c.name}" | Department: "${c.department || c.departmentId || 'Unassigned'}" | Description: "${c.description || ''}"`,
    )
    .join('\n');

  const currentModel = getGeminiModel();
  const model = genAI.getGenerativeModel({
    model: currentModel,
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: SchemaType.OBJECT,
        properties: {
          category: { type: SchemaType.STRING },
          confidence: { type: SchemaType.NUMBER },
          priority: { type: SchemaType.STRING },
          reasoning: { type: SchemaType.STRING },
          language: { type: SchemaType.STRING },
          titleEn: { type: SchemaType.STRING },
          descriptionEn: { type: SchemaType.STRING },
        },
        required: ['category', 'confidence', 'priority', 'reasoning', 'language'],
      },
    },
  });

  const prompt = `You are an AI Civic Complaint Triage Engine for a Smart City Platform.
Analyze the complaint information (including the attached image if provided), detect its language, classify category and priority, and assess confidence.

Complaint Title: ${complaintTitle || 'Not provided'}
Complaint Description: ${complaintDescription || 'Not provided'}
${imageUrlOrBase64 ? 'An evidence photograph is attached. Analyze both the photograph and text to identify the civic issue and department.' : 'No photograph attached. Analyze the text description.'}

Available Municipal Categories (You MUST pick one exact category ID from this list):
${categoryOptionsStr}

Allowed Priority Levels: LOW, MEDIUM, HIGH, CRITICAL.

1. "category": Must be strictly one of the Category IDs from the list above. Do NOT invent new IDs. Note: Drainage, storm drains, clogged culverts, sewer grates, and pipeline leaks belong to Water Supply & Sanitation. Potholes, broken tarmac, pavements, and road craters belong to Roads & Infrastructure.
2. "confidence": A number from 0.0 to 1.0 indicating your confidence in the category choice.
3. "priority": One of LOW, MEDIUM, HIGH, CRITICAL.
4. "reasoning": 1-2 sentence explanation connecting the evidence/text to the chosen category.
5. "language": Detect 2-letter ISO code (e.g. "en", "ta", "hi", etc.).
6. "titleEn": If language is NOT "en", accurately translate title to English, else null.
7. "descriptionEn": If language is NOT "en", accurately translate description to English, else null.

Return strictly JSON matching schema.`;

  const contentParts: any[] = [prompt];
  if (imageUrlOrBase64 && imageUrlOrBase64.trim()) {
    try {
      const imagePart = await prepareGeminiImagePart(imageUrlOrBase64.trim());
      contentParts.push(imagePart);
    } catch (imgErr) {
      console.warn('[Gemini AI] Failed to prepare image part for classification, falling back to text-only:', imgErr);
    }
  }

  const response = await callWithRetry(
    () => withTimeout(model.generateContent(contentParts), 8000, 'Gemini complaint routing classification timed out after 8s'),
    2,
    [1000, 2000],
    'Gemini Classification',
  );
  const parsed = JSON.parse(response.response.text());

  const validCategoryIds = new Set(availableCategories.map((c) => c.id));
  const rawCategoryId = String(parsed.category || '').trim();
  let matchedCategoryId: string | null = null;
  if (validCategoryIds.has(rawCategoryId)) {
    matchedCategoryId = rawCategoryId;
  } else {
    const matchedByName = availableCategories.find(
      (c) => c.name.toLowerCase() === rawCategoryId.toLowerCase(),
    );
    if (matchedByName) {
      matchedCategoryId = matchedByName.id;
    }
  }

  const confidenceScore = typeof parsed.confidence === 'number'
    ? Math.min(Math.max(parsed.confidence, 0), 1)
    : 0.5;

  let selectedPriority = String(parsed.priority || '').toUpperCase() as 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  if (!['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(selectedPriority)) {
    selectedPriority = 'MEDIUM';
  }

  let detectedLang = parsed.language ? String(parsed.language).trim().toLowerCase().slice(0, 2) : '';
  if (!detectedLang) {
    detectedLang = detectTextLanguage(complaintTitle + ' ' + complaintDescription, hintLang);
  }

  const cleanTranslation = (val: any): string | null => {
    if (!val) return null;
    const s = String(val).trim();
    if (!s || s.toLowerCase() === 'null' || s.toLowerCase() === 'none' || s.toLowerCase() === 'undefined') return null;
    return s;
  };

  const isNonEnglish = detectedLang !== 'en';
  const titleEn = isNonEnglish ? cleanTranslation(parsed.titleEn) : null;
  const descriptionEn = isNonEnglish ? cleanTranslation(parsed.descriptionEn) : null;

  const needsManualTriage = !matchedCategoryId || confidenceScore < 0.5;

  if (needsManualTriage) {
    return {
      category: null,
      priority: null,
      confidence: confidenceScore,
      needsManualTriage: true,
      reasoning: `Confidence low (${confidenceScore.toFixed(2)}) or unverified category ("${rawCategoryId}"). Flagged for manual triage by staff.`,
      language: detectedLang,
      titleEn,
      descriptionEn,
      fallbackTriggered: false,
      provider: 'gemini',
    };
  }

  return {
    category: matchedCategoryId,
    priority: selectedPriority,
    confidence: confidenceScore,
    needsManualTriage: false,
    reasoning: parsed.reasoning || 'AI triage classification complete via Gemini.',
    language: detectedLang,
    titleEn,
    descriptionEn,
    fallbackTriggered: false,
    provider: 'gemini',
  };
}

async function parseVoiceComplaintGemini(
  transcript: string,
  language = 'en-IN',
): Promise<VoiceParseResult> {
  const genAI = getGeminiClient();
  if (!genAI) {
    throw new Error('Gemini AI is unconfigured or unavailable.');
  }

  const model = genAI.getGenerativeModel({
    model: getGeminiModel(),
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: SchemaType.OBJECT,
        properties: {
          title: { type: SchemaType.STRING },
          description: { type: SchemaType.STRING },
          category: { type: SchemaType.STRING },
        },
        required: ['title', 'description'],
      },
    },
  });

  const prompt = `You are an AI Civic Complaint Voice Parser for a Smart City Platform.
Language: "${language}".
Transcript: "${transcript}".
Extract concise title (max 80 chars) and detailed description in same language. Suggest category if applicable. Return JSON.`;

  const apiCall = model.generateContent(prompt);
  const response = await withTimeout(apiCall, 10000, 'Voice parsing timed out after 10s');
  const parsed = JSON.parse(response.response.text());

  let parsedTitle = String(parsed.title || '').trim();
  if (parsedTitle.length > 80) {
    parsedTitle = parsedTitle.slice(0, 80);
    const lastSpace = parsedTitle.lastIndexOf(' ');
    if (lastSpace > 20) parsedTitle = parsedTitle.slice(0, lastSpace).trim();
  }

  return {
    title: parsedTitle || transcript.slice(0, 80).trim(),
    description: String(parsed.description || transcript).trim(),
    category: parsed.category || undefined,
  };
}

async function checkGeminiHealthDirect(): Promise<AiHealthResult> {
  const model = getGeminiModel();
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey || apiKey === 'your_gemini_api_key_here' || apiKey.trim() === '') {
    return {
      ok: false,
      provider: 'gemini',
      model,
      status: 400,
      latencyMs: 0,
      error: 'GEMINI_API_KEY is not configured or using placeholder value.',
    };
  }

  const start = Date.now();
  try {
    const genAI = getGeminiClient();
    if (!genAI) {
      return {
        ok: false,
        provider: 'gemini',
        model,
        status: 400,
        latencyMs: 0,
        error: 'Failed to initialize Gemini client.',
      };
    }

    const generativeModel = genAI.getGenerativeModel({ model });
    const apiCall = generativeModel.generateContent('ping');
    await withTimeout(apiCall, 15000, 'AI health check timed out after 15s');
    const latencyMs = Date.now() - start;

    return {
      ok: true,
      provider: 'gemini',
      model,
      status: 200,
      latencyMs,
    };
  } catch (err: any) {
    const latencyMs = Date.now() - start;
    const { status, message } = sanitizeAiErrorMessage(err);
    console.error(`[Gemini AI] Health check failed: Status ${status} - ${message}`);

    return {
      ok: false,
      provider: 'gemini',
      model,
      status,
      latencyMs,
      error: message,
    };
  }
}

// ---------------------------------------------------------------------------
// 2. GROQ PROVIDER IMPLEMENTATION (Official OpenAI-Compatible Vision & Chat API)
// ---------------------------------------------------------------------------

function getGroqApiKey(): string | null {
  const key = process.env.GROQ_API_KEY?.trim();
  if (!key || key === 'your_groq_api_key_here' || key === '') {
    return null;
  }
  return key;
}

async function callGroqChatCompletions(payload: any, timeoutMs = 10000): Promise<any> {
  const apiKey = getGroqApiKey();
  if (!apiKey) {
    throw new Error('GROQ_API_KEY is not configured or using placeholder value (Status 400).');
  }

  const res = await withTimeout(
    fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }),
    timeoutMs,
    `Groq API call timed out after ${timeoutMs / 1000}s`,
  );

  if (!res.ok) {
    const errorBody = await res.text().catch(() => '');
    let parsedMsg = `HTTP ${res.status} ${res.statusText}`;
    try {
      const errJson = JSON.parse(errorBody);
      parsedMsg = errJson?.error?.message || parsedMsg;
    } catch {
      if (errorBody) parsedMsg = `${parsedMsg}: ${errorBody.slice(0, 200)}`;
    }
    const err: any = new Error(`Groq API error: ${parsedMsg}`);
    err.status = res.status;
    throw err;
  }

  return res.json();
}

async function verifyComplaintPhotoGroq(
  imageUrlOrBase64: string,
  complaintDescription: string,
  category: string,
): Promise<PhotoVerificationResult> {
  const model = getGroqModel();
  const formattedUrl = imageUrlOrBase64.startsWith('http') || imageUrlOrBase64.startsWith('data:')
    ? imageUrlOrBase64
    : `data:image/jpeg;base64,${imageUrlOrBase64}`;

  const prompt = `You are an expert AI urban infrastructure inspector for a Smart City Platform.
Analyze the provided evidence photo submitted for a civic complaint.
Complaint Category: ${category}
Citizen Description: ${complaintDescription}

Evaluate whether the photo plausibly depicts the described civic issue.
Return strictly a JSON object with:
{
  "verified": true or false,
  "confidence": number between 0.0 and 1.0,
  "reasoning": "1-2 sentence explanation"
}`;

  const payload = {
    model,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: formattedUrl } },
        ],
      },
    ],
    response_format: { type: 'json_object' },
  };

  const json = await callGroqChatCompletions(payload, 10000);
  const content = json?.choices?.[0]?.message?.content || '{}';
  const parsed = JSON.parse(content);

  return {
    verified: Boolean(parsed.verified),
    confidence: typeof parsed.confidence === 'number' ? Math.min(Math.max(parsed.confidence, 0), 1) : 0.5,
    reasoning: parsed.reasoning || 'Photo verification completed via Groq.',
  };
}

async function classifyComplaintRoutingGroq(
  complaintDescription: string,
  complaintTitle: string,
  availableCategories: CategoryInfo[],
  hintLang?: string,
  imageUrlOrBase64?: string | null,
): Promise<ComplaintRoutingResult> {
  const model = getGroqModel();
  const categoryOptionsStr = availableCategories
    .map(
      (c) =>
        `- ID: "${c.id}" | Name: "${c.name}" | Department: "${c.department || c.departmentId || 'Unassigned'}" | Description: "${c.description || ''}"`,
    )
    .join('\n');

  const prompt = `You are an AI Civic Complaint Triage and Translation Engine for a Smart City Platform.
Analyze the complaint information (including the attached image if provided), detect its language, classify category and priority, and assess confidence.

Complaint Title: ${complaintTitle}
Complaint Description: ${complaintDescription}
${imageUrlOrBase64 ? 'An evidence photograph is attached. Analyze both the photograph and text to identify the civic issue and department.' : 'No photograph attached. Analyze the text description.'}

Available Categories:
${categoryOptionsStr}

Allowed Priority Levels: LOW, MEDIUM, HIGH, CRITICAL.

Return strictly a JSON object with:
{
  "category": "<Must be one of the Available Category IDs above>",
  "confidence": <number between 0.0 and 1.0>,
  "priority": "<LOW | MEDIUM | HIGH | CRITICAL>",
  "reasoning": "<1-2 sentence explanation>",
  "language": "<2-letter ISO code e.g. en, ta, hi>",
  "titleEn": "<English title translation if not en, else null>",
  "descriptionEn": "<English description translation if not en, else null>"
}`;

  const userContent: any[] = [{ type: 'text', text: prompt }];
  if (imageUrlOrBase64 && imageUrlOrBase64.trim()) {
    let formattedUrl = imageUrlOrBase64.trim();
    if (!formattedUrl.startsWith('data:') && !formattedUrl.startsWith('http://') && !formattedUrl.startsWith('https://')) {
      formattedUrl = `data:image/jpeg;base64,${formattedUrl}`;
    }
    userContent.push({ type: 'image_url', image_url: { url: formattedUrl } });
  }

  const payload = {
    model,
    messages: [
      {
        role: 'system',
        content: 'You are an AI Civic Complaint Triage Engine. You must return valid JSON only.',
      },
      {
        role: 'user',
        content: userContent.length === 1 ? prompt : userContent,
      },
    ],
    response_format: { type: 'json_object' },
  };

  const json = await callWithRetry(
    () => callGroqChatCompletions(payload, 20000),
    2,
    [1000, 2000],
    'Groq Classification',
  );
  const content = json?.choices?.[0]?.message?.content || '{}';
  const parsed = JSON.parse(content);

  const validCategoryIds = new Set(availableCategories.map((c) => c.id));
  const rawCategoryId = String(parsed.category || '').trim();
  let matchedCategoryId: string | null = null;
  if (validCategoryIds.has(rawCategoryId)) {
    matchedCategoryId = rawCategoryId;
  } else {
    const matchedByName = availableCategories.find(
      (c) => c.name.toLowerCase() === rawCategoryId.toLowerCase(),
    );
    if (matchedByName) {
      matchedCategoryId = matchedByName.id;
    }
  }

  const confidenceScore = typeof parsed.confidence === 'number'
    ? Math.min(Math.max(parsed.confidence, 0), 1)
    : 0.5;

  let selectedPriority = String(parsed.priority || '').toUpperCase() as 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  if (!['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(selectedPriority)) {
    selectedPriority = 'MEDIUM';
  }

  let detectedLang = parsed.language ? String(parsed.language).trim().toLowerCase().slice(0, 2) : '';
  if (!detectedLang) {
    detectedLang = detectTextLanguage(complaintTitle + ' ' + complaintDescription, hintLang);
  }

  const cleanTranslation = (val: any): string | null => {
    if (!val) return null;
    const s = String(val).trim();
    if (!s || s.toLowerCase() === 'null' || s.toLowerCase() === 'none' || s.toLowerCase() === 'undefined') return null;
    return s;
  };

  const isNonEnglish = detectedLang !== 'en';
  const titleEn = isNonEnglish ? cleanTranslation(parsed.titleEn) : null;
  const descriptionEn = isNonEnglish ? cleanTranslation(parsed.descriptionEn) : null;

  const needsManualTriage = !matchedCategoryId || confidenceScore < 0.5;

  if (needsManualTriage) {
    return {
      category: null,
      priority: null,
      confidence: confidenceScore,
      needsManualTriage: true,
      reasoning: `Confidence low (${confidenceScore.toFixed(2)}) or unverified category ("${rawCategoryId}"). Flagged for manual triage by staff.`,
      language: detectedLang,
      titleEn,
      descriptionEn,
      fallbackTriggered: false,
      provider: 'groq',
    };
  }

  return {
    category: matchedCategoryId,
    priority: selectedPriority,
    confidence: confidenceScore,
    needsManualTriage: false,
    reasoning: parsed.reasoning || 'AI triage classification complete via Groq.',
    language: detectedLang,
    titleEn,
    descriptionEn,
    fallbackTriggered: false,
    provider: 'groq',
  };
}

async function parseVoiceComplaintGroq(
  transcript: string,
  language = 'en-IN',
): Promise<VoiceParseResult> {
  const model = getGroqModel();
  const prompt = `You are an AI Civic Complaint Voice Parser for a Smart City Platform.
Language: "${language}".
Transcript: "${transcript}".

Extract concise title (maximum 80 characters in the spoken language) and detailed description in the spoken language.
Return strictly JSON:
{
  "title": "<title in spoken language <= 80 chars>",
  "description": "<detailed description in spoken language>",
  "category": "<optional category id>"
}`;

  const payload = {
    model,
    messages: [
      {
        role: 'system',
        content: 'You are an AI Voice Parser. You must return valid JSON only.',
      },
      {
        role: 'user',
        content: prompt,
      },
    ],
    response_format: { type: 'json_object' },
  };

  const json = await callGroqChatCompletions(payload, 10000);
  const content = json?.choices?.[0]?.message?.content || '{}';
  const parsed = JSON.parse(content);

  let parsedTitle = String(parsed.title || '').trim();
  if (parsedTitle.length > 80) {
    parsedTitle = parsedTitle.slice(0, 80);
    const lastSpace = parsedTitle.lastIndexOf(' ');
    if (lastSpace > 20) parsedTitle = parsedTitle.slice(0, lastSpace).trim();
  }

  return {
    title: parsedTitle || transcript.slice(0, 80).trim(),
    description: String(parsed.description || transcript).trim(),
    category: parsed.category || undefined,
  };
}

async function checkGroqHealthDirect(): Promise<AiHealthResult> {
  const model = getGroqModel();
  const apiKey = getGroqApiKey();

  if (!apiKey) {
    return {
      ok: false,
      provider: 'groq',
      model,
      status: 400,
      latencyMs: 0,
      error: 'GROQ_API_KEY is not configured or using placeholder value.',
    };
  }

  const start = Date.now();
  try {
    const payload = {
      model,
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 5,
    };
    await callGroqChatCompletions(payload, 15000);
    const latencyMs = Date.now() - start;

    return {
      ok: true,
      provider: 'groq',
      model,
      status: 200,
      latencyMs,
    };
  } catch (err: any) {
    const latencyMs = Date.now() - start;
    const { status, message } = sanitizeAiErrorMessage(err);
    console.error(`[Groq AI] Health check failed: Status ${status} - ${message}`);

    return {
      ok: false,
      provider: 'groq',
      model,
      status,
      latencyMs,
      error: message,
    };
  }
}

// ---------------------------------------------------------------------------
// 3. AUTO-FAILOVER & UNIFIED PUBLIC API
// ---------------------------------------------------------------------------

function shouldFailover(status: number): boolean {
  return [400, 403, 404, 429].includes(status);
}

/**
 * Verifies if an uploaded photo plausibly matches the described civic complaint.
 * Auto-failover: Gemini -> Groq -> Heuristic unverified fallback.
 */
export async function verifyComplaintPhoto(
  imageUrlOrBase64: string,
  complaintDescription: string,
  category: string,
): Promise<PhotoVerificationResult> {
  const mockFile = path.join(process.cwd(), '.gemini-mock.json');
  if (process.env.NODE_ENV !== 'production' && fs.existsSync(mockFile)) {
    try {
      const mockRaw = fs.readFileSync(mockFile, 'utf8');
      const mock = JSON.parse(mockRaw);
      if (mock.mode === 'fail') {
        return {
          verified: false,
          confidence: 0.0,
          reasoning: 'unverified — AI unavailable — fallback used',
        };
      }
      if (mock.mode === 'success') {
        return {
          verified: true,
          confidence: 0.95,
          reasoning: 'Photo verified successfully against complaint description (mocked)',
        };
      }
    } catch {}
  }

  const primaryProvider = getActiveAiProvider();

  if (primaryProvider === 'groq') {
    try {
      return await verifyComplaintPhotoGroq(imageUrlOrBase64, complaintDescription, category);
    } catch (err: any) {
      const { status, message } = sanitizeAiErrorMessage(err);
      console.error(`[AI Provider: Groq] Photo verification failed: Status ${status} - ${message}`);
      return {
        verified: false,
        confidence: 0.0,
        reasoning: 'unverified — AI unavailable — fallback used',
      };
    }
  }

  // Primary: Gemini
  try {
    return await verifyComplaintPhotoGemini(imageUrlOrBase64, complaintDescription, category);
  } catch (errGemini: any) {
    const { status: geminiStatus, message: geminiMsg } = sanitizeAiErrorMessage(errGemini);
    console.warn(`[Gemini AI] Photo verification failed (HTTP ${geminiStatus}): ${geminiMsg}. Attempting failover to Groq...`);
    reportGeminiFallback({
      status: geminiStatus,
      reason: geminiMsg,
      failoverTarget: shouldFailover(geminiStatus) && getGroqApiKey() ? 'groq' : 'heuristic',
    });

    if (shouldFailover(geminiStatus) && getGroqApiKey()) {
      try {
        return await verifyComplaintPhotoGroq(imageUrlOrBase64, complaintDescription, category);
      } catch (errGroq: any) {
        const { status: groqStatus, message: groqMsg } = sanitizeAiErrorMessage(errGroq);
        console.error(`[Groq AI Failover] Photo verification also failed: Status ${groqStatus} - ${groqMsg}`);
      }
    }

    return {
      verified: false,
      confidence: 0.0,
      reasoning: 'unverified — AI unavailable — fallback used',
    };
  }
}

/**
 * Classifies complaint category and priority, with language detection and translation.
 * Auto-failover: Gemini -> Groq -> Heuristic keyword fallback ("AI unavailable — fallback used").
 */
export async function classifyComplaintRouting(
  complaintDescription: string,
  complaintTitle = '',
  availableCategories: CategoryInfo[] = DEFAULT_CATEGORIES,
  hintLang?: string,
  imageUrlOrBase64?: string | null,
): Promise<ComplaintRoutingResult> {
  const fallback = fallbackKeywordRouting(complaintTitle, complaintDescription, hintLang);

  // Check for test mock config (.gemini-mock.json) in non-production only
  const mockFile = path.join(process.cwd(), '.gemini-mock.json');
  if (process.env.NODE_ENV !== 'production' && fs.existsSync(mockFile)) {
    try {
      const mockRaw = fs.readFileSync(mockFile, 'utf8');
      const mock = JSON.parse(mockRaw);
      if (mock.mode === 'fail') {
        return {
          ...fallback,
          reasoning: 'AI unavailable — fallback used (mocked Gemini failure)',
          fallbackTriggered: true,
          provider: 'fallback',
        };
      }
      if (mock.mode === 'success') {
        return {
          category: mock.category || 'cat-roads',
          priority: (mock.priority || 'MEDIUM') as any,
          confidence: 0.95,
          reasoning: 'Classified via mock for test suite',
          language: mock.language || 'en',
          titleEn: mock.titleEn !== undefined ? mock.titleEn : null,
          descriptionEn: mock.descriptionEn !== undefined ? mock.descriptionEn : null,
          fallbackTriggered: false,
          provider: 'gemini',
        };
      }
    } catch {
      // Ignore mock read error and continue to real AI
    }
  }

  const primaryProvider = getActiveAiProvider();

  if (primaryProvider === 'groq') {
    try {
      return await classifyComplaintRoutingGroq(complaintDescription, complaintTitle, availableCategories, hintLang, imageUrlOrBase64);
    } catch (err: any) {
      const { status, message } = sanitizeAiErrorMessage(err);
      console.error(`[AI Provider: Groq] Classification failed: Status ${status} - ${message}`);
      return {
        ...fallback,
        reasoning: `AI unavailable — fallback used (Groq error: ${message})`,
        fallbackTriggered: true,
      };
    }
  }

  // Primary: Gemini
  try {
    return await classifyComplaintRoutingGemini(complaintDescription, complaintTitle, availableCategories, hintLang, imageUrlOrBase64);
  } catch (errGemini: any) {
    const { status: geminiStatus, message: geminiMsg } = sanitizeAiErrorMessage(errGemini);
    console.warn(`[Gemini AI] Classification failed (HTTP ${geminiStatus}): ${geminiMsg}. Attempting failover to Groq...`);
    reportGeminiFallback({
      status: geminiStatus,
      reason: geminiMsg,
      failoverTarget: shouldFailover(geminiStatus) && getGroqApiKey() ? 'groq' : 'heuristic',
    });

    if (shouldFailover(geminiStatus) && getGroqApiKey()) {
      try {
        return await classifyComplaintRoutingGroq(complaintDescription, complaintTitle, availableCategories, hintLang, imageUrlOrBase64);
      } catch (errGroq: any) {
        const { status: groqStatus, message: groqMsg } = sanitizeAiErrorMessage(errGroq);
        console.error(`[Groq AI Failover] Classification also failed: Status ${groqStatus} - ${groqMsg}`);
        return {
          ...fallback,
          reasoning: `AI unavailable — fallback used (Gemini HTTP ${geminiStatus}, Groq HTTP ${groqStatus})`,
          fallbackTriggered: true,
        };
      }
    }

    return {
      ...fallback,
      reasoning: `AI unavailable — fallback used (Gemini error: ${geminiMsg})`,
      fallbackTriggered: true,
    };
  }
}

/**
 * Parses raw voice transcript into structured title and description in the spoken language.
 * Auto-failover: Gemini -> Groq -> fallback title/desc.
 */
export async function parseVoiceComplaint(
  transcript: string,
  language = 'en-IN',
): Promise<VoiceParseResult> {
  const primaryProvider = getActiveAiProvider();

  if (primaryProvider === 'groq') {
    return await parseVoiceComplaintGroq(transcript, language);
  }

  try {
    return await parseVoiceComplaintGemini(transcript, language);
  } catch (errGemini: any) {
    const { status: geminiStatus, message: geminiMsg } = sanitizeAiErrorMessage(errGemini);
    console.warn(`[Gemini AI] Voice parsing failed (HTTP ${geminiStatus}): ${geminiMsg}. Attempting failover to Groq...`);
    reportGeminiFallback({
      status: geminiStatus,
      reason: geminiMsg,
      failoverTarget: shouldFailover(geminiStatus) && getGroqApiKey() ? 'groq' : 'fallback',
    });

    if (shouldFailover(geminiStatus) && getGroqApiKey()) {
      try {
        return await parseVoiceComplaintGroq(transcript, language);
      } catch (errGroq: any) {
        const { status: groqStatus, message: groqMsg } = sanitizeAiErrorMessage(errGroq);
        console.error(`[Groq AI Failover] Voice parsing also failed: Status ${groqStatus} - ${groqMsg}`);
      }
    }

    throw errGemini;
  }
}

/**
 * Diagnostic health check across primary and failover providers.
 * Shows which provider is active, model name, and failure reason if any.
 */
export async function checkAiHealth(): Promise<AiHealthResult> {
  const primary = getActiveAiProvider();

  if (primary === 'groq') {
    return await checkGroqHealthDirect();
  }

  // Primary: Gemini
  const geminiHealth = await checkGeminiHealthDirect();
  if (geminiHealth.ok) {
    return geminiHealth;
  }

  // Gemini failed (e.g. 403, 404, 429, 400). Check if Groq can take over.
  if (shouldFailover(geminiHealth.status) && getGroqApiKey()) {
    reportGeminiFallback({
      status: geminiHealth.status,
      reason: geminiHealth.error || 'Gemini health check probe failed',
      failoverTarget: 'groq',
    });
    const groqHealth = await checkGroqHealthDirect();
    if (groqHealth.ok) {
      return {
        ...groqHealth,
        failoverActive: true,
        failoverReason: `Gemini failed (HTTP ${geminiHealth.status}): ${geminiHealth.error || 'Access denied'}`,
      };
    }

    // Both failed
    return {
      ok: false,
      provider: 'gemini',
      model: `${getGeminiModel()} / ${getGroqModel()}`,
      status: geminiHealth.status,
      latencyMs: geminiHealth.latencyMs + groqHealth.latencyMs,
      error: `AI unavailable — fallback used (Gemini HTTP ${geminiHealth.status}, Groq HTTP ${groqHealth.status})`,
      failoverActive: true,
      failoverReason: `Both Gemini (${geminiHealth.status}) and Groq (${groqHealth.status}) failed.`,
    };
  }

  return geminiHealth;
}

/**
 * Generates a plain-text reply for the citizen assistant using the configured Gemini model
 * with a separate system instruction and timeout guard.
 */
export async function generateCitizenChatReply(params: {
  systemInstruction: string;
  userPrompt: string;
  timeoutMs?: number;
  maxOutputTokens?: number;
}): Promise<string | null> {
  const genAI = getGeminiClient();
  if (!genAI) {
    return null;
  }

  const timeoutMs = params.timeoutMs ?? 8000;
  const model = genAI.getGenerativeModel({
    model: getGeminiModel(),
    systemInstruction: params.systemInstruction,
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: params.maxOutputTokens ?? 320,
    },
  });

  const result = await withTimeout(
    model.generateContent(params.userPrompt),
    timeoutMs,
    'Citizen chatbot Gemini request timed out after 8s',
  );

  const text = result?.response?.text?.();
  return typeof text === 'string' && text.trim().length > 0 ? text.trim() : null;
}

export interface BeforeAfterVerificationResult {
  workVerified: boolean;
  issueResolved: boolean;
  sameLocationLikelihood: number;
  confidence: number;
  summary: string;
  provider: 'gemini' | 'heuristic';
  fallbackTriggered?: boolean;
}

/**
 * Compares a BEFORE photo and an AFTER photo against the complaint details using Gemini multimodal vision,
 * falling back deterministically when AI keys are absent or external calls fail/time out.
 */
export async function verifyBeforeAfterPhotosWithAi(params: {
  beforeImageUrl: string;
  afterImageUrl: string;
  complaintTitle: string;
  complaintDescription: string;
  categoryName: string;
}): Promise<BeforeAfterVerificationResult> {
  const sameUrl = params.beforeImageUrl.trim() === params.afterImageUrl.trim();
  if (sameUrl) {
    return {
      workVerified: false,
      issueResolved: false,
      sameLocationLikelihood: 1,
      confidence: 0.95,
      summary: 'Before and After images are identical; distinct post-repair photo evidence is required.',
      provider: 'heuristic',
      fallbackTriggered: false,
    };
  }

  const genAI = getGeminiClient();
  if (!genAI) {
    return {
      workVerified: true,
      issueResolved: true,
      sameLocationLikelihood: 0.75,
      confidence: 0.6,
      summary:
        'Distinct BEFORE and AFTER evidence photos recorded for manual officer inspection (AI key unconfigured; heuristic check passed).',
      provider: 'heuristic',
      fallbackTriggered: true,
    };
  }

  try {
    const [beforePart, afterPart] = await Promise.all([
      prepareGeminiImagePart(params.beforeImageUrl),
      prepareGeminiImagePart(params.afterImageUrl),
    ]);

    const model = genAI.getGenerativeModel({
      model: getGeminiModel(),
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: SchemaType.OBJECT,
          properties: {
            workVerified: { type: SchemaType.BOOLEAN },
            issueResolved: { type: SchemaType.BOOLEAN },
            sameLocationLikelihood: { type: SchemaType.NUMBER },
            confidence: { type: SchemaType.NUMBER },
            summary: { type: SchemaType.STRING },
          },
          required: ['workVerified', 'issueResolved', 'sameLocationLikelihood', 'confidence', 'summary'],
        },
      },
    });

    const prompt = [
      'You are inspecting two municipal civic repair photos: first is BEFORE, second is AFTER.',
      `Category: ${params.categoryName}`,
      `Title: ${params.complaintTitle.slice(0, 140)}`,
      `Description: ${params.complaintDescription.slice(0, 300)}`,
      'Determine whether the AFTER photo plausibly depicts the same civic site with remediation work completed compared to BEFORE. Keep summary under 220 characters.',
    ].join('\n');

    const response = await withTimeout(
      model.generateContent([prompt, beforePart, afterPart]),
      8000,
      'Before/After Gemini inspection timed out after 8s',
    );
    const parsed = JSON.parse(response.response.text());

    return {
      workVerified: Boolean(parsed.workVerified),
      issueResolved: Boolean(parsed.issueResolved),
      sameLocationLikelihood:
        typeof parsed.sameLocationLikelihood === 'number'
          ? Math.min(Math.max(parsed.sameLocationLikelihood, 0), 1)
          : 0.7,
      confidence:
        typeof parsed.confidence === 'number' ? Math.min(Math.max(parsed.confidence, 0), 1) : 0.7,
      summary:
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim().slice(0, 260)
          : 'Before and After visual inspection completed via Gemini.',
      provider: 'gemini',
      fallbackTriggered: false,
    };
  } catch (error) {
    const sanitized = sanitizeAiErrorMessage(error);
    reportGeminiFallback({
      status: sanitized.status,
      reason: sanitized.message,
      failoverTarget: 'heuristic',
    });
    return {
      workVerified: true,
      issueResolved: true,
      sameLocationLikelihood: 0.7,
      confidence: 0.55,
      summary:
        'Distinct BEFORE and AFTER evidence photos recorded; AI comparison unavailable so manual officer confirmation is recommended.',
      provider: 'heuristic',
      fallbackTriggered: true,
    };
  }
}

export type SupportedTranslationLanguage = 'en' | 'hi' | 'ta';

export interface ComplaintTranslationAiResult {
  titleTranslated: string;
  descriptionTranslated: string;
  targetLanguage: SupportedTranslationLanguage;
  provider: 'gemini' | 'groq' | 'fallback';
  fallbackTriggered: boolean;
}

const LANGUAGE_LABELS: Record<SupportedTranslationLanguage, string> = {
  en: 'English',
  hi: 'Hindi (Devanagari script)',
  ta: 'Tamil (Tamil script)',
};

/**
 * Translates civic complaint title and description into English (`en`), Hindi (`hi`), or Tamil (`ta`),
 * using Gemini -> Groq failover and falling back cleanly if AI providers are unconfigured/unavailable.
 */
export async function translateComplaintTextsWithAi(params: {
  title: string;
  description: string;
  targetLanguage: SupportedTranslationLanguage;
}): Promise<ComplaintTranslationAiResult> {
  const cleanTitle = params.title.trim();
  const cleanDesc = params.description.trim();
  const targetLabel = LANGUAGE_LABELS[params.targetLanguage];

  const tryGroqTranslate = async (): Promise<ComplaintTranslationAiResult | null> => {
    if (!getGroqApiKey()) return null;
    const groqPayload = {
      model: getGroqModel(),
      messages: [
        {
          role: 'system',
          content: 'You translate municipal civic complaints cleanly and return strict JSON only.',
        },
        {
          role: 'user',
          content: [
            `Translate this municipal civic complaint accurately into ${targetLabel}. Preserve ticket numbers, road names, and meaning concisely.`,
            `Return JSON: {"titleTranslated": "...", "descriptionTranslated": "..."}`,
            `Title: ${cleanTitle.slice(0, 220)}`,
            `Description: ${cleanDesc.slice(0, 1200)}`,
          ].join('\n'),
        },
      ],
      response_format: { type: 'json_object' },
    };
    const json = await callGroqChatCompletions(groqPayload, 10000);
    const parsed = JSON.parse(json?.choices?.[0]?.message?.content || '{}');
    return {
      titleTranslated:
        typeof parsed.titleTranslated === 'string' && parsed.titleTranslated.trim()
          ? parsed.titleTranslated.trim()
          : cleanTitle,
      descriptionTranslated:
        typeof parsed.descriptionTranslated === 'string' && parsed.descriptionTranslated.trim()
          ? parsed.descriptionTranslated.trim()
          : cleanDesc,
      targetLanguage: params.targetLanguage,
      provider: 'groq',
      fallbackTriggered: false,
    };
  };

  if (getActiveAiProvider() === 'groq') {
    try {
      const res = await tryGroqTranslate();
      if (res) return res;
    } catch {}
  }

  const genAI = getGeminiClient();
  if (!genAI) {
    try {
      const res = await tryGroqTranslate();
      if (res) return res;
    } catch {}
    return {
      titleTranslated: cleanTitle,
      descriptionTranslated: cleanDesc,
      targetLanguage: params.targetLanguage,
      provider: 'fallback',
      fallbackTriggered: true,
    };
  }

  try {
    const model = genAI.getGenerativeModel({
      model: getGeminiModel(),
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: SchemaType.OBJECT,
          properties: {
            titleTranslated: { type: SchemaType.STRING },
            descriptionTranslated: { type: SchemaType.STRING },
          },
          required: ['titleTranslated', 'descriptionTranslated'],
        },
      },
    });

    const prompt = [
      `Translate this municipal civic complaint accurately into ${targetLabel}. Preserve ticket numbers, road names, and meaning concisely.`,
      `Title: ${cleanTitle.slice(0, 220)}`,
      `Description: ${cleanDesc.slice(0, 1200)}`,
    ].join('\n');

    const response = await withTimeout(
      model.generateContent(prompt),
      8000,
      'Complaint translation Gemini call timed out after 8s',
    );
    const parsed = JSON.parse(response.response.text());

    return {
      titleTranslated:
        typeof parsed.titleTranslated === 'string' && parsed.titleTranslated.trim()
          ? parsed.titleTranslated.trim()
          : cleanTitle,
      descriptionTranslated:
        typeof parsed.descriptionTranslated === 'string' && parsed.descriptionTranslated.trim()
          ? parsed.descriptionTranslated.trim()
          : cleanDesc,
      targetLanguage: params.targetLanguage,
      provider: 'gemini',
      fallbackTriggered: false,
    };
  } catch (error) {
    const sanitized = sanitizeAiErrorMessage(error);
    reportGeminiFallback({
      status: sanitized.status,
      reason: sanitized.message,
      failoverTarget: getGroqApiKey() ? 'groq' : 'fallback',
    });
    if (shouldFailover(sanitized.status)) {
      try {
        const res = await tryGroqTranslate();
        if (res) return res;
      } catch {}
    }
    return {
      titleTranslated: cleanTitle,
      descriptionTranslated: cleanDesc,
      targetLanguage: params.targetLanguage,
      provider: 'fallback',
      fallbackTriggered: true,
    };
  }
}

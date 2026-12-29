import { Router } from 'express';
import type { Request, Response } from 'express';
import multer from 'multer';
import { requireFirebaseUser } from '../../auth/requireFirebaseUser.js';
import { resolveAiApiKey } from '../../user/aiCredentialsStore.js';
import { askAi, type AiProviderConfig } from '../../ai/providerClient.js';
import { UserFacingError } from '../../http/userFacingError.js';
import { isVisionCapable } from '../../user/aiCredentialsTypes.js';

export type ExtractedAsset = {
  name: string;
  ticker?: string;
  quantity: number;
  price?: number;
  value?: number;
  currency?: string;
  country?: string;
  assetClass?: string;
  isin?: string;
  notes?: string;
  confidence: number;
  warnings: string[];
};

type ExtractResponse = {
  candidates: ExtractedAsset[];
  errors: string[];
};

function safeError(error: unknown): string {
  if (error instanceof UserFacingError) return error.message;
  console.error('Screenshot import failed:', error);
  return 'This file could not be processed.';
}

function buildExtractionPrompt(): string {
  return [
    'You are a financial document OCR assistant. Extract all investment holdings visible in this image.',
    'The image is a screenshot or photo of a portfolio/broker holdings page, or a transaction receipt.',
    '',
    'Return ONLY valid JSON with NO markdown formatting, NO code fences, NO trailing punctuation.',
    '',
    'The JSON must be an array of objects with these fields:',
    '- name (string, REQUIRED): holding name/scheme name/security name',
    '- ticker (string, optional): ticker symbol if visible',
    '- quantity (number, REQUIRED): number of units/shares held, or 0 if not visible',
    '- price (number, optional): current price per unit/share if visible',
    '- value (number, optional): total market value if visible',
    '- currency (string, optional): currency code like INR, CAD, USD',
    '- country (string, optional): India or Canada if determinable',
    '- assetClass (string, optional): type like Stocks, Mutual Funds, Gold, ETF, FD, etc.',
    '- isin (string, optional): ISIN number if visible',
    '- notes (string, optional): any additional context from the image',
    '- confidence (number, 0.0 to 1.0): how confident you are in this extraction',
    '- warnings (array of strings): any concerns about data quality',
    '',
    'Be precise with numbers. Do not include currency symbols in numeric fields.',
    'If you cannot see any holdings in the image, return an empty array.',
    '',
    'IMPORTANT: The response must be parseable as raw JSON. No markdown, no backticks, no formatting.',
  ].join('\n');
}

async function callAiOcr(
  config: AiProviderConfig,
  imageBase64: string,
  mimeType: string,
): Promise<ExtractedAsset[]> {
  if (!isVisionCapable(config.provider, config.model)) {
    throw new UserFacingError(`The selected model (${config.model}) cannot read images. Choose another one in Settings.`);
  }

  const { answer } = await askAi(config, {
    text: buildExtractionPrompt(),
    file: { mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType, base64: imageBase64 },
  });
  return parseExtractedJson(answer);
}

function parseExtractedJson(text: string): ExtractedAsset[] {
  let cleaned = text.trim();

  if (cleaned.startsWith('```')) {
    const match = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (match) {
      cleaned = match[1].trim();
    }
  }

  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (!Array.isArray(parsed)) {
      throw new Error('Response is not an array');
    }

    return parsed.map((item: Record<string, unknown>): ExtractedAsset | null => {
      const name = String(item.name || '').trim();
      if (!name) return null;

      const quantity = typeof item.quantity === 'number' && Number.isFinite(item.quantity)
        ? item.quantity
        : typeof item.quantity === 'string'
          ? parseFloat(item.quantity) || 0
          : 0;

      const confidence = typeof item.confidence === 'number' && Number.isFinite(item.confidence)
        ? Math.max(0, Math.min(1, item.confidence))
        : 0.5;

      const warnings = Array.isArray(item.warnings) ? item.warnings.map(String) : [];

      return {
        name,
        ticker: item.ticker ? String(item.ticker).trim() : undefined,
        quantity,
        price: typeof item.price === 'number' ? item.price : undefined,
        value: typeof item.value === 'number' ? item.value : undefined,
        currency: item.currency ? String(item.currency).trim().toUpperCase() : undefined,
        country: item.country ? String(item.country).trim() : undefined,
        assetClass: item.assetClass ? String(item.assetClass).trim() : undefined,
        isin: item.isin ? String(item.isin).trim() : undefined,
        notes: item.notes ? String(item.notes).trim() : undefined,
        confidence,
        warnings,
      } satisfies ExtractedAsset;
    }).filter((item): item is ExtractedAsset => item !== null);
  } catch {
    throw new UserFacingError('The AI model did not return a readable list of holdings. Try again or use a clearer image.', 502);
  }
}

export function createScreenshotRouter() {
  const router = Router();

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const allowedMimes = [
        'image/png',
        'image/jpeg',
        'image/jpg',
        'image/webp',
        'image/heic',
        'image/heif',
        'application/pdf',
      ];
      if (allowedMimes.includes(file.mimetype) || file.originalname.match(/\.(png|jpe?g|webp|heic|heif|pdf)$/i)) {
        cb(null, true);
        return;
      }
      cb(new UserFacingError('Please upload an image (PNG, JPEG, WebP, HEIC) or PDF file.', 415));
    },
  });

  router.post(
    '/import',
    requireFirebaseUser,
    upload.array('screenshots', 10),
    async (req: Request, res: Response) => {
      const files = req.files as Express.Multer.File[] | undefined;

      if (!files || files.length === 0) {
        return res.status(400).json({ error: 'No screenshot files provided.' });
      }

      const user = req.user!;
      let aiConfig: AiProviderConfig | null;
      try {
        aiConfig = await resolveAiApiKey(user);
      } catch (error) {
        return res.status(error instanceof UserFacingError ? error.status : 500).json({ candidates: [], errors: [safeError(error)] });
      }
      if (!aiConfig) {
        return res.status(400).json({
          candidates: [],
          errors: ['AI API key is not configured. Add your own key in Settings.'],
        });
      }

      const allCandidates: ExtractedAsset[] = [];
      const allErrors: string[] = [];

      for (const file of files) {
        try {
          const mimeType = file.mimetype || 'image/png';
          const base64 = file.buffer.toString('base64');
          const candidates = await callAiOcr(aiConfig, base64, mimeType);
          allCandidates.push(
            ...candidates.map((c) => ({
              ...c,
              notes: c.notes
                ? `source_file:${file.originalname} | ${c.notes}`
                : `source_file:${file.originalname}`,
              warnings: c.confidence < 0.5
                ? [...c.warnings, 'Low confidence extraction; please verify manually.']
                : c.warnings,
            })),
          );
        } catch (error) {
          allErrors.push(`File "${file.originalname}": ${safeError(error)}`);
        }
      }

      const result: ExtractResponse = {
        candidates: allCandidates,
        errors: allErrors,
      };

      return res.json(result);
    },
  );

  return router;
}

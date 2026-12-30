import { Router } from 'express';
import type { Request, Response } from 'express';
import { requireFirebaseUser } from '../auth/requireFirebaseUser.js';
import { saveHistoricalPrices, getHistoricalPrices, deleteHistoricalBatch } from './historicalImportStore.js';
import { randomUUID } from 'node:crypto';

function safeError(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 300);
  return 'Unknown error';
}

/** Each price is one database write, and the Firebase free plan allows 20,000 a day in total. */
const MAX_PRICES_PER_IMPORT = 2000;

function isValidPrice(entry: unknown) {
  const { ticker, date, price, currency } = (entry ?? {}) as Record<string, unknown>;
  return typeof ticker === 'string' && ticker.trim() !== '' && ticker.length <= 40
    && typeof date === 'string' && date.trim() !== '' && date.length <= 40
    && typeof price === 'number' && Number.isFinite(price) && price >= 0
    && (currency == null || (typeof currency === 'string' && currency.length <= 10));
}

export function createHistoricalImportRouter() {
  const router = Router();

  router.post('/prices', requireFirebaseUser, async (req: Request, res: Response) => {
    const user = req.user!;
    const body = req.body as {
      prices?: Array<{ ticker: string; date: string; price: number; currency?: string }>;
    };

    if (!Array.isArray(body.prices) || body.prices.length === 0) {
      return res.status(400).json({ error: 'prices array is required and must not be empty.' });
    }

    if (body.prices.length > MAX_PRICES_PER_IMPORT) {
      return res.status(413).json({ error: `Import at most ${MAX_PRICES_PER_IMPORT} prices at a time.` });
    }

    for (const price of body.prices) {
      if (!isValidPrice(price)) {
        return res.status(400).json({
          error: `Invalid price entry for ticker "${String(price?.ticker || 'unknown').slice(0, 40)}" on date "${String(price?.date || 'unknown').slice(0, 40)}".`,
        });
      }
    }

    try {
      const batchId = randomUUID();
      const result = await saveHistoricalPrices(
        user.uid,
        batchId,
        body.prices.map((p) => ({
          ticker: p.ticker.toUpperCase(),
          date: p.date,
          price: p.price,
          currency: (p.currency || 'USD').toUpperCase(),
        })),
      );
      return res.json({ ok: true, inserted: result.inserted, batchId });
    } catch (error) {
      return res.status(500).json({ error: safeError(error) });
    }
  });

  router.get('/prices', requireFirebaseUser, async (req: Request, res: Response) => {
    const user = req.user!;
    const ticker = req.query.ticker as string | undefined;

    try {
      const prices = await getHistoricalPrices(user.uid, ticker);
      return res.json({ prices });
    } catch (error) {
      return res.status(500).json({ error: safeError(error) });
    }
  });

  router.delete('/prices/:batchId', requireFirebaseUser, async (req: Request, res: Response) => {
    const user = req.user!;
    const { batchId } = req.params;

    if (!batchId) {
      return res.status(400).json({ error: 'batchId is required.' });
    }

    try {
      const result = await deleteHistoricalBatch(user.uid, batchId);
      return res.json({ ok: true, deleted: result.deleted });
    } catch (error) {
      return res.status(500).json({ error: safeError(error) });
    }
  });

  return router;
}

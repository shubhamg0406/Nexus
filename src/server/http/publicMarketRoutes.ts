import { Router } from 'express';
import type { Request, Response } from 'express';
import { fetchAutoMatchedPrice, searchInstruments } from '../../lib/financeServer.js';

/** Query values can be arrays or objects; anything but a short plain string is ignored. */
function readText(value: unknown, maxLength: number) {
  return typeof value === 'string' && value.trim().length <= maxLength ? value.trim() : '';
}

/** Prices and instrument search. Public: the sample portfolio uses them before sign-in. */
export function createPublicMarketRouter() {
  const router = Router();

  const handlePrice = (fullResult: boolean) => async (req: Request, res: Response) => {
    const ticker = readText(req.query.ticker, 40);
    if (!ticker) {
      return res.status(400).json({ error: 'Ticker is required' });
    }

    try {
      const result = await fetchAutoMatchedPrice({
        ticker,
        name: readText(req.query.name, 200) || undefined,
        assetClass: readText(req.query.assetClass, 80) || undefined,
        country: readText(req.query.country, 80) || undefined,
      });
      const { price, error, ...quote } = result;
      if (fullResult) return res.status(price == null ? 404 : 200).json(result);
      return price == null ? res.status(404).json({ error, ...quote }) : res.json({ price, ...quote, ...(error ? { error } : {}) });
    } catch (error) {
      console.error('Price lookup failed:', error);
      return res.status(500).json({ error: 'Failed to fetch data' });
    }
  };

  router.get('/finance', handlePrice(false));
  router.get('/finance-auto', handlePrice(true));

  router.get('/instruments/search', async (req, res) => {
    const q = readText(req.query.q, 100);
    if (q.length < 2) return res.json({ suggestions: [] });

    try {
      const suggestions = await searchInstruments({
        q,
        country: readText(req.query.country, 80) || undefined,
        assetClass: readText(req.query.assetClass, 80) || undefined,
      });
      return res.json({ suggestions });
    } catch (error) {
      console.error('Instrument search failed:', error);
      return res.status(500).json({ error: 'Instrument search failed', suggestions: [] });
    }
  });

  return router;
}

import type { NextFunction, Request, Response } from 'express';

interface Window {
  count: number;
  resetAt: number;
}

const MAX_TRACKED_CLIENTS = 10_000;

/**
 * Fixed-window limit per client IP, held in memory. On serverless hosting each instance counts
 * separately, so this slows abuse down rather than enforcing an exact quota.
 */
export function rateLimit(options: { max: number; windowMs: number; message?: string }) {
  const windows = new Map<string, Window>();

  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
    const now = Date.now();
    const key = req.ip || 'unknown';
    let entry = windows.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + options.windowMs };
      windows.delete(key);
      windows.set(key, entry);
      if (windows.size > MAX_TRACKED_CLIENTS) {
        for (const [trackedKey, tracked] of windows) {
          if (tracked.resetAt <= now) windows.delete(trackedKey);
        }
        if (windows.size > MAX_TRACKED_CLIENTS) windows.delete(windows.keys().next().value as string);
      }
    }

    entry.count += 1;
    if (entry.count > options.max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
      return res.status(429).json({ error: options.message || 'Too many requests. Please wait a moment and try again.' });
    }
    return next();
  };
}

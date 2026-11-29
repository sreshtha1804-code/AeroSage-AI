import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';

/** Build a JSON-speaking rate limiter. */
export const createLimiter = ({ windowMs, limit }, message) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: message },
  });

/**
 * Origins the browser may call the API from. Only local development may be open: a production
 * configuration without origins denies cross-origin access (it is also rejected at startup).
 */
export const allowedOrigins = (config) => {
  if (config.corsOrigins.length) {
    return config.corsOrigins;
  }
  return !config.isProduction;
};

/**
 * Security middleware that applies to every request: proxy trust, secure headers,
 * a CORS allow-list and a bounded JSON body parser.
 */
export function applySecurityMiddleware(app, config) {
  // Render (and most PaaS hosts) sit behind exactly one reverse proxy.
  app.set('trust proxy', 1);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    cors({
      origin: allowedOrigins(config),
      methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'X-Device-Id'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: config.jsonBodyBytes }));
}

/** API responses can contain personal context or live data, so they are never cached by browsers or proxies. */
export const noStore = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

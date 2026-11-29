import 'dotenv/config';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { ConfigError } from './errors.js';
import { createLogger } from './logger.js';

const config = loadConfig();
const logger = createLogger({ secrets: config.secrets });

let app;
try {
  app = createApp({ logger });
} catch (error) {
  if (!(error instanceof ConfigError)) {
    throw error;
  }
  // A misconfigured deployment must fail visibly (and the platform keeps the previous version running).
  logger.error(`[Config] ${error.message}`);
  process.exit(1);
}

app.listen(config.port, () => {
  logger.info(`AeroSage API listening on port ${config.port}`);
  logger.info(
    `Gemini model: ${config.gemini.model} (key configured: ${Boolean(config.gemini.apiKey)})`,
  );
  logger.info(`Supabase configured: ${Boolean(config.supabase.url && config.supabase.key)}`);
  logger.info(
    config.corsOrigins.length
      ? `CORS allowed origins: ${config.corsOrigins.join(', ')}`
      : 'CORS: open to all origins (development only)',
  );
});

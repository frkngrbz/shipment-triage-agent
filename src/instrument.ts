// Loaded with --import before anything else, so Sentry can instrument the
// Google Gen AI SDK when it is imported.
import * as Sentry from '@sentry/node';

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.SENTRY_ENVIRONMENT ?? 'local',
  release: process.env.TRIAGE_RELEASE ?? 'triage@v1',
  tracesSampleRate: 1.0,
  debug: process.env.SENTRY_DEBUG === '1',
  // Synthetic data only, so prompts and responses can be recorded for debugging.
  dataCollection: { genAI: { inputs: true, outputs: true } },
});

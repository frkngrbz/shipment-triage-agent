// Runs the morning exception queue: one traced agent run per shipment.
import * as Sentry from '@sentry/node';
import { writeFileSync, mkdirSync } from 'node:fs';
import { triage } from './agent.ts';
import { exceptionQueue, saveOutbox } from './tools.ts';

const day = process.env.TRIAGE_DAY ?? '2026-12-21';
const only = process.argv.slice(2);
const queue = only.length ? only : exceptionQueue();
const results = [];
await Sentry.startSpan({ op: 'function', name: `morning-triage ${day}` }, async () => {
  for (const id of queue) {
    Sentry.setConversationId(`${process.env.TRIAGE_RELEASE ?? "triage@v1"}-${day}-${id}`);
    const r = await triage(id);
    results.push(r);
    console.log(`${id}  steps=${r.steps} in=${r.input_tokens} out=${r.output_tokens} ${r.ms}ms retries=${r.retries} ${(r.error ?? "").slice(0, 120)} ${JSON.stringify(r.tool_calls)}`);
    // v3: once the model's quota is gone, every remaining run would fail the same way.
    if (r.error_type === 'quota_exhausted') {
      console.log(`model quota exhausted: stopping with ${queue.length - results.length} shipments left for a person`);
      break;
    }
  }
});
saveOutbox();
mkdirSync('runs', { recursive: true });
const sum = (k: 'input_tokens' | 'output_tokens' | 'ms') => results.reduce((a, r) => a + r[k], 0);
const summary = { release: process.env.TRIAGE_RELEASE ?? 'triage@v1', day, runs: results.length, errors: results.filter((r) => r.error).length,
  input_tokens: sum('input_tokens'), output_tokens: sum('output_tokens'), total_ms: sum('ms'), results };
writeFileSync(`runs/${summary.release}-${Date.now()}.json`, JSON.stringify(summary, null, 2));
console.log(`\n${summary.release}: ${summary.runs} runs, ${summary.errors} errors, in=${summary.input_tokens} out=${summary.output_tokens} tokens, ${Math.round(summary.total_ms / 1000)}s`);
await Sentry.flush(10000);

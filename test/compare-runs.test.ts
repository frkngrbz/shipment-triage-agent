import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { compareRuns } from '../scripts/compare-runs.ts';

const first = {
  release: 'v1', runs: 3, errors: 1, input_tokens: 900, output_tokens: 120,
  results: [
    { shipment_id: 'A', ms: 5000, retries: 2, tool_calls: { get_customer: 2, get_shipment: 1 } },
    { shipment_id: 'B', ms: 1000, tool_calls: { get_customer: 1 }, error: 'failure | ' + 'x'.repeat(90) },
    { shipment_id: 'C', ms: 2000, retries: 1, tool_calls: {} },
  ],
};
const second = {
  release: 'v2', runs: 2, errors: 2, input_tokens: 100, output_tokens: 20,
  results: [
    { shipment_id: 'D', ms: 1000, tool_calls: { get_customer: 3 }, error: 'failed' },
    { shipment_id: 'E', ms: 3000, tool_calls: {}, error: 'failed too' },
  ],
};

test('compares newest summaries and lists their failed runs', () => {
  const { releases, failures } = compareRuns([
    { name: 'new.json', mtimeMs: 2, summary: first },
    { name: 'other.json', mtimeMs: 1, summary: second },
    { name: 'old.json', mtimeMs: 1, summary: { ...first, runs: 99 } },
  ]);
  assert.deepEqual(releases, [
    { release: 'v1', runs: 3, errors: 1, retries: 3, inputTokens: 900, outputTokens: 120,
      inputTokensPerSuccess: 450, medianSeconds: 2, toolCallsPerRun: 4 / 3, repeatedCustomerCalls: 1 },
    { release: 'v2', runs: 2, errors: 2, retries: 0, inputTokens: 100, outputTokens: 20,
      inputTokensPerSuccess: null, medianSeconds: 2, toolCallsPerRun: 1.5, repeatedCustomerCalls: 1 },
  ]);
  assert.deepEqual(failures, [
    { release: 'v1', shipment: 'B', error: first.results[1].error!.slice(0, 80) },
    { release: 'v2', shipment: 'D', error: 'failed' },
    { release: 'v2', shipment: 'E', error: 'failed too' },
  ]);
});

test('prints Markdown from the newest JSON files in runs', () => {
  const directory = mkdtempSync(join(tmpdir(), 'compare-runs-'));
  try {
    const runs = join(directory, 'runs');
    mkdirSync(runs);
    const old = join(runs, 'old.json');
    const newest = join(runs, 'new.json');
    writeFileSync(old, JSON.stringify({ ...first, runs: 99 }));
    writeFileSync(newest, JSON.stringify(first));
    writeFileSync(join(runs, 'other.json'), JSON.stringify(second));
    writeFileSync(join(runs, 'ignore.txt'), 'not JSON');
    utimesSync(old, 1, 1);
    utimesSync(newest, 2, 2);
    const script = fileURLToPath(new URL('../scripts/compare-runs.ts', import.meta.url));
    const output = execFileSync(process.execPath, [script], { cwd: directory, encoding: 'utf8' });
    assert.match(output, /\| v1 \| 3 \| 1 \| 3 \| 900 \| 120 \| 450 \| 2 \| 1\.33 \| 1 \|/);
    assert.match(output, /\| v2 \| 2 \| 2 \| 0 \| 100 \| 20 \| — \| 2 \| 1\.5 \| 1 \|/);
    assert.ok(output.includes(`| v1 | B | failure \\| ${'x'.repeat(70)} |`));
    assert.ok(!output.includes('| 99 |'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('handles summaries with no runs', () => {
  const summary = { ...first, runs: 0, errors: 0, input_tokens: 0, output_tokens: 0, results: [] };
  const { releases, failures } = compareRuns([{ name: 'empty.json', mtimeMs: 1, summary }]);
  assert.equal(releases[0].medianSeconds, null);
  assert.equal(releases[0].inputTokensPerSuccess, null);
  assert.equal(releases[0].toolCallsPerRun, null);
  assert.deepEqual(failures, []);
});

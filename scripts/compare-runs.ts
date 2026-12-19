import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

type Result = {
  shipment_id: string;
  error?: string;
  retries?: number;
  ms: number;
  tool_calls: Record<string, number>;
};

type Summary = {
  release: string;
  runs: number;
  errors: number;
  input_tokens: number;
  output_tokens: number;
  results: Result[];
};

type SummaryFile = { name: string; mtimeMs: number; summary: Summary };

export function compareRuns(files: SummaryFile[]) {
  const newest = new Map<string, SummaryFile>();
  for (const file of files) {
    const previous = newest.get(file.summary.release);
    if (!previous || file.mtimeMs > previous.mtimeMs ||
        (file.mtimeMs === previous.mtimeMs && file.name > previous.name)) {
      newest.set(file.summary.release, file);
    }
  }

  const releases = [];
  const failures = [];
  for (const { summary } of [...newest.values()].sort((a, b) => a.summary.release.localeCompare(b.summary.release))) {
    const times = summary.results.map((result) => result.ms).sort((a, b) => a - b);
    const middle = Math.floor(times.length / 2);
    const medianMs = times.length === 0 ? null : times.length % 2
      ? times[middle] : (times[middle - 1] + times[middle]) / 2;
    const successful = summary.runs - summary.errors;
    releases.push({
      release: summary.release,
      runs: summary.runs,
      errors: summary.errors,
      retries: summary.results.reduce((sum, result) => sum + (result.retries ?? 0), 0),
      inputTokens: summary.input_tokens,
      outputTokens: summary.output_tokens,
      inputTokensPerSuccess: successful > 0 ? summary.input_tokens / successful : null,
      medianSeconds: medianMs === null ? null : medianMs / 1000,
      toolCallsPerRun: summary.runs > 0
        ? summary.results.reduce((sum, result) => sum + Object.values(result.tool_calls).reduce((a, b) => a + b, 0), 0) / summary.runs
        : null,
      repeatedCustomerCalls: summary.results.filter((result) => (result.tool_calls.get_customer ?? 0) > 1).length,
    });
    for (const result of summary.results) {
      if (result.error) failures.push({ release: summary.release, shipment: result.shipment_id, error: result.error.slice(0, 80) });
    }
  }
  return { releases, failures };
}

function cell(value: string | number | null) {
  if (value === null) return '—';
  return String(typeof value === 'number' ? Number(value.toFixed(2)) : value)
    .replaceAll('\\', '\\\\').replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ');
}

function printTable(headers: string[], rows: (string | number | null)[][]) {
  console.log(`| ${headers.join(' | ')} |`);
  console.log(`| ${headers.map(() => '---').join(' | ')} |`);
  for (const row of rows) console.log(`| ${row.map(cell).join(' | ')} |`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const directory = process.argv[2] ?? 'runs';
  let names: string[];
  try {
    names = readdirSync(directory).filter((name) => name.endsWith('.json'));
  } catch (error: any) {
    if (error.code !== 'ENOENT') throw error;
    names = [];
  }
  const files = names.map((name) => {
    const path = join(directory, name);
    return { name, mtimeMs: statSync(path).mtimeMs, summary: JSON.parse(readFileSync(path, 'utf8')) as Summary };
  });
  const { releases, failures } = compareRuns(files);
  printTable(
    ['Release', 'Runs', 'Failed runs', 'Rate-limit retries', 'Input tokens', 'Output tokens', 'Input tokens per successful run', 'Median run time (s)', 'Tool calls per run', 'Runs with repeated get_customer'],
    releases.map((r) => [r.release, r.runs, r.errors, r.retries, r.inputTokens, r.outputTokens, r.inputTokensPerSuccess, r.medianSeconds, r.toolCallsPerRun, r.repeatedCustomerCalls]),
  );
  console.log();
  printTable(['Release', 'Shipment', 'Error'], failures.map((f) => [f.release, f.shipment, f.error]));
}

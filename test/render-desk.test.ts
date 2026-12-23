import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/render-desk.ts', import.meta.url));

test('renders sorted tickets, escaped drafts and the newest run summary', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'render-desk-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ['data', 'outbox', 'runs']) mkdirSync(join(dir, name));
  const write = (path: string, value: unknown) => writeFileSync(join(dir, path), JSON.stringify(value));
  const tickets = [
    { shipment_id: 'SHP-3', action: 'hold', priority: 'p3', reason: 'Later' },
    { shipment_id: 'SHP-1<&', action: 'contact<&', priority: 'p1', reason: '<script>alert("x")</script>' },
    { shipment_id: 'SHP-2', action: 'hold', priority: 'p2', reason: "Customer's request", based_on: [
      { tool: 'get_tracking', arguments: { shipment_id: 'SHP-2' }, output: { events: [{ status: 'attempt_failed', reason: '<absent>' }] } },
      { tool: 'get_customer', arguments: { customer_ref: 'CUST-1' }, error: 'no customer CUST-1', error_type: 'not_found' },
    ] },
  ];
  write('outbox/tickets.json', tickets);
  write('outbox/messages.json', [
    { shipment_id: 'SHP-1<&', channel: 'sms<&', language: 'en"', text: 'Hello <customer> & goodbye\nSecond line' },
    { shipment_id: 'SHP-1<&', channel: 'email', language: 'tr', text: 'Another draft' },
  ]);
  write('data/shipments.json', tickets.map((ticket) => ({ shipment_id: ticket.shipment_id, exception_code: 'CODE<&' })));
  write('runs/old.json', { day: 'old', release: 'old', runs: 0, errors: 0, input_tokens: 0, output_tokens: 0, total_ms: 0 });
  write('runs/new.json', { day: '2026-12-21', release: 'v<&', runs: 3, errors: 1, input_tokens: 123, output_tokens: 45, total_ms: 678 });
  utimesSync(join(dir, 'runs/old.json'), new Date(0), new Date(0));
  execFileSync(process.execPath, [script], { cwd: dir });
  const html = readFileSync(join(dir, 'demo/index.html'), 'utf8');

  assert.match(html, /Exception desk/);
  assert.match(html, /2026-12-21/);
  assert.match(html, /<strong>3<\/strong> shipments/);
  assert.match(html, /<strong>2<\/strong> hold/);
  assert.match(html, /<strong>1<\/strong> contact&lt;&amp;/);
  assert.match(html, /<strong>2<\/strong> drafts/);
  assert.ok(html.indexOf('SHP-1&lt;&amp;') < html.indexOf('SHP-2'));
  assert.ok(html.indexOf('SHP-2') < html.indexOf('SHP-3'));
  for (const id of ['SHP-1&lt;&amp;', 'SHP-2', 'SHP-3']) assert.ok(html.includes(id));
  assert.match(html, /code&lt;&amp;/i);
  assert.match(html, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
  assert.match(html, /Customer&#39;s request/);
  assert.match(html, /Draft, not sent <span>sms&lt;&amp; \/ en&quot;<\/span>/);
  assert.match(html, /Hello &lt;customer&gt; &amp; goodbye\nSecond line/);
  assert.match(html, /Another draft/);
  assert.equal(html.includes('<script>'), false);
  assert.match(html, /Release v&lt;&amp; · 3 runs · 1 failed runs · 123 input tokens · 45 output tokens · 678 ms total/);
  assert.doesNotMatch(html, /Release old/);
  assert.equal((html.match(/<details>/g) ?? []).length, 1);
  assert.match(html, /Based on 2 lookups/);
  assert.match(html, /get_tracking \{&quot;shipment_id&quot;:&quot;SHP-2&quot;\}/);
  assert.match(html, /events:\n  \{&quot;status&quot;:&quot;attempt_failed&quot;,&quot;reason&quot;:&quot;&lt;absent&gt;&quot;\}/);
  assert.match(html, /not_found: no customer CUST-1/);
});

test('renders without a run summary or drafts', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'render-desk-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ['data', 'outbox']) mkdirSync(join(dir, name));
  writeFileSync(join(dir, 'outbox/tickets.json'), '[]');
  writeFileSync(join(dir, 'outbox/messages.json'), '[]');
  writeFileSync(join(dir, 'data/shipments.json'), '[]');
  execFileSync(process.execPath, [script], { cwd: dir, env: { ...process.env, TRIAGE_DAY: '2026-12-21' } });
  const html = readFileSync(join(dir, 'demo/index.html'), 'utf8');
  assert.match(html, /2026-12-21/);
  assert.match(html, /<strong>0<\/strong> drafts/);
  assert.doesNotMatch(html, /<footer>/);
  assert.doesNotMatch(html, /Draft, not sent/);
});

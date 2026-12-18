import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkDecisions, expectedAction, sentryTickets } from '../scripts/check-decisions.ts';

const shipment = (shipment_id: string, exception_code: string, service = 'standard') => ({ shipment_id, exception_code, service });
const event = (status: string, at = '2026-12-19T05:59:59Z') => ({ status, at });
const ticket = (shipment_id: string, action: string, priority = 'p3') => ({ shipment_id, action, priority, reason: 'reason' });
const day = '2026-12-21';

test('applies every exception rule and the exact 48-hour boundary', () => {
  assert.equal(expectedAction(shipment('A', 'DAMAGED'), [], day), 'open_damage_claim');
  assert.equal(expectedAction(shipment('A', 'REFUSED'), [], day), 'return_to_sender');
  assert.equal(expectedAction(shipment('A', 'ADDRESS_PROBLEM'), [], day), 'contact_customer');
  const hub = shipment('A', 'STUCK_AT_HUB');
  assert.equal(expectedAction(hub, [event('arrived')], day), 'escalate_to_hub');
  assert.equal(expectedAction(hub, [event('arrived', '2026-12-19T06:00:00Z')], day), 'hold');
  assert.equal(expectedAction(hub, [event('arrived'), event('moving', '2026-12-20T06:00:00Z')], day), 'hold');
  assert.throws(() => expectedAction(hub, [], day), /tracking time/);
  const failed = shipment('A', 'DELIVERY_ATTEMPT_FAILED');
  assert.equal(expectedAction(failed, [event('attempt_failed'), event('other')], day), 'reschedule_delivery');
  assert.equal(expectedAction(failed, [event('attempt_failed'), event('attempt_failed')], day), 'contact_customer');
  assert.throws(() => expectedAction(shipment('A', 'UNKNOWN'), [], day), /Unknown exception/);
});

test('scores the last ticket, reports missing and multiple tickets, and checks express priority', () => {
  const shipments = [
    shipment('A', 'DAMAGED', 'express'), shipment('B', 'REFUSED'), shipment('C', 'ADDRESS_PROBLEM'),
    shipment('D', 'REFUSED', 'express'), shipment('E', 'DAMAGED', 'express'),
  ];
  const tickets = [
    ticket('A', 'hold', 'p1'), ticket('A', 'open_damage_claim', 'p3'),
    ticket('B', 'hold'), ticket('D', 'return_to_sender', 'p2'), ticket('E', 'open_damage_claim', 'p1'),
  ];
  const { summary, problems } = checkDecisions(shipments, {}, tickets, day, 'v1');
  assert.deepEqual(summary, { label: 'v1', shipments: 5, withTicket: 4, correctAction: 3, wrongAction: 1, expressPriorityViolations: 1, multipleTickets: 1 });
  assert.deepEqual(problems.map((p) => [p.shipment, p.actions, p.priorities, p.problem]), [
    ['A', ['hold', 'open_damage_claim'], ['p1', 'p3'], 'express priority violation, more than one ticket'],
    ['B', ['hold'], ['p3'], 'wrong action'],
    ['C', [], [], 'no ticket'],
  ]);
});

test('parses only successful Sentry ticket calls', () => {
  const good = ticket('A', 'hold');
  assert.deepEqual(sentryTickets({ data: [
    { 'span.status': 'ok', 'gen_ai.tool.call.arguments': JSON.stringify(good) },
    { 'span.status': 'error', 'gen_ai.tool.call.arguments': 'not JSON' },
  ] }), [good]);
});

test('prints Markdown for ticket and Sentry files', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'check-decisions-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'data'));
  const write = (path: string, value: unknown) => writeFileSync(join(dir, path), JSON.stringify(value));
  write('data/shipments.json', [shipment('A|1', 'STUCK_AT_HUB', 'express'), shipment('B', 'REFUSED')]);
  write('data/tracking.json', { 'A|1': [event('arrived', '2026-12-19T06:00:00Z')] });
  const tickets = [ticket('A|1', 'hold', 'p3'), ticket('A|1', 'escalate_to_hub', 'p2')];
  write('tickets.json', tickets);
  write('sentry.json', { data: [
    ...tickets.map((item) => ({ 'span.status': 'ok', 'gen_ai.tool.call.arguments': JSON.stringify(item) })),
    { 'span.status': 'error', 'gen_ai.tool.call.arguments': 'not JSON' },
  ] });
  const script = fileURLToPath(new URL('../scripts/check-decisions.ts', import.meta.url));
  const run = (source: string, file: string) => execFileSync(process.execPath, [script, source, file, '--label', 'v|1'], { cwd: dir, encoding: 'utf8' });
  const output = run('--tickets', 'tickets.json');
  assert.equal(run('--sentry', 'sentry.json'), output);
  assert.match(output, /\| v\\\|1 \| 2 \| 1 \| 0 \| 1 \| 0 \| 1 \|/);
  assert.ok(output.includes('| A\\|1 | STUCK_AT_HUB | express | hold | hold, escalate_to_hub | p3, p2 | wrong action, more than one ticket |'));
  assert.ok(output.includes('| B | REFUSED | standard | return_to_sender | — | — | no ticket |'));
  assert.notEqual(spawnSync(process.execPath, [script, '--tickets', 'tickets.json', '--day', '2026-02-30'], { cwd: dir }).status, 0);
  assert.notEqual(spawnSync(process.execPath, [script, '--tickets', 'tickets.json', '--sentry', 'sentry.json'], { cwd: dir }).status, 0);
});

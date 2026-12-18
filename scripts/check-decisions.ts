import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

type Shipment = { shipment_id: string; service: string; exception_code: string };
type Event = { status: string; at: string };
type Ticket = { shipment_id: string; action: string; priority: string; reason: string };
type SentryExport = { data: { 'gen_ai.tool.call.arguments': string; 'span.status': string }[] };

export function expectedAction(shipment: Shipment, events: Event[], day: string) {
  switch (shipment.exception_code) {
    case 'DAMAGED': return 'open_damage_claim';
    case 'REFUSED': return 'return_to_sender';
    case 'ADDRESS_PROBLEM': return 'contact_customer';
    case 'STUCK_AT_HUB': {
      const last = events.at(-1);
      const now = Date.parse(`${day}T06:00:00Z`);
      const at = last ? Date.parse(last.at) : NaN;
      if (!Number.isFinite(now) || !Number.isFinite(at)) throw new Error(`Missing or invalid tracking time for ${shipment.shipment_id}`);
      return now - at > 48 * 60 * 60 * 1000 ? 'escalate_to_hub' : 'hold';
    }
    case 'DELIVERY_ATTEMPT_FAILED':
      return events.filter((event) => event.status === 'attempt_failed').length >= 2 ? 'contact_customer' : 'reschedule_delivery';
    default: throw new Error(`Unknown exception code: ${shipment.exception_code}`);
  }
}

export function checkDecisions(shipments: Shipment[], tracking: Record<string, Event[]>, tickets: Ticket[], day = '2026-12-21', label = '—') {
  const byShipment = new Map<string, Ticket[]>();
  for (const ticket of tickets) {
    const group = byShipment.get(ticket.shipment_id) ?? [];
    group.push(ticket);
    byShipment.set(ticket.shipment_id, group);
  }
  const summary = { label, shipments: shipments.length, withTicket: 0, correctAction: 0, wrongAction: 0, expressPriorityViolations: 0, multipleTickets: 0 };
  const problems: { shipment: string; exceptionCode: string; service: string; expectedAction: string; actions: string[]; priorities: string[]; problem: string }[] = [];
  for (const shipment of shipments) {
    const expected = expectedAction(shipment, tracking[shipment.shipment_id] ?? [], day);
    const group = byShipment.get(shipment.shipment_id) ?? [];
    const last = group.at(-1);
    const issues: string[] = [];
    if (!last) {
      issues.push('no ticket');
    } else {
      summary.withTicket++;
      if (last.action === expected) summary.correctAction++;
      else { summary.wrongAction++; issues.push('wrong action'); }
      if (shipment.service === 'express' && !['p1', 'p2'].includes(last.priority)) {
        summary.expressPriorityViolations++;
        issues.push('express priority violation');
      }
      if (group.length > 1) { summary.multipleTickets++; issues.push('more than one ticket'); }
    }
    if (issues.length) problems.push({
      shipment: shipment.shipment_id, exceptionCode: shipment.exception_code, service: shipment.service,
      expectedAction: expected, actions: group.map((ticket) => ticket.action),
      priorities: group.map((ticket) => ticket.priority), problem: issues.join(', '),
    });
  }
  return { summary, problems };
}

export function sentryTickets(input: SentryExport): Ticket[] {
  return input.data.filter((row) => row['span.status'] === 'ok')
    .map((row) => JSON.parse(row['gen_ai.tool.call.arguments']) as Ticket);
}

function cell(value: string | number) {
  return String(value).replaceAll('\\', '\\\\').replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ');
}

function printTable(headers: string[], rows: (string | number)[][]) {
  console.log(`| ${headers.join(' | ')} |`);
  console.log(`| ${headers.map(() => '---').join(' | ')} |`);
  for (const row of rows) console.log(`| ${row.map(cell).join(' | ')} |`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const options: Record<string, string> = {};
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 2) {
    if (!['--tickets', '--sentry', '--day', '--label'].includes(args[i]) || !args[i + 1] || args[i + 1].startsWith('--') || options[args[i]]) {
      throw new Error('Usage: node scripts/check-decisions.ts (--tickets <file> | --sentry <file>) [--day YYYY-MM-DD] [--label <text>]');
    }
    options[args[i]] = args[i + 1];
  }
  if (Boolean(options['--tickets']) === Boolean(options['--sentry'])) {
    throw new Error('Specify exactly one of --tickets or --sentry');
  }
  const day = options['--day'] ?? '2026-12-21';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T06:00:00Z`)) ||
      new Date(`${day}T06:00:00Z`).toISOString().slice(0, 10) !== day) throw new Error('Invalid day; expected YYYY-MM-DD');
  const load = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
  const input = load(options['--tickets'] ?? options['--sentry']);
  const tickets = options['--sentry'] ? sentryTickets(input) : input as Ticket[];
  const { summary, problems } = checkDecisions(load('data/shipments.json'), load('data/tracking.json'), tickets, day, options['--label']);
  printTable(
    ['Release', 'Shipments in data', 'Shipments with a ticket', 'Correct action', 'Wrong action', 'Express priority violations', 'Shipments with more than one ticket'],
    [[summary.label, summary.shipments, summary.withTicket, summary.correctAction, summary.wrongAction, summary.expressPriorityViolations, summary.multipleTickets]],
  );
  console.log();
  printTable(
    ['Shipment', 'Exception code', 'Service', 'Expected action', 'Ticket action(s)', 'Priority', 'Problem'],
    problems.map((p) => [p.shipment, p.exceptionCode, p.service, p.expectedAction, p.actions.join(', ') || '—', p.priorities.join(', ') || '—', p.problem]),
  );
}

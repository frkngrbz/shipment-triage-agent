import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type Lookup = { tool: string; arguments: unknown; output?: unknown; error?: string; error_type?: string };
type Ticket = { shipment_id: string; action: string; priority: string; reason: string; based_on?: Lookup[] };
type Message = { shipment_id: string; channel: string; language: string; text: string };
type Shipment = { shipment_id: string; exception_code: string };
type Summary = { day: string; release: string; runs: number; errors: number; input_tokens: number; output_tokens: number; total_ms: number };

const load = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const tickets: Ticket[] = load('outbox/tickets.json');
const messages: Message[] = load('outbox/messages.json');
const shipments: Shipment[] = load('data/shipments.json');
const runFiles = existsSync('runs')
  ? readdirSync('runs').filter((file) => file.endsWith('.json')).map((file) => join('runs', file))
    .filter((file) => statSync(file).isFile())
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs || a.localeCompare(b))
  : [];
const summary: Summary | undefined = runFiles.length ? load(runFiles[0]) : undefined;

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]!);
const shipmentById = new Map(shipments.map((shipment) => [shipment.shipment_id, shipment]));
const label = (value: string) => value.replaceAll('_', ' ').toLowerCase();
const actionCounts = new Map<string, number>();
for (const ticket of tickets) actionCounts.set(ticket.action, (actionCounts.get(ticket.action) ?? 0) + 1);
const priorities: Record<string, number> = { p1: 0, p2: 1, p3: 2 };
const sortedTickets = [...tickets].sort((a, b) => (priorities[a.priority] ?? 3) - (priorities[b.priority] ?? 3));
const day = summary?.day ?? process.env.TRIAGE_DAY ?? new Date().toISOString().slice(0, 10);

// One line per field, and one line per item of a list of records (tracking events), so a lookup reads at a glance.
const compact = (value: unknown): string => {
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return value.map((item) => JSON.stringify(item)).join('\n');
  return Object.entries(value).map(([key, field]) => Array.isArray(field) && field.some((item) => item && typeof item === 'object')
    ? `${key}:\n${field.map((item) => `  ${JSON.stringify(item)}`).join('\n')}`
    : `${key}: ${JSON.stringify(field)}`).join('\n');
};

// The lookups a ticket was based on (outboxes from 3.1.0 on), so the reviewer sees what the agent saw.
const basedOn = (ticket: Ticket) => {
  if (!ticket.based_on) return '';
  const items = ticket.based_on.map((lookup) => `<li><code>${escape(lookup.tool)} ${escape(JSON.stringify(lookup.arguments))}</code>${lookup.error
    ? ` <span class="lookup-error">${escape(lookup.error_type ?? 'error')}: ${escape(lookup.error)}</span>`
    : `<pre>${escape(compact(lookup.output))}</pre>`}</li>`).join('');
  return `
      <tr class="lookups"><td colspan="5"><details><summary>Based on ${escape(ticket.based_on.length)} lookup${ticket.based_on.length === 1 ? '' : 's'}</summary><ul>${items}</ul></details></td></tr>`;
};

const rows = sortedTickets.map((ticket) => {
  const drafts = messages.filter((message) => message.shipment_id === ticket.shipment_id);
  return `<tr>
        <td>${escape(ticket.shipment_id)}</td>
        <td>${escape(label(shipmentById.get(ticket.shipment_id)?.exception_code ?? 'Unknown'))}</td>
        <td>${escape(label(ticket.action))}</td>
        <td${ticket.priority === 'p1' ? ' class="p1"' : ''}>${escape(ticket.priority)}</td>
        <td>${escape(ticket.reason)}</td>
      </tr>${basedOn(ticket)}${drafts.map((draft) => `
      <tr class="draft"><td colspan="5"><div class="draft-label">Draft, not sent <span>${escape(draft.channel)} / ${escape(draft.language)}</span></div><div class="draft-text">${escape(draft.text)}</div></td></tr>`).join('')}`;
}).join('\n      ');

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Exception desk</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; color: #161616; background: #fff; font: 15px/1.45 system-ui, sans-serif; }
  main { max-width: 1440px; margin: 0 auto; padding: 48px 56px 64px; }
  header { border-top: 4px solid #1f4fd1; padding-top: 20px; }
  .eyebrow, th, .draft-label { letter-spacing: .01em; font-size: 13px; font-weight: 600; }
  .eyebrow { color: #1f4fd1; margin: 0 0 12px; }
  h1 { font-size: 48px; line-height: 1; letter-spacing: -.04em; margin: 0 0 24px; }
  .counts { display: flex; flex-wrap: wrap; gap: 8px 28px; border-top: 1px solid #161616; padding: 16px 0 24px; }
  .counts strong { font-size: 20px; margin-right: 5px; }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; text-align: left; }
  th { color: #555; border-bottom: 1px solid #161616; padding: 12px 16px 12px 0; }
  td { border-bottom: 1px solid #ddd; padding: 16px 16px 16px 0; vertical-align: top; overflow-wrap: anywhere; }
  tbody td:nth-child(-n+4) { white-space: nowrap; overflow-wrap: normal; }
  th:last-child, td:last-child { padding-right: 0; }
  .p1 { color: #b3261e; font-weight: 700; }
  .draft td { padding: 16px 24px; background: #f5f6f9; }
  .draft-label { color: #1f4fd1; margin-bottom: 8px; }
  .draft-label span { color: #555; margin-left: 12px; }
  .draft-text { white-space: pre-wrap; }
  .lookups td { padding: 8px 0 12px; }
  .lookups summary { cursor: pointer; color: #555; font-size: 13px; font-weight: 600; min-height: 24px; }
  .lookups ul { list-style: none; margin: 8px 0 0; padding: 0; }
  .lookups li { border-top: 1px solid #eee; padding: 8px 0; }
  .lookups pre { margin: 6px 0 0; font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .lookup-error { color: #b3261e; }
  footer { margin-top: 36px; border-top: 1px solid #161616; padding-top: 16px; color: #555; font-size: 13px; }
  @media (max-width: 700px) { main { padding: 24px; } h1 { font-size: 36px; } table { min-width: 750px; } }
</style>
</head>
<body>
<main>
  <header>
    <p class="eyebrow">${escape(day)}</p>
    <h1>Exception desk</h1>
    <div class="counts"><span><strong>${escape(shipments.length)}</strong> shipments</span><span><strong>${escape(tickets.length)}</strong> tickets</span>${[...actionCounts].map(([action, count]) => `<span><strong>${escape(count)}</strong> ${escape(label(action))}</span>`).join('')}<span><strong>${escape(messages.length)}</strong> drafts</span></div>
  </header>
  <div class="table-wrap"><table>
    <thead><tr><th>Shipment ID</th><th>Exception code</th><th>Action</th><th>Priority</th><th>Reason</th></tr></thead>
    <tbody>
      ${rows}
    </tbody>
  </table></div>
  ${summary ? `<footer>Release ${escape(summary.release)} · ${escape(summary.runs)} runs · ${escape(summary.errors)} failed runs · ${escape(summary.input_tokens)} input tokens · ${escape(summary.output_tokens)} output tokens · ${escape(summary.total_ms)} ms total</footer>` : ''}
</main>
</body>
</html>
`;
mkdirSync('demo', { recursive: true });
writeFileSync('demo/index.html', html);

// The exception desk's tools. They read the synthetic data in ./data and
// write tickets and message drafts to ./outbox. Nothing is sent anywhere.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { Type, type FunctionDeclaration } from '@google/genai';

const load = (f: string) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8'));
const shipments: any[] = load('shipments.json');
const tracking: Record<string, any[]> = load('tracking.json');
const customers: Record<string, any> = load('customers.json');

export const outbox = { tickets: [] as any[], messages: [] as any[] };
export function saveOutbox(dir = 'outbox') {
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/tickets.json`, JSON.stringify(outbox.tickets, null, 2));
  writeFileSync(`${dir}/messages.json`, JSON.stringify(outbox.messages, null, 2));
}

export const exceptionQueue = () => shipments.map((s) => s.shipment_id);

const ACTIONS = ['reschedule_delivery', 'contact_customer', 'return_to_sender', 'open_damage_claim', 'escalate_to_hub', 'hold'];

export const declarations: FunctionDeclaration[] = [
  { name: 'get_shipment', description: 'Shipment record: customer, district, service level, declared value, exception code.',
    parameters: { type: Type.OBJECT, properties: { shipment_id: { type: Type.STRING } }, required: ['shipment_id'] } },
  { name: 'get_tracking', description: 'Carrier tracking events for a shipment, oldest first.',
    parameters: { type: Type.OBJECT, properties: { shipment_id: { type: Type.STRING } }, required: ['shipment_id'] } },
  { name: 'get_customer', description: 'Contact preferences and recent exception history for a customer. Takes the customer_ref from get_shipment (looks like C-1234), not a shipment id.',
    parameters: { type: Type.OBJECT, properties: { customer_ref: { type: Type.STRING, description: 'Customer reference such as C-1234, from the get_shipment result.' } }, required: ['customer_ref'] } },
  { name: 'check_address', description: 'Address validation result for a shipment.',
    parameters: { type: Type.OBJECT, properties: { shipment_id: { type: Type.STRING } }, required: ['shipment_id'] } },
  { name: 'create_ticket', description: 'Record the decided next action for the shipment. Call exactly once per shipment.',
    parameters: { type: Type.OBJECT, properties: {
      shipment_id: { type: Type.STRING }, action: { type: Type.STRING, enum: ACTIONS },
      priority: { type: Type.STRING, enum: ['p1', 'p2', 'p3'] }, reason: { type: Type.STRING },
    }, required: ['shipment_id', 'action', 'priority', 'reason'] } },
  { name: 'draft_customer_message', description: 'Save a draft message to the customer for a human to review. Never sends.',
    parameters: { type: Type.OBJECT, properties: {
      shipment_id: { type: Type.STRING }, channel: { type: Type.STRING, enum: ['sms', 'email', 'phone_script'] },
      language: { type: Type.STRING, enum: ['tr', 'en'] }, text: { type: Type.STRING },
    }, required: ['shipment_id', 'channel', 'language', 'text'] } },
];

export class ToolError extends Error {
  type: string;
  constructor(type: string, msg: string) { super(msg); this.type = type; }
}

// v3.1: a ticket keeps the lookups it was based on. The person reviewing a draft
// at 08:00 is really reviewing these results, so they travel with the decision
// instead of living only on the tool spans in Sentry.
export const LOOKUP_TOOLS = ['get_shipment', 'get_tracking', 'get_customer', 'check_address'];
export type Lookup = { tool: string; arguments: unknown; output?: unknown; error?: string; error_type?: string };
export type ToolContext = { lookups: Lookup[] };
export type ToolResult = { output: unknown } | { error: string; type: string };

// Runs one tool call for an agent run. Lookups, failed ones included, are
// recorded in ctx.lookups exactly as the model saw them.
export function runTool(name: string, args: any, ctx: ToolContext): ToolResult {
  const record = (entry: Omit<Lookup, 'tool' | 'arguments'>) => {
    if (LOOKUP_TOOLS.includes(name)) ctx.lookups.push(structuredClone({ tool: name, arguments: args, ...entry }));
  };
  try {
    const handler = handlers[name];
    if (!handler) throw new ToolError('unknown_tool', `no tool named ${name}`);
    const output = handler(args, ctx);
    record({ output });
    return { output };
  } catch (e: any) {
    const type: string = e?.type ?? 'tool_error';
    record({ error: e.message, error_type: type });
    return { error: e.message, type };
  }
}

const findShipment = (id: string) => {
  const s = shipments.find((x) => x.shipment_id === id);
  if (!s) throw new ToolError('not_found', `no shipment ${id}`);
  return s;
};

export const handlers: Record<string, (a: any, ctx?: ToolContext) => unknown> = {
  get_shipment: ({ shipment_id }) => findShipment(shipment_id),
  // v2: the carrier payload carries device, GPS and raw-scan metadata on every
  // event. The decision needs status, reason, time and place only.
  get_tracking: ({ shipment_id }) => {
    findShipment(shipment_id);
    if (process.env.TRIAGE_FULL_TRACKING === '1') return { events: tracking[shipment_id] };
    return { events: tracking[shipment_id].map((e) => ({ status: e.status, reason: e.reason, at: e.at, facility: e.location.facility })) };
  },
  get_customer: ({ customer_ref }) => {
    const c = customers[customer_ref];
    if (!c && /^SHP-/.test(customer_ref)) throw new ToolError('wrong_id_kind', `${customer_ref} is a shipment id; call get_shipment and use its customer_ref`);
    if (!c) throw new ToolError('not_found', `no customer ${customer_ref}`);
    return c;
  },
  check_address: ({ shipment_id }) => {
    const s = findShipment(shipment_id);
    return s.address_validated
      ? { valid: true }
      : { valid: false, problem: 'building number not found on street', suggestion: 'confirm building number with customer' };
  },
  create_ticket: (a, ctx) => {
    findShipment(a.shipment_id);
    if (!ACTIONS.includes(a.action)) throw new ToolError('invalid_argument', `unknown action ${a.action}`);
    outbox.tickets.push({ ...a, created_at: new Date().toISOString(), based_on: structuredClone(ctx?.lookups ?? []) });
    return { ok: true, ticket_no: outbox.tickets.length };
  },
  draft_customer_message: (a) => {
    findShipment(a.shipment_id);
    outbox.messages.push({ ...a, status: 'draft' });
    return { ok: true, status: 'draft saved, not sent' };
  },
};

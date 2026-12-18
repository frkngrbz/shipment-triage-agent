import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, test } from 'node:test';
import { declarations, handlers, outbox, ToolError } from '../src/tools.ts';

const load = (file: string) => JSON.parse(readFileSync(new URL(`../data/${file}`, import.meta.url), 'utf8'));
const shipments = load('shipments.json');
const tracking = load('tracking.json');
const customers = load('customers.json');
const shipmentId = 'SHP-700037';
const customerRef = 'C-3790';

const resetOutbox = () => {
  outbox.tickets.length = 0;
  outbox.messages.length = 0;
};
beforeEach(resetOutbox);
afterEach(resetOutbox);

test('lookup tools return the requested records', () => {
  const shipment = shipments.find((s: { shipment_id: string }) => s.shipment_id === shipmentId);
  assert.ok(shipment);
  assert.ok(tracking[shipmentId]);
  assert.ok(customers[customerRef]);
  assert.deepEqual(handlers.get_shipment({ shipment_id: shipmentId }), shipment);
  assert.deepEqual(handlers.get_tracking({ shipment_id: shipmentId }), {
    events: tracking[shipmentId].map((e: any) => ({ status: e.status, reason: e.reason, at: e.at, facility: e.location.facility })),
  });
  assert.deepEqual(handlers.get_customer({ customer_ref: customerRef }), customers[customerRef]);
  assert.deepEqual(handlers.check_address({ shipment_id: shipmentId }), { valid: true });
});

for (const [name, args] of [
  ['get_shipment', { shipment_id: 'missing-shipment' }],
  ['get_tracking', { shipment_id: 'missing-shipment' }],
  ['get_customer', { customer_ref: 'missing-customer' }],
  ['check_address', { shipment_id: 'missing-shipment' }],
] as const) {
  test(`${name} rejects an unknown id`, () => {
    assert.throws(() => handlers[name](args), (error) => error instanceof ToolError && error.type === 'not_found');
  });
}

test('get_customer explains a shipment id passed as customer_ref', () => {
  assert.throws(() => handlers.get_customer({ customer_ref: shipmentId }), (error) => error instanceof ToolError && error.type === 'wrong_id_kind');
});

test('check_address reports an unvalidated address', () => {
  const shipment = shipments.find((s: { shipment_id: string }) => s.shipment_id === 'SHP-700185');
  assert.equal(shipment?.address_validated, false);
  assert.deepEqual(handlers.check_address({ shipment_id: shipment.shipment_id }), {
    valid: false,
    problem: 'building number not found on street',
    suggestion: 'confirm building number with customer',
  });
});

test('create_ticket rejects actions outside the allowed list', () => {
  assert.throws(
    () => handlers.create_ticket({ shipment_id: shipmentId, action: 'invalid', priority: 'p2', reason: 'test' }),
    (error) => error instanceof ToolError && error.type === 'invalid_argument',
  );
  assert.deepEqual(outbox.tickets, []);
});

test('create_ticket appends tickets for allowed actions', () => {
  const actions = ['reschedule_delivery', 'contact_customer', 'return_to_sender', 'open_damage_claim', 'escalate_to_hub', 'hold'];
  for (const [index, action] of actions.entries()) {
    const ticket = { shipment_id: shipmentId, action, priority: 'p2', reason: 'test' };
    assert.deepEqual(handlers.create_ticket(ticket), { ok: true, ticket_no: index + 1 });
    const { created_at, ...stored } = outbox.tickets[index];
    assert.deepEqual(stored, ticket);
    assert.equal(new Date(created_at).toISOString(), created_at);
  }
  assert.equal(outbox.tickets.length, actions.length);
  assert.deepEqual(outbox.messages, []);
});

test('draft_customer_message saves a draft without sending it', (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('A draft must not be sent');
  });
  const message = { shipment_id: shipmentId, channel: 'sms', language: 'en', text: 'Please contact us.' };
  assert.deepEqual(handlers.draft_customer_message(message), { ok: true, status: 'draft saved, not sent' });
  assert.deepEqual(outbox.messages, [{ ...message, status: 'draft' }]);
  assert.deepEqual(outbox.tickets, []);
  assert.equal(fetch.mock.callCount(), 0);
});

test('declarations contain exactly one entry per handler', () => {
  const names = declarations.map((declaration) => declaration.name);
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(names.sort(), Object.keys(handlers).sort());
});

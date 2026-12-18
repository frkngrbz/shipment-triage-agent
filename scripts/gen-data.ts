// Synthetic shipments with delivery exceptions, in the shape a carrier
// tracking API returns them. Everything is invented: no real customers,
// addresses, carriers or company data.
import { mkdirSync, writeFileSync } from 'node:fs';

let seed = 20261221;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];
const districts = ['Kadikoy', 'Uskudar', 'Atasehir', 'Maltepe', 'Kartal', 'Pendik', 'Umraniye', 'Besiktas'];
const hubs = ['HUB-ANATOLIA-1', 'HUB-ANATOLIA-2', 'HUB-EUROPE-1'];

type Scenario = { code: string; events: string[]; address_ok: boolean };
const scenarios: Scenario[] = [
  { code: 'DELIVERY_ATTEMPT_FAILED', events: ['picked_up', 'arrived_hub', 'out_for_delivery', 'attempt_failed:recipient_absent'], address_ok: true },
  { code: 'DELIVERY_ATTEMPT_FAILED', events: ['picked_up', 'arrived_hub', 'out_for_delivery', 'attempt_failed:recipient_absent', 'out_for_delivery', 'attempt_failed:recipient_absent'], address_ok: true },
  { code: 'ADDRESS_PROBLEM', events: ['picked_up', 'arrived_hub', 'out_for_delivery', 'attempt_failed:address_not_found'], address_ok: false },
  { code: 'DAMAGED', events: ['picked_up', 'arrived_hub', 'damage_reported:outer_box_crushed'], address_ok: true },
  { code: 'STUCK_AT_HUB', events: ['picked_up', 'arrived_hub'], address_ok: true },
  { code: 'REFUSED', events: ['picked_up', 'arrived_hub', 'out_for_delivery', 'attempt_failed:refused_by_recipient'], address_ok: true },
];

const shipments = [];
const tracking: Record<string, unknown[]> = {};
const customers: Record<string, unknown> = {};
for (let i = 1; i <= 24; i++) {
  const id = `SHP-${String(700000 + i * 37)}`;
  const sc = pick(scenarios);
  const customer_ref = `C-${1000 + Math.floor(rand() * 9000)}`;
  const createdDay = 14 + Math.floor(rand() * 4);
  shipments.push({
    shipment_id: id, customer_ref, district: pick(districts), service: rand() < 0.2 ? 'express' : 'standard',
    declared_value_try: Math.round(200 + rand() * 9000), parcels: 1 + Math.floor(rand() * 3),
    created_at: `2026-12-${createdDay}T09:00:00+03:00`, exception_code: sc.code, address_validated: sc.address_ok,
  });
  let t = Date.parse(`2026-12-${createdDay}T10:00:00+03:00`);
  tracking[id] = sc.events.map((e, k) => {
    t += (3 + Math.floor(rand() * 20)) * 3600_000;
    const [status, reason] = e.split(':');
    // Carrier payloads are verbose: device, geo and raw-scan metadata on every event.
    return {
      event_id: `EV-${id}-${k}`, status, reason: reason ?? null, at: new Date(t).toISOString(),
      location: { facility: pick(hubs), district: pick(districts), lat: 40.9 + rand() / 10, lon: 29.0 + rand() / 5 },
      device: { scanner_id: `SCN-${Math.floor(rand() * 9999)}`, firmware: '4.18.2', battery_pct: Math.floor(rand() * 100) },
      raw_scan: { barcode: `${id}-${k}`, symbology: 'CODE128', read_ms: Math.floor(rand() * 300), retries: Math.floor(rand() * 3) },
      courier: { courier_id: `CR-${Math.floor(rand() * 500)}`, route_id: `RT-${Math.floor(rand() * 90)}` },
    };
  });
  customers[customer_ref] = {
    customer_ref, preferred_channel: pick(['sms', 'sms', 'email', 'phone']),
    quiet_hours: pick(['21:00-09:00', '22:00-08:00', null]), language: pick(['tr', 'tr', 'en']),
    previous_exceptions_90d: Math.floor(rand() * 4),
  };
}
mkdirSync('data', { recursive: true });
writeFileSync('data/shipments.json', JSON.stringify(shipments, null, 2));
writeFileSync('data/tracking.json', JSON.stringify(tracking, null, 2));
writeFileSync('data/customers.json', JSON.stringify(customers, null, 2));
console.log(`wrote ${shipments.length} shipments`);

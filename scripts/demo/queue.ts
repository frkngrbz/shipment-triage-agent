// Prints the morning's exception queue by exception code. Used in the demo video.
import { readFileSync } from 'node:fs';

const shipments: any[] = JSON.parse(readFileSync('data/shipments.json', 'utf8'));
const byCode = new Map<string, string[]>();
for (const s of shipments) byCode.set(s.exception_code, [...(byCode.get(s.exception_code) ?? []), s.shipment_id + (s.service === 'express' ? '*' : '')]);
console.log(`${shipments.length} exceptions this morning (* express)\n`);
for (const [code, ids] of byCode) console.log(`${code.padEnd(24)} ${String(ids.length).padStart(2)}  ${ids.join(' ')}`);

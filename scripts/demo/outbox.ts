// Prints the outbox as a person would read it: one block per shipment with
// its ticket and, if there is one, the customer draft. Used in the demo video.
import { readFileSync } from 'node:fs';

const dir = process.argv[2] ?? 'outbox';
const tickets: any[] = JSON.parse(readFileSync(`${dir}/tickets.json`, 'utf8'));
const messages: any[] = JSON.parse(readFileSync(`${dir}/messages.json`, 'utf8'));
const wrap = (text: string, width = 100, indent = '    ') =>
  text.split(' ').reduce<string[]>((lines, word) => {
    const last = lines[lines.length - 1];
    if (last !== undefined && (last + ' ' + word).length <= width) lines[lines.length - 1] = last + ' ' + word;
    else lines.push(word);
    return lines;
  }, []).map((l) => indent + l).join('\n');

for (const t of tickets) {
  console.log(`${t.shipment_id}  ticket: ${t.action}, ${t.priority}`);
  console.log(wrap(t.reason));
  // From 3.1.0 a ticket carries the lookups it was based on.
  if (t.based_on) {
    console.log(`  based on ${t.based_on.length} lookups:`);
    for (const l of t.based_on)
      console.log(`    ${l.tool} ${JSON.stringify(l.arguments)} -> ${l.error ? `${l.error_type}: ${l.error}` : JSON.stringify(l.output).slice(0, 90)}`);
  }
  for (const m of messages.filter((m) => m.shipment_id === t.shipment_id)) {
    console.log(`  draft for the customer (${m.channel}, ${m.language}), not sent:`);
    console.log(wrap(m.text));
  }
  console.log();
}

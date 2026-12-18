// One agent run triages one shipment exception. The model call is traced by
// Sentry's Google Gen AI integration; the agent and tool spans are added here.
import * as Sentry from '@sentry/node';
import { GoogleGenAI, type Content } from '@google/genai';
import { declarations, handlers, ToolError } from './tools.ts';

export const AGENT = 'exception-desk';
const MODEL = process.env.TRIAGE_MODEL ?? 'gemini-3.5-flash-lite';
const MAX_STEPS = Number(process.env.TRIAGE_MAX_STEPS ?? 12);
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY ?? 'injected-by-proxy' });

// v2: the free tier allows 15 requests per minute per model. v1 fired calls as
// fast as it could and most runs died on HTTP 429. Pace calls, and when a 429
// still happens, wait for the retry delay the API returns.
// v3: the free tier also allows 500 requests per day. A 429 for that quota says
// "retry in 19h13m54s", so retrying inside a run only burns time. Stop instead.
const MIN_GAP_MS = Number(process.env.TRIAGE_MIN_GAP_MS ?? 4200);
const MAX_RETRIES = 3;
const MAX_WAIT_S = 120;
// Decides whether a failed model call is worth retrying, and after how long.
export function retryDecision(status: number | undefined, message: string, attempt: number):
  { retry: true; waitMs: number } | { retry: false; type?: string } {
  if (status !== 429 && status !== 503) return { retry: false };
  const hint = /retry in (?:(\d+)h)?(?:(\d+)m)?([\d.]+)s/i.exec(message);
  const hintedS = hint ? Number(hint[1] ?? 0) * 3600 + Number(hint[2] ?? 0) * 60 + Number(hint[3]) : undefined;
  if (status === 429 && (/per ?day/i.test(message) || (hintedS ?? 0) > MAX_WAIT_S)) return { retry: false, type: 'quota_exhausted' };
  if (attempt >= MAX_RETRIES) return { retry: false };
  return { retry: true, waitMs: Math.ceil((hintedS ?? (status === 503 ? 10 * (attempt + 1) : 30)) * 1000) };
}
let nextSlot = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function paced<T>(call: () => Promise<T>, onRetry: (n: number, waitMs: number) => void): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const wait = Math.max(0, nextSlot - Date.now());
    nextSlot = Math.max(nextSlot, Date.now()) + MIN_GAP_MS;
    if (wait) await sleep(wait);
    try {
      return await call();
    } catch (e: any) {
      // v3: v2's traces showed a 503 "high demand" ending a run; treat it like a 429.
      const d = retryDecision(e?.status, String(e?.message ?? ''), attempt);
      if (!d.retry) {
        if (d.type) e.type = d.type;
        throw e;
      }
      const waitMs = d.waitMs;
      onRetry(attempt + 1, waitMs);
      nextSlot = Date.now() + waitMs;
    }
  }
}

const SYSTEM = `You are the morning exception desk for a last-mile delivery operation.
For the shipment you are given, look up what you need, decide one next action, and record it with create_ticket.
If the customer needs to hear from us, save a short draft with draft_customer_message in the customer's language and preferred channel.
Rules: damaged goods get open_damage_claim; one failed attempt gets reschedule_delivery; two or more failed attempts get contact_customer before any third attempt;
address problems get contact_customer; refused parcels get return_to_sender; parcels with no movement for 48h get escalate_to_hub.
Express service is at least p2. Finish with one sentence saying what you decided and why.`;

export type RunStats = { shipment_id: string; steps: number; tool_calls: Record<string, number>; input_tokens: number; output_tokens: number; ms: number; final: string; retries: number; error?: string; error_type?: string };

export async function triage(shipment_id: string): Promise<RunStats> {
  const stats: RunStats = { shipment_id, steps: 0, tool_calls: {}, input_tokens: 0, output_tokens: 0, ms: 0, final: '', retries: 0 };
  const t0 = Date.now();
  return Sentry.startSpan({
    op: 'gen_ai.invoke_agent', name: `invoke_agent ${AGENT}`,
    attributes: { 'gen_ai.operation.name': 'invoke_agent', 'gen_ai.agent.name': AGENT, 'gen_ai.request.model': MODEL, 'shipment.id': shipment_id },
  }, async (agentSpan) => {
    const contents: Content[] = [{ role: 'user', parts: [{ text: `Triage shipment ${shipment_id}.` }] }];
    try {
      while (stats.steps < MAX_STEPS) {
        stats.steps++;
        const res = await paced(() => ai.models.generateContent({
          model: MODEL, contents,
          config: { systemInstruction: SYSTEM, tools: [{ functionDeclarations: declarations }], temperature: 0.2 },
        }), (n, waitMs) => { stats.retries++; agentSpan.setAttribute('agent.rate_limit_retries', stats.retries); console.log(`  rate/availability error on ${shipment_id}, retry ${n} in ${waitMs}ms`); });
        stats.input_tokens += res.usageMetadata?.promptTokenCount ?? 0;
        stats.output_tokens += (res.usageMetadata?.candidatesTokenCount ?? 0) + (res.usageMetadata?.thoughtsTokenCount ?? 0);
        const calls = res.functionCalls ?? [];
        contents.push(res.candidates?.[0]?.content ?? { role: 'model', parts: [] });
        if (!calls.length) { stats.final = res.text ?? ''; break; }
        const parts = [];
        for (const call of calls) {
          const name = call.name ?? 'unknown';
          stats.tool_calls[name] = (stats.tool_calls[name] ?? 0) + 1;
          const response = await Sentry.startSpan({
            op: 'gen_ai.execute_tool', name: `execute_tool ${name}`,
            attributes: { 'gen_ai.operation.name': 'execute_tool', 'gen_ai.tool.name': name, 'gen_ai.agent.name': AGENT,
              'gen_ai.tool.call.arguments': JSON.stringify(call.args ?? {}) },
          }, (span) => {
            try {
              const handler = handlers[name];
              if (!handler) throw new ToolError('unknown_tool', `no tool named ${name}`);
              const out = handler(call.args ?? {});
              span.setAttribute('gen_ai.tool.call.result', JSON.stringify(out));
              return { output: out };
            } catch (e: any) {
              span.setStatus({ code: 2, message: e.message });
              span.setAttribute('error.type', e.type ?? 'tool_error');
              return { error: e.message };
            }
          });
          parts.push({ functionResponse: { id: call.id, name, response } });
        }
        contents.push({ role: 'user', parts });
      }
      if (!stats.final) { stats.error = 'max_steps'; agentSpan.setStatus({ code: 2, message: 'max steps reached' }); }
    } catch (e: any) {
      stats.error = e.message;
      stats.error_type = e.type;
      agentSpan.setStatus({ code: 2, message: e.message });
      if (e.type) agentSpan.setAttribute('error.type', e.type);
      Sentry.captureException(e);
    }
    stats.ms = Date.now() - t0;
    agentSpan.setAttributes({ 'gen_ai.usage.input_tokens': stats.input_tokens, 'gen_ai.usage.output_tokens': stats.output_tokens, 'agent.steps': stats.steps });
    return stats;
  });
}

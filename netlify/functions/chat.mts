/**
 * Site chat: answers visitor questions with Grok, grounded only in the AGIT
 * collection. The browser never sees the key, and nothing the browser sends
 * can change the model, prompt, tools or limits. The model can only search
 * the public collection and reply with text.
 */

import type { Config, Context } from '@netlify/functions';
import { SYSTEM_PROMPT } from '../lib/chat-prompt.mjs';
import { isAllowedOrigin } from '../lib/origin.mjs';
import { validateBody, redact, extractText, cleanReply } from '../lib/chat-core.mjs';

const XAI_RESPONSES_URL = 'https://api.x.ai/v1/responses';
const UPSTREAM_TIMEOUT_MS = 25000;
const SCOPE_REPLY =
  "I'm the AGIT site assistant. I can help with business technology questions and quotes. What are you working on: internet, phones, security, AI or a bill review?";
const FALLBACK =
  "Sorry, I can't answer right now. The quickest path is a quick quote at /quote, or call (786) 957-3602.";

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export default async (req: Request, context: Context) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!isAllowedOrigin(req, context)) return json({ error: 'Forbidden' }, 403);

  const apiKey = process.env.XAI_CHAT_API_KEY;
  const collectionId = process.env.XAI_COLLECTION_ID;
  const model = process.env.XAI_CHAT_MODEL;
  if (process.env.CHAT_ENABLED !== 'true' || !apiKey || !collectionId || !model) {
    return json({ error: 'offline' }, 503);
  }

  const type = req.headers.get('content-type') || '';
  if (!type.toLowerCase().includes('application/json')) return json({ error: 'Bad request.' }, 400);

  const parsed = validateBody(await req.text());
  if ('error' in parsed) return json({ error: parsed.error }, 400);
  const messages = parsed.messages.map((m: { role: string; content: string }) => ({
    role: m.role,
    content: redact(m.content),
  }));

  const started = Date.now();
  let upstream: Response;
  try {
    upstream = await fetch(XAI_RESPONSES_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        input: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages],
        tools: [{ type: 'file_search', vector_store_ids: [collectionId], max_num_results: 4 }],
        reasoning: { effort: 'low' },
        max_output_tokens: 900,
      }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    console.log(JSON.stringify({ fn: 'chat', status: 'upstream_unreachable', ms: Date.now() - started }));
    return json({ reply: FALLBACK, fallback: true }, 502);
  }

  if (!upstream.ok) {
    // Log the provider's short error reason (never the visitor's messages) so setup problems can be fixed.
    let reason = '';
    try {
      const raw = await upstream.text();
      let e: any = raw;
      try { e = JSON.parse(raw); } catch {}
      reason = String((e && (e.error?.message || e.error || e.message || e.code)) || raw).slice(0, 300);
    } catch {}
    console.log(JSON.stringify({ fn: 'chat', status: upstream.status, ms: Date.now() - started, reason }));
    // The provider's own safety filter refused (for example a prompt-injection attempt): answer in scope.
    if (upstream.status === 403 && /can't help with that/i.test(reason)) {
      return json({ reply: SCOPE_REPLY });
    }
    return json({ reply: FALLBACK, fallback: true }, 502);
  }

  let data: any;
  try {
    data = await upstream.json();
  } catch {
    return json({ reply: FALLBACK, fallback: true }, 502);
  }

  const reply = cleanReply(extractText(data));
  const usage = data && data.usage ? data.usage : {};
  console.log(
    JSON.stringify({
      fn: 'chat',
      status: 200,
      ms: Date.now() - started,
      turns: messages.length,
      in_tokens: usage.input_tokens ?? null,
      out_tokens: usage.output_tokens ?? null,
    }),
  );
  if (!reply) return json({ reply: FALLBACK, fallback: true }, 502);
  return json({ reply });
};

export const config: Config = {
  path: '/api/chat',
  rateLimit: { windowLimit: 12, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};

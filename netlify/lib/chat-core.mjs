// Pure helpers for the site chat function: request validation, redaction and
// cleanup of the model's reply. No network access here.

export const LIMITS = {
  maxBodyBytes: 20000,
  maxTurns: 16,
  maxUserChars: 800,
  maxAssistantChars: 1500,
  maxReplyChars: 1500,
};

/** Returns { messages } or { error } (a short, visitor-safe message). */
export function validateBody(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return { error: 'Empty request.' };
  if (new TextEncoder().encode(raw).length > LIMITS.maxBodyBytes) return { error: 'That message is too long.' };
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return { error: 'Bad request.' };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Bad request.' };
  // Only "messages" is read. Any other field (model, tools, instructions...) is rejected
  // outright so a tampered request never reaches the model.
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'messages') return { error: 'Bad request.' };
  const list = body.messages;
  if (!Array.isArray(list) || list.length < 1 || list.length > LIMITS.maxTurns) {
    return { error: 'This chat is at its limit. The quickest path now is a quick quote or a call.' };
  }
  const messages = [];
  for (const m of list) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) return { error: 'Bad request.' };
    const mk = Object.keys(m);
    if (mk.length !== 2 || !mk.includes('role') || !mk.includes('content')) return { error: 'Bad request.' };
    if (m.role !== 'user' && m.role !== 'assistant') return { error: 'Bad request.' };
    if (typeof m.content !== 'string') return { error: 'Bad request.' };
    const content = m.content.trim();
    const max = m.role === 'user' ? LIMITS.maxUserChars : LIMITS.maxAssistantChars;
    if (content.length < 1 || content.length > max) return { error: 'Please keep messages under 800 characters.' };
    messages.push({ role: m.role, content });
  }
  if (messages[messages.length - 1].role !== 'user') return { error: 'Bad request.' };
  return { messages };
}

/** Removes card-length digit runs and SSN-style numbers before anything leaves the site. */
export function redact(text) {
  return text
    .replace(/\b(?:\d[ -]?){12,18}\d\b/g, '[number removed]')
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[number removed]');
}

/** Pulls the assistant's text out of a Responses API payload. */
export function extractText(data) {
  // Use the last assistant message only. Earlier messages can be the model
  // narrating a search ("I'll check what AGIT offers...") before the answer.
  const output = data && Array.isArray(data.output) ? data.output : [];
  for (let i = output.length - 1; i >= 0; i--) {
    const item = output[i];
    if (item && item.type === 'message' && Array.isArray(item.content)) {
      const parts = [];
      for (const c of item.content) {
        if (c && (c.type === 'output_text' || c.type === 'text') && typeof c.text === 'string') parts.push(c.text);
      }
      const text = parts.join('\n').trim();
      if (text) return text;
    }
  }
  return data && typeof data.output_text === 'string' ? data.output_text.trim() : '';
}

/** Plain text only: no citation markers, internal URIs, markdown or em dashes. */
export function cleanReply(text) {
  return String(text || '')
    .replace(/collections:\/\/\S+/g, '')
    .replace(/【[^】]*】/g, '')
    .replace(/\[\[?\d+\]?\]\([^)]*\)/g, '')
    .replace(/\[(\d+)\]/g, '')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1 ($2)')
    .replace(/\*\*|__/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\s*—\s*/g, ', ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/ {2,}/g, ' ')
    .replace(/ ([,.;:!?])/g, '$1')
    .trim()
    .slice(0, LIMITS.maxReplyChars);
}

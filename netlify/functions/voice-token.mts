/**
 * Mints a short-lived xAI ephemeral client secret for the browser voice agent.
 * The browser never holds XAI_API_KEY; this endpoint is the only place it is read.
 */

import type { Config } from '@netlify/functions';

const XAI_CLIENT_SECRETS_URL = 'https://api.x.ai/v1/realtime/client_secrets';
const TOKEN_TTL_SECONDS = 300;

function extractToken(payload: unknown): string | null {
  if (typeof payload === 'string') return payload;
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, any>;
  const candidates = [
    obj.value,
    obj.token,
    obj.secret,
    obj.client_secret,
    obj.client_secret?.value,
    obj.client_secret?.secret,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.length > 0) return candidate;
  }
  return null;
}

function extractExpiry(payload: unknown): number | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, any>;
  const raw = obj.expires_at ?? obj.client_secret?.expires_at;
  return typeof raw === 'number' ? raw : null;
}

function isAllowedOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    const selfHost = new URL(req.url).host;
    if (originHost === selfHost) return true;
    return originHost.endsWith('.netlify.app');
  } catch {
    return false;
  }
}

export default async (req: Request) => {
  if (req.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }
  if (!isAllowedOrigin(req)) {
    return Response.json({ error: 'Forbidden' }, { status: 403 });
  }
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) {
    console.error('voice-token: XAI_API_KEY is not configured');
    return Response.json(
      { error: 'not_configured', message: 'The voice agent is not configured yet. Set the XAI_API_KEY environment variable.' },
      { status: 503 },
    );
  }
  let upstream: Response;
  try {
    upstream = await fetch(XAI_CLIENT_SECRETS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ expires_after: { seconds: TOKEN_TTL_SECONDS } }),
    });
  } catch (err) {
    console.error('voice-token: could not reach xAI', err);
    return Response.json({ error: 'upstream_unreachable', message: 'Could not reach the voice service.' }, { status: 502 });
  }
  const rawBody = await upstream.text();
  if (!upstream.ok) {
    console.error(`voice-token: xAI responded ${upstream.status}: ${rawBody}`);
    return Response.json({ error: 'upstream_error', message: 'The voice service rejected the request.' }, { status: 502 });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    console.error('voice-token: xAI returned a non-JSON body');
    return Response.json({ error: 'bad_upstream_response', message: 'Unexpected response from the voice service.' }, { status: 502 });
  }
  const token = extractToken(parsed);
  if (!token) {
    console.error('voice-token: no token field found in xAI response');
    return Response.json({ error: 'bad_upstream_response', message: 'Unexpected response from the voice service.' }, { status: 502 });
  }
  return Response.json(
    { token, expires_at: extractExpiry(parsed), ttl_seconds: TOKEN_TTL_SECONDS },
    { headers: { 'Cache-Control': 'no-store' } },
  );
};

export const config: Config = {
  path: '/api/voice-token',
};

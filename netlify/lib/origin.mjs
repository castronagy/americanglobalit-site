// Shared origin check for the site's functions. A request must come from a
// browser page on this site: the production domains, or this Netlify
// project's own preview and branch URLs. Requests with no Origin header
// (scripts, curl) are refused.

const SITE_HOSTS = new Set(['www.americanglobalit.com', 'americanglobalit.com']);
const PROJECT_HOST = /^(?:[a-z0-9-]+--)?imaginative-concha-d61b7e\.netlify\.app$/;

export function isAllowedOrigin(req, context) {
  const origin = req.headers.get('origin');
  if (!origin) return false;
  let host;
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:' && url.hostname !== 'localhost') return false;
    host = url.host;
  } catch {
    return false;
  }
  if (SITE_HOSTS.has(host) || PROJECT_HOST.test(host)) return true;
  // Local `netlify dev` only.
  const isDev = context && context.deploy && context.deploy.context === 'dev';
  return Boolean(isDev && /^localhost(:\d+)?$/.test(host));
}

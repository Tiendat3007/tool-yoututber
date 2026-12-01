const ORIMISE_PROXY_URL = 'http://localhost:3001/api/orimise-proxy';

export function resolveOrimiseEndpoint(baseUrl = 'https://api.orimise.com/v1') {
  const clean = (baseUrl || 'https://api.orimise.com/v1').trim().replace(/\/+$/, '');
  return clean.endsWith('/chat/completions') ? clean : `${clean}/chat/completions`;
}

/**
 * Route Orimise API requests through the local Express proxy to bypass
 * browser CORS preflight blocks (403 Forbidden on OPTIONS from api.orimise.com).
 * Falls back to direct fetch if the local backend is offline.
 */
export async function fetchOrimise(targetUrl, options = {}) {
  let parsedBody;
  if (typeof options.body === 'string') {
    try {
      parsedBody = JSON.parse(options.body);
    } catch {
      parsedBody = options.body;
    }
  } else {
    parsedBody = options.body;
  }

  try {
    return await fetch(ORIMISE_PROXY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUrl,
        method: options.method || 'POST',
        headers: options.headers || {},
        body: parsedBody
      })
    });
  } catch {
    return await fetch(targetUrl, options);
  }
}

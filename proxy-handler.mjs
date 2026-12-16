const DEFAULT_BASE_URL = 'http://localhost:20128/v1';

/**
 * Normalize and validate a 9Router base URL.
 * Accepts e.g. `http://localhost:20128` or `http://localhost:20128/v1`.
 */
export function normalizeBaseUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('API Base URL cannot be empty.');
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid Base URL: "${trimmed}"`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Base URL must use http:// or https://.');
  }

  const pathname = parsed.pathname.replace(/\/+$/, '');
  parsed.pathname = pathname === '' || pathname === '/' ? '/v1' : pathname;
  parsed.search = '';
  parsed.hash = '';

  return parsed.toString().replace(/\/+$/, '');
}

function sendJson(res, statusCode, data) {
  if (res.writableEnded) return;
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request payload is too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Request body must be valid JSON.'));
      }
    });

    req.on('error', (err) => {
      reject(err);
    });
  });
}

function extractErrorMessage(bodyText, fallbackStatus) {
  if (!bodyText) {
    return `API endpoint returned HTTP status ${fallbackStatus}.`;
  }
  try {
    const parsed = JSON.parse(bodyText);
    if (typeof parsed?.error === 'string') return parsed.error;
    if (typeof parsed?.error?.message === 'string') return parsed.error.message;
    if (typeof parsed?.message === 'string') return parsed.message;
    if (typeof parsed?.detail === 'string') return parsed.detail;
  } catch {
    // Plain text response
  }
  return bodyText.slice(0, 500);
}

function extractModels(payload) {
  let rawList = [];
  if (Array.isArray(payload?.data)) {
    rawList = payload.data;
  } else if (Array.isArray(payload?.models)) {
    rawList = payload.models;
  } else if (Array.isArray(payload)) {
    rawList = payload;
  }

  const seen = new Set();
  const models = [];

  for (const item of rawList) {
    const id = typeof item === 'string' ? item : item?.id || item?.name;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push({
      id: String(id),
      owned_by: typeof item === 'object' && item ? item.owned_by || item.provider || '' : '',
      object: typeof item === 'object' && item ? item.object || 'model' : 'model',
    });
  }

  models.sort((a, b) => a.id.localeCompare(b.id));
  return models;
}

function buildAuthHeaders(apiKey) {
  const headers = {};
  const trimmedKey = String(apiKey ?? '').trim();
  if (trimmedKey) {
    headers.Authorization = `Bearer ${trimmedKey}`;
  }
  return headers;
}

/**
 * Create a Node HTTP/Connect middleware that proxies `/api/*` requests to 9Router.
 */
export function createProxyMiddleware(defaults = {}) {
  const defaultBaseUrl = defaults.baseUrl || process.env.NINEROUTER_URL || DEFAULT_BASE_URL;
  const defaultApiKey = defaults.apiKey ?? process.env.NINEROUTER_API_KEY ?? '9router';

  return async function nineRouterProxyMiddleware(req, res, next) {
    const requestUrl = req.url || '/';
    const pathname = requestUrl.split('?')[0];

    if (!pathname.startsWith('/api/')) {
      if (typeof next === 'function') {
        next();
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, {
        status: 'ok',
        defaultBaseUrl,
        hasEnvApiKey: Boolean(process.env.NINEROUTER_API_KEY),
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/models') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
        return;
      }

      let normalized;
      try {
        normalized = normalizeBaseUrl(body.baseUrl || defaultBaseUrl);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
        return;
      }

      const effectiveKey = body.apiKey !== undefined ? body.apiKey : defaultApiKey;
      const controller = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) controller.abort();
      });

      const startedAt = Date.now();
      try {
        const upstreamRes = await fetch(`${normalized}/models`, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            ...buildAuthHeaders(effectiveKey),
          },
          signal: controller.signal,
        });

        const latencyMs = Date.now() - startedAt;
        const text = await upstreamRes.text();

        if (!upstreamRes.ok) {
          sendJson(res, upstreamRes.status, {
            ok: false,
            baseUrl: normalized,
            latencyMs,
            error: extractErrorMessage(text, upstreamRes.status),
          });
          return;
        }

        let parsed;
        try {
          parsed = text ? JSON.parse(text) : {};
        } catch {
          sendJson(res, 502, {
            ok: false,
            baseUrl: normalized,
            latencyMs,
            error: 'Invalid JSON response from /models endpoint.',
          });
          return;
        }

        const models = extractModels(parsed);
        sendJson(res, 200, {
          ok: true,
          baseUrl: normalized,
          latencyMs,
          models,
        });
      } catch (err) {
        if (err?.name === 'AbortError') return;
        sendJson(res, 502, {
          ok: false,
          baseUrl: normalized,
          error: `Failed to connect to API endpoint at ${normalized}. Make sure the service is running (${err?.message || 'connection error'}).`,
        });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/chat') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
        return;
      }

      let normalized;
      try {
        normalized = normalizeBaseUrl(body.baseUrl || defaultBaseUrl);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
        return;
      }

      const payload = body.payload;
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        sendJson(res, 400, { ok: false, error: 'Invalid chat completions payload.' });
        return;
      }

      const effectiveKey = body.apiKey !== undefined ? body.apiKey : defaultApiKey;
      const controller = new AbortController();
      // Abort upstream request only when response closes prematurely (e.g. user clicked Stop),
      // NOT on req.close which fires as soon as request body finishes arriving.
      res.on('close', () => {
        if (!res.writableEnded) controller.abort();
      });

      let upstreamRes;
      try {
        upstreamRes = await fetch(`${normalized}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream, application/json',
            ...buildAuthHeaders(effectiveKey),
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
      } catch (err) {
        if (err?.name === 'AbortError') return;
        sendJson(res, 502, {
          error: {
            message: `Failed to connect to API endpoint at ${normalized}. Make sure the service is running (${err?.message || 'connection error'}).`,
          },
        });
        return;
      }

      const contentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
      const isStreamResponse = Boolean(payload.stream) && upstreamRes.ok && contentType.includes('text/event-stream');

      if (isStreamResponse && upstreamRes.body) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.flushHeaders?.();

        const reader = upstreamRes.body.getReader();
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value && !res.writableEnded) {
              res.write(value);
            }
          }
        } catch (err) {
          if (err?.name !== 'AbortError' && !res.writableEnded) {
            const errPayload = JSON.stringify({ error: { message: err?.message || 'Stream interrupted.' } });
            res.write(`data: ${errPayload}\n\n`);
          }
        } finally {
          if (!res.writableEnded) {
            res.end();
          }
        }
        return;
      }

      try {
        const text = await upstreamRes.text();
        if (!text) {
          sendJson(res, upstreamRes.status, {
            error: { message: `Empty response from API endpoint (HTTP ${upstreamRes.status}).` },
          });
          return;
        }

        try {
          const parsed = JSON.parse(text);
          sendJson(res, upstreamRes.status, parsed);
        } catch {
          sendJson(res, upstreamRes.ok ? 502 : upstreamRes.status, {
            error: { message: extractErrorMessage(text, upstreamRes.status) },
          });
        }
      } catch (err) {
        if (err?.name === 'AbortError') return;
        sendJson(res, 502, {
          error: { message: `Failed to read API response: ${err?.message || 'unknown error'}` },
        });
      }
      return;
    }

    sendJson(res, 404, { error: `API endpoint not found: ${req.method} ${pathname}` });
  };
}

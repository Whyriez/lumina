const DEFAULT_BASE_URL = 'http://localhost:20128/v1';
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const SSE_INACTIVITY_TIMEOUT_MS = 90000;

export function normalizeBaseUrl(rawUrl) {
  const trimmed = String(rawUrl || DEFAULT_BASE_URL).trim();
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

function buildAuthHeaders(apiKey) {
  const headers = {};
  const trimmed = String(apiKey ?? '').trim();
  if (trimmed) {
    headers.Authorization = `Bearer ${trimmed}`;
  }
  return headers;
}

function extractErrorMessage(bodyText, fallbackStatus) {
  if (!bodyText) return `API endpoint returned HTTP ${fallbackStatus}.`;
  try {
    const parsed = JSON.parse(bodyText);
    if (typeof parsed?.error === 'string') return parsed.error;
    if (typeof parsed?.error?.message === 'string') return parsed.error.message;
    if (typeof parsed?.message === 'string') return parsed.message;
    if (typeof parsed?.detail === 'string') return parsed.detail;
  } catch {
    // Plain text error body
  }
  return bodyText.slice(0, 500);
}

function extractModels(payload) {
  let rawList = [];
  if (Array.isArray(payload?.data)) rawList = payload.data;
  else if (Array.isArray(payload?.models)) rawList = payload.models;
  else if (Array.isArray(payload)) rawList = payload;

  const seen = new Set();
  const models = [];
  for (const item of rawList) {
    const id = typeof item === 'string' ? item : item?.id || item?.name;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push({
      id: String(id),
      owned_by: typeof item === 'object' && item ? item.owned_by || item.provider || '' : '',
    });
  }
  models.sort((a, b) => a.id.localeCompare(b.id));
  return models;
}

function sleepAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchWithRetry(url, init, { maxRetries = 2, signal } = {}) {
  const baseDelays = [700, 1600];

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      throw err;
    }

    let res;
    try {
      res = await fetch(url, { ...init, signal });
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) throw err;
      if (attempt < maxRetries) {
        const jitter = Math.floor(Math.random() * 200);
        await sleepAbortable(baseDelays[attempt] + jitter, signal);
        continue;
      }
      throw err;
    }

    if (RETRYABLE_STATUSES.has(res.status) && attempt < maxRetries) {
      const retryAfterHeader = res.headers.get('retry-after');
      let delayMs = baseDelays[attempt] + Math.floor(Math.random() * 200);
      if (retryAfterHeader) {
        const sec = Number(retryAfterHeader);
        if (Number.isFinite(sec) && sec > 0) {
          delayMs = Math.min(5000, Math.round(sec * 1000));
        }
      }
      await res.body?.cancel?.().catch(() => {});
      await sleepAbortable(delayMs, signal);
      continue;
    }

    return res;
  }
}

export async function fetchModels({ baseUrl, apiKey, signal } = {}) {
  const normalized = normalizeBaseUrl(baseUrl);
  const startedAt = Date.now();
  let res;
  try {
    res = await fetchWithRetry(
      `${normalized}/models`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...buildAuthHeaders(apiKey),
        },
      },
      { maxRetries: 1, signal }
    );
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new Error(
      `Failed to connect to API endpoint at ${normalized}. Make sure the service is running (${err?.message || 'connection error'}).`
    );
  }

  const latencyMs = Date.now() - startedAt;
  const text = await res.text();
  if (!res.ok) {
    throw new Error(extractErrorMessage(text, res.status));
  }

  let parsed;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    throw new Error('Invalid JSON response from /models endpoint.');
  }

  return {
    ok: true,
    baseUrl: normalized,
    latencyMs,
    models: extractModels(parsed),
  };
}

/**
 * Merge OpenAI SSE tool_call deltas safely, even when upstream proxies
 * re-emit `index: 0` for sequential tool calls with distinct `id`s.
 */
function mergeToolCallDelta(entries, indexToSlot, deltaToolCalls) {
  if (!Array.isArray(deltaToolCalls)) return;
  for (let i = 0; i < deltaToolCalls.length; i++) {
    const tc = deltaToolCalls[i];
    if (!tc || typeof tc !== 'object') continue;
    const rawIdx = typeof tc.index === 'number' ? tc.index : i;
    let slotIdx = indexToSlot.get(rawIdx);

    if (slotIdx !== undefined) {
      const existing = entries[slotIdx];
      if (
        tc.id &&
        existing.id &&
        tc.id !== existing.id &&
        existing.function.name
      ) {
        // Distinct tool call colliding on same index -> allocate new slot
        slotIdx = undefined;
      }
    }

    if (slotIdx === undefined) {
      const newEntry = {
        id: tc.id || `call_${entries.length}_${Date.now()}`,
        type: tc.type || 'function',
        function: {
          name: '',
          arguments: '',
        },
      };
      slotIdx = entries.length;
      entries.push(newEntry);
      indexToSlot.set(rawIdx, slotIdx);
    }

    const entry = entries[slotIdx];
    if (tc.id && !entry.id) entry.id = tc.id;
    else if (tc.id) entry.id = tc.id;
    if (tc.type) entry.type = tc.type;
    if (tc.function?.name) {
      entry.function.name += tc.function.name;
    }
    if (typeof tc.function?.arguments === 'string') {
      entry.function.arguments += tc.function.arguments;
    }
  }
}

function normalizeToolCallsList(toolCalls) {
  if (!Array.isArray(toolCalls)) return [];
  return toolCalls.map((tc, idx) => ({
    id: tc.id || `call_${idx}_${Date.now()}`,
    type: tc.type || 'function',
    function: {
      name: String(tc.function?.name || ''),
      arguments:
        typeof tc.function?.arguments === 'string'
          ? tc.function.arguments
          : JSON.stringify(tc.function?.arguments ?? {}),
    },
  }));
}

export async function streamChatCompletion({
  baseUrl,
  apiKey,
  model,
  messages,
  tools,
  temperature,
  maxTokens,
  stream = true,
  signal,
  onDelta,
}) {
  const normalized = normalizeBaseUrl(baseUrl);
  const payload = {
    model,
    messages,
    stream: Boolean(stream),
  };

  if (Array.isArray(tools) && tools.length > 0) {
    payload.tools = tools;
    payload.tool_choice = 'auto';
  }
  if (typeof temperature === 'number' && !Number.isNaN(temperature)) {
    payload.temperature = temperature;
  }
  if (typeof maxTokens === 'number' && Number.isFinite(maxTokens) && maxTokens > 0) {
    payload.max_tokens = Math.floor(maxTokens);
  }

  const startTime = Date.now();
  let res;
  try {
    res = await fetchWithRetry(
      `${normalized}/chat/completions`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
          ...buildAuthHeaders(apiKey),
        },
        body: JSON.stringify(payload),
      },
      { maxRetries: 2, signal }
    );
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new Error(
      `Failed to connect to API endpoint at ${normalized}. Make sure the service is running (${err?.message || 'connection error'}).`
    );
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(extractErrorMessage(errText, res.status));
  }

  if (payload.stream && contentType.includes('text/event-stream') && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let content = '';
    let reasoning = '';
    let actualModel = '';
    let usage = null;
    let ttftMs = null;
    const toolEntries = [];
    const indexToSlot = new Map();
    let watchdogTimer = null;
    let timedOut = false;

    const resetWatchdog = () => {
      if (watchdogTimer) clearTimeout(watchdogTimer);
      watchdogTimer = setTimeout(() => {
        timedOut = true;
        reader.cancel(new Error('Stream inactivity timeout')).catch(() => {});
      }, SSE_INACTIVITY_TIMEOUT_MS);
    };

    const markFirstToken = () => {
      if (ttftMs === null) {
        ttftMs = Date.now() - startTime;
      }
    };

    const emitUpdate = () => {
      if (typeof onDelta !== 'function') return;
      onDelta({
        content,
        reasoning,
        toolCalls: toolEntries.map((v) => ({
          id: v.id,
          type: v.type,
          function: { ...v.function },
        })),
        model: actualModel || model,
        usage,
        ttftMs,
        durationMs: Date.now() - startTime,
      });
    };

    const processLine = (rawLine) => {
      const line = rawLine.replace(/\r$/, '');
      if (!line || line.startsWith(':') || !line.startsWith('data:')) return false;
      const dataStr = line.slice(5).trim();
      if (!dataStr) return false;
      if (dataStr === '[DONE]') return true;

      let parsed;
      try {
        parsed = JSON.parse(dataStr);
      } catch {
        return false;
      }

      if (parsed?.error) {
        throw new Error(extractErrorMessage(JSON.stringify(parsed), 500));
      }
      if (parsed?.model) actualModel = parsed.model;
      if (parsed?.usage) usage = parsed.usage;

      const choice = Array.isArray(parsed?.choices) ? parsed.choices[0] : null;
      const delta = choice?.delta || choice?.message || null;

      if (delta) {
        const reasoningPart = delta.reasoning_content ?? delta.reasoning ?? delta.thinking ?? '';
        const contentPart = typeof delta.content === 'string' ? delta.content : '';
        const hasToolDelta = Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0;

        if (reasoningPart) {
          markFirstToken();
          reasoning += reasoningPart;
        }
        if (contentPart) {
          markFirstToken();
          content += contentPart;
        }
        if (hasToolDelta) {
          markFirstToken();
          mergeToolCallDelta(toolEntries, indexToSlot, delta.tool_calls);
        }
        if (reasoningPart || contentPart || hasToolDelta || parsed?.model || parsed?.usage) {
          emitUpdate();
        }
      } else if (parsed?.model || parsed?.usage) {
        emitUpdate();
      }
      return false;
    };

    let doneStream = false;
    try {
      resetWatchdog();
      while (!doneStream) {
        const { value, done } = await reader.read();
        if (timedOut) {
          throw new Error('SSE stream stalled (no data received for 90s).');
        }
        resetWatchdog();
        if (done) {
          buffer += decoder.decode();
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        let newlineIdx = buffer.indexOf('\n');
        while (newlineIdx !== -1) {
          const line = buffer.slice(0, newlineIdx);
          buffer = buffer.slice(newlineIdx + 1);
          if (processLine(line)) {
            doneStream = true;
            break;
          }
          newlineIdx = buffer.indexOf('\n');
        }
      }

      if (!doneStream && buffer.trim()) {
        for (const line of buffer.split('\n')) {
          if (processLine(line)) break;
        }
      }
    } finally {
      if (watchdogTimer) clearTimeout(watchdogTimer);
    }

    return {
      content,
      reasoning,
      toolCalls: toolEntries,
      model: actualModel || model,
      usage,
      ttftMs,
      durationMs: Date.now() - startTime,
    };
  }

  // Non-streaming JSON response
  const text = await res.text();
  if (!text) {
    throw new Error(`Empty response from API endpoint (HTTP ${res.status}).`);
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(extractErrorMessage(text, res.status));
  }
  if (data?.error) {
    throw new Error(extractErrorMessage(text, res.status));
  }

  const choice = Array.isArray(data?.choices) ? data.choices[0] : null;
  const message = choice?.message || choice?.delta || {};
  const content = typeof message?.content === 'string' ? message.content : '';
  const reasoning = message?.reasoning_content ?? message?.reasoning ?? message?.thinking ?? '';
  const toolCalls = normalizeToolCallsList(message?.tool_calls);
  const durationMs = Date.now() - startTime;
  const actualModel = data?.model || model;
  const usage = data?.usage || null;
  const ttftMs = content || reasoning || toolCalls.length > 0 ? durationMs : null;

  if (typeof onDelta === 'function') {
    onDelta({
      content,
      reasoning,
      toolCalls,
      model: actualModel,
      usage,
      ttftMs,
      durationMs,
    });
  }

  return {
    content,
    reasoning,
    toolCalls,
    model: actualModel,
    usage,
    ttftMs,
    durationMs,
  };
}

export async function fetchHealth(signal) {
  const res = await fetch('/api/health', { method: 'GET', signal });
  if (!res.ok) {
    throw new Error(`Health check failed (HTTP ${res.status})`);
  }
  return res.json();
}

export async function fetchModels({ baseUrl, apiKey, signal } = {}) {
  const res = await fetch('/api/models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseUrl, apiKey }),
    signal,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `Failed to fetch model list (HTTP ${res.status})`);
  }

  return data;
}

function extractMessageError(payload, fallbackStatus) {
  if (!payload) return `Request failed (HTTP ${fallbackStatus})`;
  if (typeof payload.error === 'string') return payload.error;
  if (typeof payload.error?.message === 'string') return payload.error.message;
  if (typeof payload.message === 'string') return payload.message;
  return `Request failed (HTTP ${fallbackStatus})`;
}

/**
 * Build OpenAI-compatible message content from text + optional attachments.
 * Returns a plain string when no images are attached for maximum compatibility.
 */
export function buildMessageContent(msg) {
  const attachments = Array.isArray(msg?.attachments) ? msg.attachments : [];
  const textAttachments = attachments.filter((a) => a?.type === 'text' && typeof a.textContent === 'string');
  const imageAttachments = attachments.filter((a) => a?.type === 'image' && a.dataUrl);

  let combinedText = '';
  if (textAttachments.length > 0) {
    const blocks = textAttachments.map((file) => {
      const lang = file.ext || '';
      return `File: \`${file.name}\`\n\`\`\`${lang}\n${file.textContent}\n\`\`\``;
    });
    combinedText = blocks.join('\n\n');
  }

  const userText = String(msg?.content ?? '').trim();
  if (userText) {
    combinedText = combinedText ? `${combinedText}\n\n${userText}` : userText;
  } else if (!combinedText && imageAttachments.length > 0) {
    combinedText = 'See attached image.';
  }

  if (imageAttachments.length === 0) {
    return combinedText || String(msg?.content ?? '');
  }

  const parts = [];
  if (combinedText) {
    parts.push({ type: 'text', text: combinedText });
  }
  for (const img of imageAttachments) {
    parts.push({
      type: 'image_url',
      image_url: { url: img.dataUrl },
    });
  }
  return parts;
}

function computeTokensPerSec(usage, durationMs) {
  const completionTokens = usage?.completion_tokens;
  if (typeof completionTokens !== 'number' || completionTokens <= 0 || !durationMs || durationMs <= 0) {
    return null;
  }
  return Number((completionTokens / (durationMs / 1000)).toFixed(1));
}

function scheduleFrame(cb) {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    const id = window.requestAnimationFrame(cb);
    return { type: 'raf', id };
  }
  const id = setTimeout(cb, 16);
  return { type: 'timeout', id };
}

function cancelFrame(handle) {
  if (!handle) return;
  if (handle.type === 'raf' && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
    window.cancelAnimationFrame(handle.id);
  } else if (handle.type === 'timeout') {
    clearTimeout(handle.id);
  }
}

export async function sendChatCompletion({
  baseUrl,
  apiKey,
  model,
  messages,
  systemPrompt,
  temperature,
  maxTokens,
  stream = true,
  signal,
  onChunk,
}) {
  const formattedMessages = [];
  const trimmedSystem = String(systemPrompt || '').trim();
  if (trimmedSystem) {
    formattedMessages.push({ role: 'system', content: trimmedSystem });
  }

  for (const msg of messages) {
    if (!msg || (msg.role !== 'user' && msg.role !== 'assistant' && msg.role !== 'system')) continue;
    formattedMessages.push({
      role: msg.role,
      content: msg.role === 'user' ? buildMessageContent(msg) : msg.content ?? '',
    });
  }

  const payload = {
    model,
    messages: formattedMessages,
    stream: Boolean(stream),
  };

  if (typeof temperature === 'number' && !Number.isNaN(temperature)) {
    payload.temperature = temperature;
  }

  const parsedMaxTokens = Number(maxTokens);
  if (
    maxTokens !== '' &&
    maxTokens !== null &&
    maxTokens !== undefined &&
    Number.isFinite(parsedMaxTokens) &&
    parsedMaxTokens > 0
  ) {
    payload.max_tokens = Math.floor(parsedMaxTokens);
  }

  const startTime = performance.now();
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseUrl, apiKey, payload }),
    signal,
  });

  const contentType = (res.headers.get('content-type') || '').toLowerCase();

  if (!res.ok) {
    const errBody = await res.json().catch(async () => {
      const text = await res.text().catch(() => '');
      return { error: text };
    });
    throw new Error(extractMessageError(errBody, res.status));
  }

  if (contentType.includes('text/event-stream') && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let fullContent = '';
    let fullReasoning = '';
    let actualModel = '';
    let usage = null;
    let ttftMs = null;
    let firstReasoningAt = null;
    let thinkingDurationMs = null;
    let frameHandle = null;
    let dirty = false;

    const markFirstToken = () => {
      if (ttftMs === null) {
        ttftMs = Math.round(performance.now() - startTime);
      }
    };

    const flushEmit = () => {
      frameHandle = null;
      if (!dirty || typeof onChunk !== 'function') return;
      dirty = false;
      const durationMs = Math.round(performance.now() - startTime);
      onChunk({
        content: fullContent,
        reasoning: fullReasoning,
        model: actualModel,
        usage,
        ttftMs,
        thinkingDurationMs,
        durationMs,
        tokensPerSec: computeTokensPerSec(usage, durationMs),
      });
    };

    const scheduleEmit = () => {
      dirty = true;
      if (frameHandle || typeof onChunk !== 'function') return;
      frameHandle = scheduleFrame(flushEmit);
    };

    const processLine = (rawLine) => {
      const line = rawLine.replace(/\r$/, '');
      if (!line || line.startsWith(':')) return false;
      if (!line.startsWith('data:')) return false;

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
        throw new Error(extractMessageError(parsed, 500));
      }

      if (parsed?.model) {
        actualModel = parsed.model;
      }
      if (parsed?.usage) {
        usage = parsed.usage;
      }

      const choice = Array.isArray(parsed?.choices) ? parsed.choices[0] : null;
      const delta = choice?.delta || choice?.message || null;

      if (delta) {
        const reasoningPart = delta.reasoning_content ?? delta.reasoning ?? delta.thinking ?? '';
        const contentPart = typeof delta.content === 'string' ? delta.content : '';

        if (reasoningPart) {
          markFirstToken();
          if (firstReasoningAt === null) {
            firstReasoningAt = performance.now();
          }
          fullReasoning += reasoningPart;
        }
        if (contentPart) {
          markFirstToken();
          if (firstReasoningAt !== null && thinkingDurationMs === null) {
            thinkingDurationMs = Math.max(100, Math.round(performance.now() - firstReasoningAt));
          }
          fullContent += contentPart;
        }

        if (reasoningPart || contentPart || parsed?.model || parsed?.usage) {
          scheduleEmit();
        }
      } else if (parsed?.model || parsed?.usage) {
        scheduleEmit();
      }

      return false;
    };

    let doneStream = false;
    try {
      while (!doneStream) {
        const { value, done } = await reader.read();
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
      cancelFrame(frameHandle);
      frameHandle = null;
    }

    if (firstReasoningAt !== null && thinkingDurationMs === null && fullReasoning) {
      thinkingDurationMs = Math.max(100, Math.round(performance.now() - firstReasoningAt));
    }

    const durationMs = Math.round(performance.now() - startTime);
    const tokensPerSec = computeTokensPerSec(usage, durationMs);
    if (dirty && typeof onChunk === 'function') {
      dirty = false;
      onChunk({
        content: fullContent,
        reasoning: fullReasoning,
        model: actualModel,
        usage,
        ttftMs,
        thinkingDurationMs,
        durationMs,
        tokensPerSec,
      });
    }

    return {
      content: fullContent,
      reasoning: fullReasoning,
      model: actualModel || model,
      usage,
      ttftMs,
      thinkingDurationMs,
      durationMs,
      tokensPerSec,
    };
  }

  // Non-streaming JSON response
  const data = await res.json();
  if (data?.error) {
    throw new Error(extractMessageError(data, res.status));
  }

  const choice = Array.isArray(data?.choices) ? data.choices[0] : null;
  const message = choice?.message || choice?.delta || {};
  const content = typeof message?.content === 'string' ? message.content : '';
  const reasoning = message?.reasoning_content ?? message?.reasoning ?? message?.thinking ?? '';
  const actualModel = data?.model || model;
  const usage = data?.usage || null;
  const durationMs = Math.round(performance.now() - startTime);
  const ttftMs = content || reasoning ? durationMs : null;
  const tokensPerSec = computeTokensPerSec(usage, durationMs);

  if (typeof onChunk === 'function') {
    onChunk({
      content,
      reasoning,
      model: actualModel,
      usage,
      ttftMs,
      thinkingDurationMs: null,
      durationMs,
      tokensPerSec,
    });
  }

  return {
    content,
    reasoning,
    model: actualModel,
    usage,
    ttftMs,
    thinkingDurationMs: null,
    durationMs,
    tokensPerSec,
  };
}

const SETTINGS_KEY = 'ninerouter_chat_settings_v1';
const CHATS_KEY = 'ninerouter_chat_sessions_v1';

export const DEFAULT_SETTINGS = {
  baseUrl: 'http://localhost:20128/v1',
  apiKey: '9router',
  model: '',
  systemPrompt: '',
  temperature: 0.7,
  maxTokens: '',
  stream: true,
  theme: 'dark',
  favoriteModels: [],
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS };
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      temperature:
        typeof parsed.temperature === 'number' && !Number.isNaN(parsed.temperature)
          ? parsed.temperature
          : DEFAULT_SETTINGS.temperature,
      stream: typeof parsed.stream === 'boolean' ? parsed.stream : DEFAULT_SETTINGS.stream,
      theme: parsed.theme === 'light' ? 'light' : 'dark',
      favoriteModels: Array.isArray(parsed.favoriteModels)
        ? parsed.favoriteModels.filter((m) => typeof m === 'string' && m.trim())
        : [],
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function loadChats() {
  try {
    const raw = localStorage.getItem(CHATS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (c) => c && typeof c === 'object' && typeof c.id === 'string' && Array.isArray(c.messages)
      )
      .map((c) => ({
        ...c,
        pinned: Boolean(c.pinned),
      }));
  } catch {
    return [];
  }
}

function stripOldImageDataUrls(chats, keepNewestCount) {
  const sortedIdsByAge = [...chats]
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, keepNewestCount)
    .map((c) => c.id);
  const keepSet = new Set(sortedIdsByAge);

  return chats.map((chat) => {
    if (keepSet.has(chat.id)) return chat;
    return {
      ...chat,
      messages: (chat.messages || []).map((msg) => {
        if (!Array.isArray(msg.attachments) || msg.attachments.length === 0) return msg;
        return {
          ...msg,
          attachments: msg.attachments.map((att) =>
            att?.type === 'image' && att.dataUrl
              ? { ...att, dataUrl: undefined, strippedForQuota: true }
              : att
          ),
        };
      }),
    };
  });
}

export function saveChats(chats) {
  try {
    localStorage.setItem(CHATS_KEY, JSON.stringify(chats));
  } catch (err) {
    // Handle QuotaExceededError gracefully by stripping older inline image blobs
    const isQuota =
      err?.name === 'QuotaExceededError' ||
      err?.code === 22 ||
      err?.code === 1014;
    if (!isQuota) return;
    for (const keepCount of [5, 1, 0]) {
      try {
        const trimmed = stripOldImageDataUrls(chats, keepCount);
        localStorage.setItem(CHATS_KEY, JSON.stringify(trimmed));
        return;
      } catch {
        // Try keeping fewer images
      }
    }
  }
}

function makeId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function createMessageId() {
  return makeId('msg');
}

export function createNewChat(model = '') {
  const now = Date.now();
  return {
    id: makeId('chat'),
    title: 'New Chat',
    model,
    pinned: false,
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

export function generateChatTitle(text, attachments = []) {
  const cleaned = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned) {
    return cleaned.length <= 48 ? cleaned : `${cleaned.slice(0, 48).trimEnd()}…`;
  }
  if (attachments.length > 0) {
    return attachments[0].name || 'Chat Attachment';
  }
  return 'New Chat';
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportChatsJson(chats) {
  const payload = {
    exportedAt: new Date().toISOString(),
    app: 'Lumina',
    chats,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerDownload(blob, `lumina-chats-${new Date().toISOString().slice(0, 10)}.json`);
}

export function exportChatMarkdown(chat) {
  if (!chat) return;
  const lines = [
    `# ${chat.title || 'Lumina Chat'}`,
    '',
    `- **Model**: ${chat.model || '-'}`,
    `- **Exported**: ${new Date().toLocaleString('en-US')}`,
    '',
    '---',
    '',
  ];

  for (const msg of chat.messages || []) {
    const roleLabel = msg.role === 'user' ? '## You' : `## Lumina (${msg.model || chat.model || 'Assistant'})`;
    lines.push(roleLabel, '');

    if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
      lines.push(
        `> Attachments: ${msg.attachments.map((a) => a.name || a.type).join(', ')}`,
        ''
      );
    }

    if (msg.reasoning) {
      lines.push('<details>', '<summary>Thinking Process</summary>', '', '```', msg.reasoning, '```', '</details>', '');
    }

    if (msg.content) {
      lines.push(msg.content, '');
    }

    if (msg.error) {
      lines.push(`> **Error:** ${msg.error}`, '');
    }

    lines.push('---', '');
  }

  const slug = String(chat.title || 'chat')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'chat';

  const blob = new Blob([lines.join('\n')], {
    type: 'text/markdown;charset=utf-8',
  });
  triggerDownload(blob, `lumina-${slug}.md`);
}

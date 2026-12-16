import { Marked, Renderer } from 'marked';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';

const MAX_CACHE = 300;
const codeHighlightCache = new Map();
let currentStreamingFlag = false;

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getCachedHighlight(key) {
  const val = codeHighlightCache.get(key);
  if (val === undefined) return undefined;
  // Refresh LRU position
  codeHighlightCache.delete(key);
  codeHighlightCache.set(key, val);
  return val;
}

function setCachedHighlight(key, val) {
  if (codeHighlightCache.size >= MAX_CACHE) {
    const oldestKey = codeHighlightCache.keys().next().value;
    if (oldestKey !== undefined) codeHighlightCache.delete(oldestKey);
  }
  codeHighlightCache.set(key, val);
}

const renderer = {
  code(tokenOrCode, infostring) {
    const isTokenObject = tokenOrCode && typeof tokenOrCode === 'object';
    const rawCode = isTokenObject ? tokenOrCode.text ?? '' : tokenOrCode ?? '';
    const rawLang = isTokenObject ? tokenOrCode.lang ?? '' : infostring ?? '';
    const lang = String(rawLang).trim().split(/\s+/)[0].toLowerCase();

    const cacheKey = `${lang}|${currentStreamingFlag ? 'stream' : 'final'}|${rawCode}`;
    const cached = getCachedHighlight(cacheKey);
    if (cached) return cached;

    let highlighted = '';
    let displayLang = lang || 'text';

    if (lang && hljs.getLanguage(lang)) {
      try {
        highlighted = hljs.highlight(rawCode, { language: lang, ignoreIllegals: true }).value;
      } catch {
        highlighted = escapeHtml(rawCode);
      }
    } else if (!currentStreamingFlag && rawCode.trim()) {
      // Skip expensive highlightAuto on unlabelled blocks while streaming
      try {
        const auto = hljs.highlightAuto(rawCode);
        highlighted = auto.value;
        if (!lang && auto.language) {
          displayLang = auto.language;
        }
      } catch {
        highlighted = escapeHtml(rawCode);
      }
    } else {
      highlighted = escapeHtml(rawCode);
    }

    const html = [
      '<div class="code-block">',
      '  <div class="code-header">',
      `    <span class="code-lang">${escapeHtml(displayLang)}</span>`,
      '    <div class="code-header-actions">',
      '      <button type="button" class="code-wrap-btn" title="Toggle word wrap">Wrap</button>',
      '      <button type="button" class="code-copy-btn">Copy</button>',
      '    </div>',
      '  </div>',
      `  <pre><code class="hljs${lang ? ` language-${escapeHtml(lang)}` : ''}">${highlighted}</code></pre>`,
      '</div>',
    ].join('\n');

    setCachedHighlight(cacheKey, html);
    return html;
  },

  table(token) {
    const tableHtml = Renderer.prototype.table.call(this, token);
    return `<div class="table-wrap">${tableHtml}</div>`;
  },

  link(tokenOrHref, title, text) {
    const isTokenObject = tokenOrHref && typeof tokenOrHref === 'object';
    const href = isTokenObject ? tokenOrHref.href ?? '' : tokenOrHref ?? '';
    const linkTitle = isTokenObject ? tokenOrHref.title ?? '' : title ?? '';
    const linkText = isTokenObject
      ? this.parser.parseInline(tokenOrHref.tokens || [])
      : text ?? href;

    const safeHref = escapeHtml(href);
    const titleAttr = linkTitle ? ` title="${escapeHtml(linkTitle)}"` : '';
    return `<a href="${safeHref}"${titleAttr} target="_blank" rel="noopener noreferrer">${linkText}</a>`;
  },
};

const markedInstance = new Marked({
  gfm: true,
  breaks: true,
});
markedInstance.use({ renderer });

export function renderMarkdown(markdownText, { isStreaming = false } = {}) {
  const source = String(markdownText ?? '');
  if (!source) return '';
  currentStreamingFlag = Boolean(isStreaming);
  try {
    const rawHtml = markedInstance.parse(source);
    return DOMPurify.sanitize(rawHtml, {
      ADD_ATTR: ['target', 'rel', 'title'],
    });
  } finally {
    currentStreamingFlag = false;
  }
}

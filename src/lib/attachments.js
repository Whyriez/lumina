const MAX_IMAGE_DIM = 1280;
const IMAGE_QUALITY = 0.84;
const MAX_TEXT_BYTES = 300 * 1024;
const MAX_IMAGE_INPUT_BYTES = 20 * 1024 * 1024;

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'ini', 'env',
  'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'py', 'rb', 'php', 'java', 'kt', 'kts',
  'go', 'rs', 'c', 'h', 'cpp', 'hpp', 'cs', 'swift', 'sh', 'bash', 'zsh', 'ps1',
  'sql', 'html', 'htm', 'css', 'scss', 'less', 'xml', 'svg', 'csv', 'tsv', 'log',
  'dockerfile', 'makefile', 'gitignore', 'vue', 'svelte', 'astro', 'prisma',
]);

function makeAttachmentId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `att_${crypto.randomUUID()}`;
  }
  return `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getExtension(filename) {
  const base = String(filename || '').trim();
  const idx = base.lastIndexOf('.');
  if (idx === -1) return base.toLowerCase();
  return base.slice(idx + 1).toLowerCase();
}

function isTextFile(file) {
  const type = String(file.type || '').toLowerCase();
  if (type.startsWith('text/')) return true;
  if (
    type === 'application/json' ||
    type === 'application/javascript' ||
    type === 'application/xml' ||
    type === 'application/x-yaml' ||
    type === 'application/sql'
  ) {
    return true;
  }
  const ext = getExtension(file.name);
  return TEXT_EXTENSIONS.has(ext);
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Failed to read image "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image format is not supported by this browser.'));
    img.src = src;
  });
}

async function processImageFile(file) {
  if (file.size > MAX_IMAGE_INPUT_BYTES) {
    throw new Error(`Image "${file.name}" is too large (max 20 MB).`);
  }

  const rawDataUrl = await readAsDataUrl(file);
  const img = await loadImageElement(rawDataUrl);
  const origW = img.naturalWidth || img.width || 1;
  const origH = img.naturalHeight || img.height || 1;

  const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(origW, origH));
  const width = Math.max(1, Math.round(origW * scale));
  const height = Math.max(1, Math.round(origH * scale));

  // Preserve small PNG/WebP/GIF directly if no resize needed and under 400KB
  if (scale === 1 && file.size <= 400 * 1024 && file.type) {
    return {
      id: makeAttachmentId(),
      type: 'image',
      name: file.name || 'image.png',
      mimeType: file.type,
      size: file.size,
      width,
      height,
      dataUrl: rawDataUrl,
    };
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, width, height);

  let outputMime = 'image/webp';
  let dataUrl = canvas.toDataURL(outputMime, IMAGE_QUALITY);
  if (!dataUrl.startsWith('data:image/webp')) {
    outputMime = 'image/jpeg';
    dataUrl = canvas.toDataURL(outputMime, IMAGE_QUALITY);
  }

  const approxBytes = Math.round(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);
  return {
    id: makeAttachmentId(),
    type: 'image',
    name: file.name || 'image.webp',
    mimeType: outputMime,
    size: approxBytes > 0 ? approxBytes : file.size,
    width,
    height,
    dataUrl,
  };
}

async function processTextFile(file) {
  if (file.size > MAX_TEXT_BYTES) {
    throw new Error(
      `File "${file.name}" (${formatBytes(file.size)}) exceeds the 300 KB limit for text attachments.`
    );
  }
  const textContent = await file.text();
  return {
    id: makeAttachmentId(),
    type: 'text',
    name: file.name || 'file.txt',
    ext: getExtension(file.name) || 'txt',
    size: file.size,
    textContent,
  };
}

/**
 * Process dropped, selected, or pasted files into chat attachment objects.
 */
export async function processAttachmentFiles(fileList) {
  const files = Array.from(fileList || []);
  const attachments = [];
  const errors = [];

  for (const file of files) {
    try {
      if (String(file.type || '').startsWith('image/')) {
        attachments.push(await processImageFile(file));
      } else if (isTextFile(file)) {
        attachments.push(await processTextFile(file));
      } else {
        errors.push(`Format "${file.name}" is not supported yet (use images or text/code files).`);
      }
    } catch (err) {
      errors.push(err?.message || `Failed to process "${file.name}".`);
    }
  }

  return { attachments, errors };
}

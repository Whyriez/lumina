import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const READ_ONLY_TOOLS = new Set([
  'list_files',
  'find_by_name',
  'read_file',
  'grep_search',
  'get_diagnostics',
  'git_status',
  'update_plan',
]);

export const AGENT_TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description:
        'List files and directories inside the workspace. Skips node_modules, .git, and build output directories.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Relative directory path inside workspace (defaults to ".")',
          },
          maxDepth: {
            type: 'number',
            description: 'Maximum directory depth to traverse (default 3, max 6)',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'find_by_name',
      description:
        'Find files in the workspace whose relative path or filename matches a substring or glob pattern (e.g., "*.test.js" or "Button").',
      parameters: {
        type: 'object',
        properties: {
          pattern: {
            type: 'string',
            description: 'Filename or glob pattern (case-insensitive)',
          },
          path: {
            type: 'string',
            description: 'Optional relative directory to search inside (defaults to ".")',
          },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description:
        'Read the contents of a text file in the workspace with 1-based line numbers (up to 500 lines per call).',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Relative file path inside workspace',
          },
          startLine: {
            type: 'number',
            description: '1-based start line (optional)',
          },
          endLine: {
            type: 'number',
            description: '1-based inclusive end line (optional)',
          },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'grep_search',
      description:
        'Search for a text or regex pattern across workspace files and return matching file paths, line numbers, and lines.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Search pattern',
          },
          path: {
            type: 'string',
            description: 'Relative directory or file path to search within (defaults to ".")',
          },
          isRegex: {
            type: 'boolean',
            description: 'Treat query as a JavaScript regular expression',
          },
          includePattern: {
            type: 'string',
            description: 'Optional filename glob filter (e.g. "*.ts" or "*.jsx")',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_diagnostics',
      description:
        'Get active VS Code compiler/linter errors and warnings from the Problems panel.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Optional relative file path to filter diagnostics',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_status',
      description:
        'Inspect current Git branch, modified/untracked files, and optional diff summary.',
      parameters: {
        type: 'object',
        properties: {
          includeDiffStat: {
            type: 'boolean',
            description: 'Also include `git diff --stat` output (defaults to true)',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_plan',
      description:
        'Update the live multi-step execution checklist displayed to the user for complex tasks.',
      parameters: {
        type: 'object',
        properties: {
          steps: {
            type: 'array',
            description: 'Full ordered list of steps',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string', description: 'Short imperative step title' },
                status: {
                  type: 'string',
                  enum: ['pending', 'in_progress', 'done', 'skipped', 'failed'],
                },
              },
              required: ['title', 'status'],
            },
          },
        },
        required: ['steps'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description:
        'Edit an existing file by replacing a unique target snippet with a replacement snippet. Always read_file first.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Relative path to the existing file',
          },
          target: {
            type: 'string',
            description: 'Unique existing text snippet in the file to replace',
          },
          replacement: {
            type: 'string',
            description: 'New text to replace the target with',
          },
        },
        required: ['path', 'target', 'replacement'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'multi_edit_file',
      description:
        'Apply multiple non-overlapping target/replacement edits to a single file atomically.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Relative path to the existing file',
          },
          edits: {
            type: 'array',
            description: 'List of non-overlapping edits to apply',
            items: {
              type: 'object',
              properties: {
                target: { type: 'string' },
                replacement: { type: 'string' },
              },
              required: ['target', 'replacement'],
            },
          },
        },
        required: ['path', 'edits'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description:
        'Create a new file or overwrite an existing file with full content. Automatically creates parent directories.',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Relative file path inside workspace',
          },
          content: {
            type: 'string',
            description: 'Full content to write to the file',
          },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_file',
      description:
        'Delete an existing file inside the workspace (requires user approval and is checkpointed).',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Relative file path inside workspace',
          },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description:
        'Execute a shell command inside the workspace directory (e.g., npm test, git status, node script).',
      parameters: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            description: 'Shell command to run',
          },
          cwd: {
            type: 'string',
            description: 'Optional relative working directory inside workspace',
          },
        },
        required: ['command'],
      },
    },
  },
];

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  'out',
  '.cache',
  'coverage',
]);

export function resolveWorkspacePath(workspaceRoot, relativePath = '.') {
  if (!workspaceRoot) {
    throw new Error('No workspace folder is open in VS Code.');
  }
  const rootResolved = path.resolve(workspaceRoot);
  const raw = String(relativePath || '.').trim() || '.';
  const candidate = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(rootResolved, raw);

  const rel = path.relative(rootResolved, candidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Access denied: "${relativePath}" is outside the workspace root.`);
  }
  return {
    absPath: candidate,
    relPath: rel ? rel.replace(/\\/g, '/') : '.',
  };
}

function globToRegExp(pattern) {
  const escaped = String(pattern || '')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(escaped, 'i');
}

function findMatchingLines(haystack, needle) {
  const lines = [];
  let idx = haystack.indexOf(needle);
  while (idx !== -1) {
    const lineNo = haystack.slice(0, idx).split('\n').length;
    lines.push(lineNo);
    idx = haystack.indexOf(needle, idx + Math.max(1, needle.length));
    if (lines.length >= 10) break;
  }
  return lines;
}

/**
 * Match and replace a unique snippet resiliently across CRLF/LF and trailing whitespace.
 */
export function matchAndReplaceSnippet(originalContent, rawTarget, rawReplacement, relPath = 'file') {
  const target = String(rawTarget ?? '');
  const replacement = String(rawReplacement ?? '');
  if (!target) {
    throw new Error('edit_file requires a non-empty "target" string.');
  }

  const crlfCount = (originalContent.match(/\r\n/g) || []).length;
  const lfOnlyCount = (originalContent.match(/(?<!\r)\n/g) || []).length;
  const dominantEol = crlfCount > lfOnlyCount ? '\r\n' : '\n';

  // 1. Exact match check
  const exactIdx = originalContent.indexOf(target);
  if (exactIdx !== -1) {
    if (originalContent.indexOf(target, exactIdx + Math.max(1, target.length)) !== -1) {
      const lines = findMatchingLines(originalContent, target);
      throw new Error(
        `Target text matches multiple locations in "${relPath}" (lines: ${lines.join(', ')}). Include more surrounding context to make it unique.`
      );
    }
    const formattedReplacement =
      dominantEol === '\r\n' && !replacement.includes('\r\n')
        ? replacement.replace(/\n/g, '\r\n')
        : replacement;
    return (
      originalContent.slice(0, exactIdx) +
      formattedReplacement +
      originalContent.slice(exactIdx + target.length)
    );
  }

  // 2. EOL-normalized match (\r\n -> \n)
  const normContent = originalContent.replace(/\r\n/g, '\n');
  const normTarget = target.replace(/\r\n/g, '\n');
  const normReplacement = replacement.replace(/\r\n/g, '\n');

  const normIdx = normContent.indexOf(normTarget);
  if (normIdx !== -1) {
    if (normContent.indexOf(normTarget, normIdx + Math.max(1, normTarget.length)) !== -1) {
      const lines = findMatchingLines(normContent, normTarget);
      throw new Error(
        `Target text matches multiple locations in "${relPath}" (lines: ${lines.join(', ')}). Include more surrounding context.`
      );
    }
    const updatedNorm =
      normContent.slice(0, normIdx) +
      normReplacement +
      normContent.slice(normIdx + normTarget.length);
    return dominantEol === '\r\n' ? updatedNorm.replace(/\n/g, '\r\n') : updatedNorm;
  }

  // 3. Trailing-whitespace-trimmed line match
  const contentLines = normContent.split('\n');
  const targetLines = normTarget.split('\n');
  const trimmedTargetLines = targetLines.map((l) => l.trimEnd());
  const matchStartLines = [];

  for (let i = 0; i <= contentLines.length - trimmedTargetLines.length; i++) {
    let ok = true;
    for (let j = 0; j < trimmedTargetLines.length; j++) {
      if (contentLines[i + j].trimEnd() !== trimmedTargetLines[j]) {
        ok = false;
        break;
      }
    }
    if (ok) matchStartLines.push(i);
  }

  if (matchStartLines.length === 1) {
    const startIdx = matchStartLines[0];
    const replacementLines = normReplacement.split('\n');
    const updatedLines = [
      ...contentLines.slice(0, startIdx),
      ...replacementLines,
      ...contentLines.slice(startIdx + trimmedTargetLines.length),
    ];
    const updatedNorm = updatedLines.join('\n');
    return dominantEol === '\r\n' ? updatedNorm.replace(/\n/g, '\r\n') : updatedNorm;
  }

  if (matchStartLines.length > 1) {
    const lineNums = matchStartLines.map((i) => i + 1);
    throw new Error(
      `Target text matches multiple locations in "${relPath}" (lines: ${lineNums.join(', ')}). Include more surrounding context.`
    );
  }

  throw new Error(
    `Target text was not found in "${relPath}". Read the file again and provide an exact match.`
  );
}

function buildCompactDiff(originalText, proposedText, maxLines = 120) {
  const oldLines = String(originalText ?? '').split(/\r?\n/);
  const newLines = String(proposedText ?? '').split(/\r?\n/);

  let start = 0;
  while (
    start < oldLines.length &&
    start < newLines.length &&
    oldLines[start] === newLines[start]
  ) {
    start++;
  }

  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= start && newEnd >= start && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd--;
    newEnd--;
  }

  const out = [];
  const ctxBefore = Math.max(0, start - 2);
  for (let i = ctxBefore; i < start; i++) {
    out.push(`  ${oldLines[i]}`);
  }
  for (let i = start; i <= oldEnd; i++) {
    out.push(`- ${oldLines[i]}`);
  }
  for (let i = start; i <= newEnd; i++) {
    out.push(`+ ${newLines[i]}`);
  }
  const ctxAfterEnd = Math.min(oldLines.length - 1, oldEnd + 2);
  for (let i = oldEnd + 1; i <= ctxAfterEnd; i++) {
    out.push(`  ${oldLines[i]}`);
  }

  if (out.length === 0) return '(no changes)';
  if (out.length > maxLines) {
    return `${out.slice(0, maxLines).join('\n')}\n... (${out.length - maxLines} more lines)`;
  }
  return out.join('\n');
}

export async function prepareToolPreview(name, args, workspaceRoot) {
  if (name === 'edit_file') {
    const { absPath, relPath } = resolveWorkspacePath(workspaceRoot, args?.path);
    let originalContent;
    try {
      originalContent = await fs.readFile(absPath, 'utf8');
    } catch {
      throw new Error(`File not found: ${relPath}`);
    }

    const proposedContent = matchAndReplaceSnippet(
      originalContent,
      args?.target,
      args?.replacement,
      relPath
    );

    return {
      kind: 'diff',
      targetPath: relPath,
      absPath,
      originalContent,
      proposedContent,
      diffPreview: buildCompactDiff(originalContent, proposedContent),
    };
  }

  if (name === 'multi_edit_file') {
    const { absPath, relPath } = resolveWorkspacePath(workspaceRoot, args?.path);
    const edits = Array.isArray(args?.edits) ? args.edits : [];
    if (edits.length === 0) {
      throw new Error('multi_edit_file requires a non-empty "edits" array.');
    }

    let originalContent;
    try {
      originalContent = await fs.readFile(absPath, 'utf8');
    } catch {
      throw new Error(`File not found: ${relPath}`);
    }

    let working = originalContent;
    for (let i = 0; i < edits.length; i++) {
      const e = edits[i];
      try {
        working = matchAndReplaceSnippet(working, e?.target, e?.replacement, relPath);
      } catch (err) {
        throw new Error(`Edit #${i + 1} failed: ${err?.message}`);
      }
    }

    return {
      kind: 'diff',
      targetPath: relPath,
      absPath,
      originalContent,
      proposedContent: working,
      diffPreview: buildCompactDiff(originalContent, working),
    };
  }

  if (name === 'write_file') {
    const { absPath, relPath } = resolveWorkspacePath(workspaceRoot, args?.path);
    const proposedContent = String(args?.content ?? '');
    let originalContent = '';
    let isNew = false;
    try {
      originalContent = await fs.readFile(absPath, 'utf8');
    } catch {
      isNew = true;
    }

    return {
      kind: 'diff',
      isNew,
      targetPath: relPath,
      absPath,
      originalContent,
      proposedContent,
      diffPreview: buildCompactDiff(originalContent, proposedContent),
    };
  }

  if (name === 'delete_file') {
    const { absPath, relPath } = resolveWorkspacePath(workspaceRoot, args?.path);
    let originalContent;
    try {
      const stat = await fs.stat(absPath);
      if (!stat.isFile()) {
        throw new Error(`"${relPath}" is not a file.`);
      }
      originalContent = await fs.readFile(absPath, 'utf8');
    } catch (err) {
      if (err?.message?.includes('not a file')) throw err;
      throw new Error(`File not found: ${relPath}`);
    }

    return {
      kind: 'diff',
      isDelete: true,
      targetPath: relPath,
      absPath,
      originalContent,
      proposedContent: '',
      diffPreview: buildCompactDiff(originalContent, ''),
    };
  }

  if (name === 'run_command') {
    const command = String(args?.command || '').trim();
    if (!command) {
      throw new Error('run_command requires a non-empty "command" string.');
    }
    const { absPath, relPath } = resolveWorkspacePath(workspaceRoot, args?.cwd || '.');
    return {
      kind: 'command',
      command,
      cwd: relPath,
      absCwd: absPath,
    };
  }

  return null;
}

async function applyFileWrite(absPath, newContent, vscodeApi) {
  await fs.mkdir(path.dirname(absPath), { recursive: true });
  if (vscodeApi?.WorkspaceEdit && vscodeApi?.Uri && vscodeApi?.workspace) {
    const uri = vscodeApi.Uri.file(absPath);
    const edit = new vscodeApi.WorkspaceEdit();
    let exists = true;
    try {
      await fs.access(absPath);
    } catch {
      exists = false;
    }

    if (!exists) {
      edit.createFile(uri, { ignoreIfExists: true });
      edit.insert(uri, new vscodeApi.Position(0, 0), newContent);
      await vscodeApi.workspace.applyEdit(edit);
      const doc = await vscodeApi.workspace.openTextDocument(uri);
      await doc.save();
      return;
    }

    const doc = await vscodeApi.workspace.openTextDocument(uri);
    const lastLine = Math.max(0, doc.lineCount - 1);
    const endPos = doc.lineAt(lastLine).range.end;
    const fullRange = new vscodeApi.Range(new vscodeApi.Position(0, 0), endPos);
    edit.replace(uri, fullRange, newContent);
    await vscodeApi.workspace.applyEdit(edit);
    await doc.save();
    return;
  }

  await fs.writeFile(absPath, newContent, 'utf8');
}

async function applyFileDelete(absPath, vscodeApi) {
  if (vscodeApi?.workspace?.fs && vscodeApi?.Uri) {
    await vscodeApi.workspace.fs.delete(vscodeApi.Uri.file(absPath), { useTrash: false });
    return;
  }
  await fs.rm(absPath, { force: true });
}

async function runListFiles(args, workspaceRoot) {
  const { absPath, relPath } = resolveWorkspacePath(workspaceRoot, args?.path || '.');
  const maxDepth = Math.min(6, Math.max(1, Number(args?.maxDepth) || 3));
  const results = [];
  const MAX_ITEMS = 200;

  async function walk(dir, relPrefix, depth) {
    if (results.length >= MAX_ITEMS || depth > maxDepth) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    for (const entry of entries) {
      if (results.length >= MAX_ITEMS) break;
      if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue;
      const itemRel = relPrefix === '.' ? entry.name : `${relPrefix}/${entry.name}`;
      if (entry.isDirectory()) {
        results.push(`${itemRel}/`);
        await walk(path.join(dir, entry.name), itemRel, depth + 1);
      } else {
        results.push(itemRel);
      }
    }
  }

  const stat = await fs.stat(absPath);
  if (!stat.isDirectory()) {
    return `${relPath} (file)`;
  }

  await walk(absPath, relPath, 1);
  if (results.length === 0) return `(empty directory: ${relPath})`;
  const suffix = results.length >= MAX_ITEMS ? `\n... (truncated at ${MAX_ITEMS} entries)` : '';
  return results.join('\n') + suffix;
}

async function runFindByName(args, workspaceRoot) {
  const pattern = String(args?.pattern || '').trim();
  if (!pattern) throw new Error('find_by_name requires a non-empty "pattern".');
  const { absPath } = resolveWorkspacePath(workspaceRoot, args?.path || '.');
  const hasWildcard = /[*?]/.test(pattern);
  const regex = hasWildcard ? globToRegExp(pattern) : null;
  const lowerPattern = pattern.toLowerCase();

  const matches = [];
  const MAX_RESULTS = 100;

  async function walk(dir, depth) {
    if (matches.length >= MAX_RESULTS || depth > 8) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (matches.length >= MAX_RESULTS) break;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        await walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile()) {
        const abs = path.join(dir, entry.name);
        const rel = path.relative(workspaceRoot, abs).replace(/\\/g, '/');
        const hit = regex
          ? regex.test(entry.name) || regex.test(rel)
          : rel.toLowerCase().includes(lowerPattern);
        if (hit) matches.push(rel);
      }
    }
  }

  await walk(absPath, 0);
  if (matches.length === 0) return `No files matched "${pattern}".`;
  const suffix = matches.length >= MAX_RESULTS ? `\n... (truncated at ${MAX_RESULTS} results)` : '';
  return matches.join('\n') + suffix;
}

async function runReadFile(args, workspaceRoot) {
  const { absPath, relPath } = resolveWorkspacePath(workspaceRoot, args?.path);
  const buf = await fs.readFile(absPath);
  // Binary guard on first 4KB
  const sample = buf.subarray(0, 4096);
  if (sample.includes(0)) {
    return `File "${relPath}" appears to be binary (${buf.length} bytes) and cannot be displayed as text.`;
  }

  const raw = buf.toString('utf8');
  const lines = raw.split(/\r?\n/);

  const startLine = Math.max(1, Number(args?.startLine) || 1);
  const maxAllowedEnd = startLine + 499;
  const requestedEnd = Number(args?.endLine)
    ? Math.min(lines.length, Number(args.endLine))
    : lines.length;
  const endLine = Math.min(requestedEnd, maxAllowedEnd, lines.length);

  if (startLine > lines.length) {
    return `File "${relPath}" only has ${lines.length} lines.`;
  }

  const slice = lines.slice(startLine - 1, endLine);
  let output = slice.map((line, i) => `${startLine + i}: ${line}`).join('\n');
  if (output.length > 40 * 1024) {
    output = `${output.slice(0, 40 * 1024)}\n... (truncated at 40 KB)`;
  }
  const footer =
    endLine < lines.length
      ? `\n\n[Showing lines ${startLine}-${endLine} of ${lines.length}. Pass startLine/endLine to read more.]`
      : '';
  return output + footer;
}

async function runGrepSearch(args, workspaceRoot) {
  const query = String(args?.query || '');
  if (!query) throw new Error('grep_search requires a non-empty "query".');
  const { absPath } = resolveWorkspacePath(workspaceRoot, args?.path || '.');
  const isRegex = Boolean(args?.isRegex);
  const includeFilter = args?.includePattern ? globToRegExp(args.includePattern) : null;

  const regex = isRegex ? new RegExp(query, 'i') : null;
  const queryLower = query.toLowerCase();

  const matches = [];
  const MAX_MATCHES = 60;
  const MAX_FILE_BYTES = 512 * 1024;

  async function scanFile(filePath) {
    if (matches.length >= MAX_MATCHES) return;
    if (includeFilter) {
      const base = path.basename(filePath);
      const relCheck = path.relative(workspaceRoot, filePath).replace(/\\/g, '/');
      if (!includeFilter.test(base) && !includeFilter.test(relCheck)) return;
    }

    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch {
      return;
    }
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return;

    let content;
    try {
      content = await fs.readFile(filePath, 'utf8');
    } catch {
      return;
    }
    if (content.includes('\u0000')) return;

    const rel = path.relative(workspaceRoot, filePath).replace(/\\/g, '/');
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const hit = regex ? regex.test(line) : line.toLowerCase().includes(queryLower);
      if (hit) {
        matches.push(`${rel}:${i + 1}: ${line.slice(0, 220)}`);
        if (matches.length >= MAX_MATCHES) break;
      }
    }
  }

  async function walk(targetPath) {
    if (matches.length >= MAX_MATCHES) return;
    const stat = await fs.stat(targetPath);
    if (stat.isFile()) {
      await scanFile(targetPath);
      return;
    }
    if (!stat.isDirectory()) return;
    const entries = await fs.readdir(targetPath, { withFileTypes: true });
    for (const entry of entries) {
      if (matches.length >= MAX_MATCHES) break;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        await walk(path.join(targetPath, entry.name));
      } else if (entry.isFile()) {
        await scanFile(path.join(targetPath, entry.name));
      }
    }
  }

  await walk(absPath);
  if (matches.length === 0) return `No matches found for "${query}".`;
  const suffix = matches.length >= MAX_MATCHES ? `\n... (truncated at ${MAX_MATCHES} matches)` : '';
  return matches.join('\n') + suffix;
}

function runGetDiagnostics(args, workspaceRoot, vscodeApi) {
  if (!vscodeApi?.languages?.getDiagnostics) {
    return 'Diagnostics API unavailable outside VS Code host.';
  }
  let filterAbs = null;
  if (args?.path) {
    filterAbs = resolveWorkspacePath(workspaceRoot, args.path).absPath.toLowerCase();
  }

  const all = vscodeApi.languages.getDiagnostics();
  const severityNames = {
    0: 'Error',
    1: 'Warning',
    2: 'Info',
    3: 'Hint',
  };

  const lines = [];
  for (const [uri, diags] of all) {
    if (!diags || diags.length === 0) continue;
    if (filterAbs && uri.fsPath.toLowerCase() !== filterAbs) continue;
    const rel = path.relative(workspaceRoot, uri.fsPath).replace(/\\/g, '/');
    for (const d of diags) {
      if (d.severity > 1) continue;
      const lineNo = (d.range?.start?.line ?? 0) + 1;
      const sev = severityNames[d.severity] || 'Issue';
      lines.push(`${rel}:${lineNo} [${sev}] ${d.message}`);
      if (lines.length >= 80) break;
    }
    if (lines.length >= 80) break;
  }

  return lines.length > 0 ? lines.join('\n') : 'No errors or warnings found in workspace.';
}

export function killProcessTree(child) {
  if (!child || !child.pid) return;
  try {
    if (process.platform === 'win32') {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('error', () => {});
    } else {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }
  } catch {
    // Ignore errors when process already exited
  }
}

function runShellCommand(command, absCwd, signal, onOutput) {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const child = spawn(command, {
      cwd: absCwd,
      shell: true,
      detached: !isWin,
      windowsHide: true,
      env: process.env,
    });

    const MAX_OUT = 16 * 1024;
    let combined = '';
    let truncated = false;
    let timedOut = false;

    const append = (chunk) => {
      if (truncated) return;
      combined += chunk.toString('utf8');
      if (combined.length > MAX_OUT) {
        combined = `${combined.slice(0, MAX_OUT)}\n... (output truncated at 16 KB)`;
        truncated = true;
      }
      onOutput?.(combined);
    };

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, 60000);

    const onAbort = () => {
      killProcessTree(child);
    };
    if (signal) {
      if (signal.aborted) {
        killProcessTree(child);
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    child.on('error', (err) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(`Command error: ${err?.message || 'failed to spawn'}`);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      const statusNote = timedOut
        ? 'Command timed out after 60s.'
        : `Exit code: ${code ?? 0}`;
      resolve(`${statusNote}\n${combined.trim()}`);
    });
  });
}

async function runGitStatus(args, workspaceRoot, signal) {
  const { absPath } = resolveWorkspacePath(workspaceRoot, '.');
  const includeDiffStat = args?.includeDiffStat !== false;
  const statusOut = await runShellCommand('git status --short -b', absPath, signal);
  if (!includeDiffStat) return statusOut;
  const diffOut = await runShellCommand('git diff --stat', absPath, signal);
  return `${statusOut}\n\n[git diff --stat]\n${diffOut}`;
}

export async function executeTool(
  name,
  args,
  { workspaceRoot, vscodeApi, signal, preview, onOutput, onPlanUpdate, checkpointManager, turnId }
) {
  switch (name) {
    case 'list_files':
      return runListFiles(args, workspaceRoot);
    case 'find_by_name':
      return runFindByName(args, workspaceRoot);
    case 'read_file':
      return runReadFile(args, workspaceRoot);
    case 'grep_search':
      return runGrepSearch(args, workspaceRoot);
    case 'get_diagnostics':
      return runGetDiagnostics(args, workspaceRoot, vscodeApi);
    case 'git_status':
      return runGitStatus(args, workspaceRoot, signal);
    case 'update_plan': {
      const steps = Array.isArray(args?.steps)
        ? args.steps
            .filter((s) => s && typeof s.title === 'string')
            .map((s) => ({
              title: s.title.trim(),
              status: s.status || 'pending',
            }))
        : [];
      onPlanUpdate?.(steps);
      return `Plan updated (${steps.length} steps).`;
    }
    case 'edit_file':
    case 'multi_edit_file': {
      const prepared = preview || (await prepareToolPreview(name, args, workspaceRoot));
      if (checkpointManager && turnId) {
        await checkpointManager.recordBeforeWrite(turnId, prepared.absPath, prepared.targetPath);
      }
      await applyFileWrite(prepared.absPath, prepared.proposedContent, vscodeApi);
      if (checkpointManager && turnId) {
        checkpointManager.recordAction(turnId, prepared.absPath, 'modified');
      }
      return `Edited ${prepared.targetPath} successfully.`;
    }
    case 'write_file': {
      const prepared = preview || (await prepareToolPreview('write_file', args, workspaceRoot));
      if (checkpointManager && turnId) {
        await checkpointManager.recordBeforeWrite(turnId, prepared.absPath, prepared.targetPath);
      }
      await applyFileWrite(prepared.absPath, prepared.proposedContent, vscodeApi);
      if (checkpointManager && turnId) {
        checkpointManager.recordAction(
          turnId,
          prepared.absPath,
          prepared.isNew ? 'created' : 'modified'
        );
      }
      return `${prepared.isNew ? 'Created' : 'Updated'} ${prepared.targetPath} successfully.`;
    }
    case 'delete_file': {
      const prepared = preview || (await prepareToolPreview('delete_file', args, workspaceRoot));
      if (checkpointManager && turnId) {
        await checkpointManager.recordBeforeWrite(turnId, prepared.absPath, prepared.targetPath);
      }
      await applyFileDelete(prepared.absPath, vscodeApi);
      if (checkpointManager && turnId) {
        checkpointManager.recordAction(turnId, prepared.absPath, 'deleted');
      }
      return `Deleted ${prepared.targetPath} successfully.`;
    }
    case 'run_command': {
      const prepared = preview || (await prepareToolPreview('run_command', args, workspaceRoot));
      return runShellCommand(prepared.command, prepared.absCwd, signal, onOutput);
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

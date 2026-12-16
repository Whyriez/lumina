import fs from 'node:fs/promises';
import path from 'node:path';

const RULE_FILES = [
  'AGENTS.md',
  'CLAUDE.md',
  '.lumina/rules.md',
  '.github/copilot-instructions.md',
  '.cursorrules',
];

const SKILL_DIRS = ['.lumina/skills', '.agents/skills'];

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

function parseFrontmatter(content) {
  const match = String(content || '').match(/^---\s*\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    if (key) meta[key] = val;
  }
  return meta;
}

export async function loadProjectContext(workspaceRoot) {
  if (!workspaceRoot) {
    return { ruleFiles: [], rulesText: '', skills: [] };
  }

  const MAX_RULES_CHARS = 12000;
  let totalChars = 0;
  const ruleFiles = [];
  const ruleChunks = [];

  for (const rel of RULE_FILES) {
    if (totalChars >= MAX_RULES_CHARS) break;
    try {
      const text = await fs.readFile(path.join(workspaceRoot, rel), 'utf8');
      const trimmed = text.trim();
      if (!trimmed) continue;
      const remaining = MAX_RULES_CHARS - totalChars;
      const slice = trimmed.length > remaining ? `${trimmed.slice(0, remaining)}\n... (truncated)` : trimmed;
      totalChars += slice.length;
      ruleFiles.push(rel);
      ruleChunks.push(`### ${rel}\n${slice}`);
    } catch {
      // Ignore missing rule file
    }
  }

  const skills = [];
  const seenSkillNames = new Set();

  for (const skillBase of SKILL_DIRS) {
    const absDir = path.join(workspaceRoot, skillBase);
    let entries;
    try {
      entries = await fs.readdir(absDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const relSkillPath = `${skillBase}/${entry.name}/SKILL.md`;
      try {
        const content = await fs.readFile(path.join(workspaceRoot, relSkillPath), 'utf8');
        const meta = parseFrontmatter(content);
        const name = meta.name || entry.name;
        if (seenSkillNames.has(name)) continue;
        seenSkillNames.add(name);
        skills.push({
          name,
          path: relSkillPath,
          description: meta.description || '',
        });
      } catch {
        // Ignore folders without SKILL.md
      }
    }
  }

  return {
    ruleFiles,
    rulesText: ruleChunks.join('\n\n'),
    skills,
  };
}

export async function listWorkspaceFilesQuick(workspaceRoot, maxFiles = 400) {
  if (!workspaceRoot) return [];
  const files = [];

  async function walk(dir, relPrefix, depth) {
    if (files.length >= maxFiles || depth > 7) return;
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
      if (files.length >= maxFiles) break;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        const nextPrefix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        await walk(path.join(dir, entry.name), nextPrefix, depth + 1);
      } else if (entry.isFile()) {
        files.push(relPrefix ? `${relPrefix}/${entry.name}` : entry.name);
      }
    }
  }

  await walk(workspaceRoot, '', 0);
  return files;
}

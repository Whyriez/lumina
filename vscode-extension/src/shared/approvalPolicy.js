export const PRESET_PERMISSIONS = {
  strict: {
    reads: false,
    edits: false,
    deletes: false,
    commands: false,
    mcp: false,
  },
  ask: {
    reads: true,
    edits: false,
    deletes: false,
    commands: false,
    mcp: false,
  },
  'auto-edits': {
    reads: true,
    edits: true,
    deletes: false,
    commands: false,
    mcp: false,
  },
  'full-auto': {
    reads: true,
    edits: true,
    deletes: true,
    commands: true,
    mcp: true,
  },
};

export const APPROVAL_PRESETS = [
  {
    id: 'strict',
    label: 'Strict',
    shortLabel: 'Strict',
    description: 'Ask permission before every tool, including file reads',
    permissions: { ...PRESET_PERMISSIONS.strict },
  },
  {
    id: 'ask',
    label: 'Ask',
    shortLabel: 'Ask',
    description: 'Auto-approve read-only inspection; ask before edits & commands',
    permissions: { ...PRESET_PERMISSIONS.ask },
  },
  {
    id: 'auto-edits',
    label: 'Auto Edits',
    shortLabel: 'Auto Edits',
    description: 'Auto-approve reads & file edits; ask before delete, terminal & MCP',
    permissions: { ...PRESET_PERMISSIONS['auto-edits'] },
  },
  {
    id: 'full-auto',
    label: 'Full Auto',
    shortLabel: 'Full Auto',
    description: 'Auto-approve all workspace tools, terminal commands & MCP calls',
    permissions: { ...PRESET_PERMISSIONS['full-auto'] },
  },
];

export const APPROVAL_CATEGORIES = [
  {
    key: 'reads',
    label: 'Read & search files',
    description: 'list, read, find, search, diagnostics, git status',
  },
  {
    key: 'edits',
    label: 'Edit & create files',
    description: 'edit_file, multi_edit_file, write_file',
  },
  {
    key: 'deletes',
    label: 'Delete files',
    description: 'delete_file',
  },
  {
    key: 'commands',
    label: 'Run terminal commands',
    description: 'run_command',
  },
  {
    key: 'mcp',
    label: 'MCP server tools',
    description: 'tools provided by connected MCP servers',
  },
];

const EDIT_TOOLS = new Set(['edit_file', 'multi_edit_file', 'write_file']);

export function normalizeAutoApprove(raw, fallbackReads = true) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    reads: typeof src.reads === 'boolean' ? src.reads : Boolean(fallbackReads),
    edits: Boolean(src.edits),
    deletes: Boolean(src.deletes),
    commands: Boolean(src.commands),
    mcp: Boolean(src.mcp),
  };
}

export function inferApprovalPolicy(autoApprove) {
  const norm = normalizeAutoApprove(autoApprove, true);
  for (const preset of APPROVAL_PRESETS) {
    const p = preset.permissions;
    if (
      norm.reads === p.reads &&
      norm.edits === p.edits &&
      norm.deletes === p.deletes &&
      norm.commands === p.commands &&
      norm.mcp === p.mcp
    ) {
      return preset.id;
    }
  }
  return 'custom';
}

export function resolveApprovalSettings({
  rawPolicy,
  hasExplicitPolicy = false,
  rawAutoApprove,
  rawAutoApproveReads,
} = {}) {
  if (rawPolicy && PRESET_PERMISSIONS[rawPolicy]) {
    if (!hasExplicitPolicy && rawPolicy === 'ask' && rawAutoApproveReads === false) {
      return {
        approvalPolicy: 'strict',
        autoApprove: { ...PRESET_PERMISSIONS.strict },
        autoApproveReads: false,
      };
    }
    const perms = { ...PRESET_PERMISSIONS[rawPolicy] };
    return {
      approvalPolicy: rawPolicy,
      autoApprove: perms,
      autoApproveReads: perms.reads,
    };
  }

  const fallbackReads = rawAutoApproveReads !== false;
  const autoApprove = normalizeAutoApprove(rawAutoApprove, fallbackReads);
  const approvalPolicy = inferApprovalPolicy(autoApprove);
  return {
    approvalPolicy,
    autoApprove,
    autoApproveReads: autoApprove.reads,
  };
}

export function getToolApprovalCategory(toolName, { isMcp = false, isReadOnly = false } = {}) {
  if (isMcp) return 'mcp';
  if (isReadOnly) return 'reads';
  if (EDIT_TOOLS.has(toolName)) return 'edits';
  if (toolName === 'delete_file') return 'deletes';
  if (toolName === 'run_command') return 'commands';
  return 'edits';
}

export function shouldAutoApproveTool({
  toolName,
  isMcp = false,
  isReadOnly = false,
  mcpAutoApproved = false,
  settings = {},
  sessionAllowedTools = null,
} = {}) {
  if (sessionAllowedTools && sessionAllowedTools.has(toolName)) {
    return true;
  }

  let perms;
  if (settings.autoApprove && typeof settings.autoApprove === 'object') {
    perms = normalizeAutoApprove(settings.autoApprove, settings.autoApproveReads !== false);
  } else if (settings.approvalPolicy && PRESET_PERMISSIONS[settings.approvalPolicy]) {
    perms = PRESET_PERMISSIONS[settings.approvalPolicy];
  } else {
    perms = {
      reads: settings.autoApproveReads !== false,
      edits: false,
      deletes: false,
      commands: false,
      mcp: false,
    };
  }

  if (isMcp) {
    return Boolean(mcpAutoApproved || perms.mcp);
  }

  const cat = getToolApprovalCategory(toolName, { isMcp: false, isReadOnly });
  return Boolean(perms[cat]);
}

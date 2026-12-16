import React, { memo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FilePlus2,
  FileSearch,
  FolderTree,
  GitBranch,
  GitCompare,
  ListChecks,
  Loader2,
  Plug,
  Search,
  ShieldAlert,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';

function getToolMeta(tool) {
  const args = tool.args || {};
  if (tool.isMcp || String(tool.name).startsWith('mcp__')) {
    const label = tool.mcpServer
      ? `MCP · ${tool.mcpServer}/${tool.mcpTool}`
      : tool.name;
    const argPreview = Object.values(args)
      .filter((v) => typeof v === 'string' || typeof v === 'number')
      .slice(0, 2)
      .join(', ');
    return { icon: Plug, label, target: argPreview };
  }

  switch (tool.name) {
    case 'list_files':
      return { icon: FolderTree, label: 'List files', target: args.path || '.' };
    case 'find_by_name':
      return { icon: FileSearch, label: 'Find files', target: args.pattern || '' };
    case 'read_file':
      return { icon: FileCode2, label: 'Read file', target: args.path || '' };
    case 'grep_search':
      return { icon: Search, label: 'Search', target: args.query || '' };
    case 'get_diagnostics':
      return { icon: AlertCircle, label: 'Problems', target: args.path || 'workspace' };
    case 'git_status':
      return { icon: GitBranch, label: 'Git status', target: '' };
    case 'update_plan':
      return {
        icon: ListChecks,
        label: 'Update plan',
        target: Array.isArray(args.steps) ? `${args.steps.length} steps` : '',
      };
    case 'edit_file':
      return { icon: FileCode2, label: 'Edit file', target: args.path || '' };
    case 'multi_edit_file':
      return {
        icon: FileCode2,
        label: `Multi-edit (${Array.isArray(args.edits) ? args.edits.length : 0})`,
        target: args.path || '',
      };
    case 'write_file':
      return {
        icon: FilePlus2,
        label: tool.preview?.isNew ? 'Create file' : 'Write file',
        target: args.path || '',
      };
    case 'delete_file':
      return { icon: Trash2, label: 'Delete file', target: args.path || '' };
    case 'run_command':
      return { icon: Terminal, label: 'Run command', target: args.command || '' };
    default:
      return { icon: Terminal, label: tool.name, target: '' };
  }
}

function getStatusBadge(status) {
  switch (status) {
    case 'running':
      return { cls: 'running', text: 'Running' };
    case 'awaiting_approval':
      return { cls: 'approval', text: 'Needs Approval' };
    case 'done':
      return { cls: 'done', text: 'Done' };
    case 'rejected':
      return { cls: 'rejected', text: 'Rejected' };
    case 'error':
      return { cls: 'error', text: 'Error' };
    default:
      return { cls: 'done', text: status };
  }
}

const ToolCallCard = memo(function ToolCallCard({
  tool,
  onApprove,
  onAllowSession,
  onReject,
  onOpenDiff,
  onOpenFile,
}) {
  const [expanded, setExpanded] = useState(tool.status === 'awaiting_approval');
  const meta = getToolMeta(tool);
  const Icon = meta.icon;
  const badge = getStatusBadge(tool.status);

  const hasDiff = tool.preview?.kind === 'diff';
  const hasCommand = tool.preview?.kind === 'command';
  const hasDetails =
    Boolean(tool.output) ||
    hasDiff ||
    hasCommand ||
    tool.isMcp ||
    tool.status === 'awaiting_approval';
  const canOpenFile =
    ['read_file', 'edit_file', 'multi_edit_file', 'write_file'].includes(tool.name) &&
    meta.target;

  const isOpen = tool.status === 'awaiting_approval' ? true : expanded;

  return (
    <div className={`tool-card status-${badge.cls}`}>
      <div
        className="tool-card-header"
        onClick={() => hasDetails && setExpanded((prev) => !prev)}
      >
        <div className="tool-card-left">
          {tool.status === 'running' ? (
            <Loader2 size={13} className="spin tool-icon" />
          ) : tool.status === 'awaiting_approval' ? (
            <ShieldAlert size={13} className="tool-icon approval" />
          ) : (
            <Icon size={13} className="tool-icon" />
          )}
          <span className="tool-label">{meta.label}</span>
          {meta.target && (
            <span
              className={`tool-target ${canOpenFile ? 'clickable' : ''}`}
              title={meta.target}
              onClick={(e) => {
                if (!canOpenFile) return;
                e.stopPropagation();
                onOpenFile?.(meta.target);
              }}
            >
              {meta.target}
            </span>
          )}
        </div>

        <div className="tool-card-right">
          <span className={`tool-badge ${badge.cls}`}>{badge.text}</span>
          {hasDetails && (
            <span className="tool-chevron">
              {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </span>
          )}
        </div>
      </div>

      {isOpen && hasDetails && (
        <div className="tool-card-body">
          {tool.status === 'awaiting_approval' && !hasDiff && !hasCommand && tool.rawArgs && (
            <pre className="tool-output">{tool.rawArgs}</pre>
          )}

          {hasDiff && tool.preview?.diffPreview && (
            <div className="tool-diff-box">
              {tool.preview.diffPreview.split('\n').map((line, idx) => {
                const cls = line.startsWith('+ ')
                  ? 'add'
                  : line.startsWith('- ')
                    ? 'del'
                    : 'ctx';
                return (
                  <div key={idx} className={`diff-line ${cls}`}>
                    {line}
                  </div>
                );
              })}
            </div>
          )}

          {hasCommand && (
            <div className="tool-command-preview">
              <code>$ {tool.preview.command}</code>
              {tool.preview.cwd && tool.preview.cwd !== '.' && (
                <span className="tool-cwd">cwd: {tool.preview.cwd}</span>
              )}
            </div>
          )}

          {tool.output && <pre className="tool-output">{tool.output}</pre>}

          {(hasDiff || tool.status === 'awaiting_approval') && (
            <div className="tool-actions-bar">
              {hasDiff && (
                <button
                  type="button"
                  className="btn-secondary small"
                  onClick={() => onOpenDiff?.(tool)}
                >
                  <GitCompare size={12} />
                  <span>Open Diff</span>
                </button>
              )}

              {tool.status === 'awaiting_approval' && (
                <div className="approval-buttons">
                  <button
                    type="button"
                    className="btn-danger-outline small"
                    onClick={() => onReject?.(tool.id)}
                  >
                    <X size={12} />
                    <span>Reject</span>
                  </button>
                  <button
                    type="button"
                    className="btn-secondary small"
                    onClick={() => onAllowSession?.(tool)}
                    title="Approve now and allow this tool for the rest of this session"
                  >
                    <span>Allow in Session</span>
                  </button>
                  <button
                    type="button"
                    className="btn-primary small"
                    onClick={() => onApprove?.(tool.id)}
                  >
                    <Check size={12} />
                    <span>Approve</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
});

export default ToolCallCard;

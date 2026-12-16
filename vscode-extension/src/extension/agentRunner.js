import fs from 'node:fs/promises';
import path from 'node:path';
import { streamChatCompletion } from './apiClient.js';
import { loadProjectContext } from './projectContext.js';
import { shouldAutoApproveTool } from '../shared/approvalPolicy.js';
import {
  AGENT_TOOL_DEFINITIONS,
  READ_ONLY_TOOLS,
  executeTool,
  prepareToolPreview,
  resolveWorkspacePath,
} from './tools.js';

const MAX_CONTEXT_CHARS = 140000;
const STREAM_THROTTLE_MS = 32;

function buildSystemPrompt({
  mode,
  workspaceRoot,
  customSystemPrompt,
  editorContext,
  projectContext,
}) {
  const parts = [];
  const workspaceName = workspaceRoot ? path.basename(workspaceRoot) : 'none';

  if (mode === 'plan') {
    parts.push(
      [
        'You are Lumina in **Plan Mode** (read-only Architect) operating inside Visual Studio Code.',
        `Workspace folder: "${workspaceName}" (OS: ${process.platform}).`,
        'Guidelines:',
        '- Explore the codebase thoroughly using read-only tools (`list_files`, `find_by_name`, `read_file`, `grep_search`, `get_diagnostics`, `git_status`, and read-only MCP tools).',
        '- You cannot edit files or run mutating commands in Plan Mode.',
        '- Use `update_plan` to track your investigation/design steps, then deliver a crisp, actionable implementation plan referencing exact file paths and symbol names you observed.',
      ].join('\n')
    );
  } else if (mode === 'agent') {
    parts.push(
      [
        'You are Lumina, an autonomous AI coding agent operating inside Visual Studio Code.',
        `Workspace folder: "${workspaceName}" (OS: ${process.platform}).`,
        'Guidelines:',
        '- Inspect the codebase using `list_files`, `find_by_name`, `read_file`, `grep_search`, `get_diagnostics`, or `git_status` before making assumptions.',
        '- Always read a file with `read_file` before calling `edit_file` or `multi_edit_file` so your `target` snippet matches uniquely.',
        '- For multi-step tasks, use `update_plan` to keep the user informed of your progress.',
        '- Prefer minimal, surgical edits (`edit_file` / `multi_edit_file`) over rewriting entire files.',
        '- After editing code, verify your changes (e.g. `get_diagnostics` or `run_command` tests) and report only what you directly observed.',
      ].join('\n')
    );
  } else {
    parts.push('You are Lumina, a concise and helpful AI coding assistant in Visual Studio Code.');
  }

  if (projectContext?.rulesText) {
    parts.push(`Project Instructions & Rules:\n${projectContext.rulesText}`);
  }

  if (projectContext?.skills?.length > 0) {
    const skillLines = projectContext.skills.map(
      (s) => `- ${s.name} (${s.path}): ${s.description || 'Workspace skill'}`
    );
    parts.push(
      `Available Workspace Skills (use read_file on a skill path when relevant):\n${skillLines.join('\n')}`
    );
  }

  if (customSystemPrompt && String(customSystemPrompt).trim()) {
    parts.push(`User instructions:\n${String(customSystemPrompt).trim()}`);
  }

  if (editorContext) {
    const ctxLines = ['Current VS Code editor context:'];
    if (editorContext.activeFile?.path) {
      ctxLines.push(
        `- Active file: ${editorContext.activeFile.path} (${editorContext.activeFile.languageId || 'text'})`
      );
      if (editorContext.activeFile.content && !editorContext.selection?.text) {
        ctxLines.push(
          `Active file snippet:\n\`\`\`${editorContext.activeFile.languageId || ''}\n${editorContext.activeFile.content}\n\`\`\``
        );
      }
    }
    if (editorContext.selection?.text) {
      ctxLines.push(
        `- Selected lines ${editorContext.selection.startLine}-${editorContext.selection.endLine} in ${editorContext.selection.path}:\n\`\`\`${editorContext.selection.languageId || ''}\n${editorContext.selection.text}\n\`\`\``
      );
    }
    if (editorContext.diagnostics?.length > 0) {
      ctxLines.push(
        `- Current Problems:\n${editorContext.diagnostics.slice(0, 20).join('\n')}`
      );
    }
    if (ctxLines.length > 1) {
      parts.push(ctxLines.join('\n'));
    }
  }

  return parts.join('\n\n');
}

async function resolveMentionsInText(text, workspaceRoot) {
  if (!workspaceRoot || !text) return '';
  const mentionRegex = /(?:^|\s)@([A-Za-z0-9_.\-/\\]+)/g;
  const seen = new Set();
  const resolvedSnippets = [];
  let match;

  while ((match = mentionRegex.exec(text)) !== null) {
    const rawRel = match[1].replace(/\\/g, '/');
    if (seen.has(rawRel) || resolvedSnippets.length >= 5) continue;
    seen.add(rawRel);

    try {
      const { absPath, relPath } = resolveWorkspacePath(workspaceRoot, rawRel);
      const stat = await fs.stat(absPath);
      if (!stat.isFile() || stat.size > 256 * 1024) continue;
      const content = await fs.readFile(absPath, 'utf8');
      if (content.includes('\u0000')) continue;
      const capped =
        content.length > 16000 ? `${content.slice(0, 16000)}\n... (truncated)` : content;
      resolvedSnippets.push(`Referenced file \`${relPath}\`:\n\`\`\`\n${capped}\n\`\`\``);
    } catch {
      // Ignore unresolved @mention
    }
  }

  return resolvedSnippets.join('\n\n');
}

async function formatUserContent(msg, workspaceRoot, resolveMentions = false) {
  let text = String(msg.apiContent ?? msg.content ?? '').trim();
  if (resolveMentions && workspaceRoot && text.includes('@')) {
    const mentionContext = await resolveMentionsInText(text, workspaceRoot);
    if (mentionContext) {
      text = `${mentionContext}\n\n${text}`;
    }
  }

  const images = Array.isArray(msg.images) ? msg.images.filter((i) => i?.dataUrl) : [];
  if (images.length === 0) {
    return text;
  }

  const parts = [];
  if (text) {
    parts.push({ type: 'text', text });
  }
  for (const img of images) {
    parts.push({
      type: 'image_url',
      image_url: { url: img.dataUrl },
    });
  }
  return parts;
}

async function buildApiHistory(history, workspaceRoot) {
  const out = [];
  let lastUserIdx = -1;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]?.role === 'user') {
      lastUserIdx = i;
      break;
    }
  }

  for (let i = 0; i < history.length; i++) {
    const msg = history[i];
    if (!msg) continue;
    if (msg.role === 'user') {
      const content = await formatUserContent(msg, workspaceRoot, i === lastUserIdx);
      out.push({ role: 'user', content });
    } else if (msg.role === 'assistant' && !msg.error) {
      const toolSummary =
        Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0
          ? `[Tools used: ${msg.toolCalls
              .map((t) => `${t.name}(${t.args?.path || t.args?.command || ''}) -> ${t.status}`)
              .join('; ')}]\n\n`
          : '';
      const combined = `${toolSummary}${msg.content || ''}`.trim();
      if (combined) {
        out.push({ role: 'assistant', content: combined });
      }
    }
  }
  return out;
}

function compactApiMessagesIfNeeded(apiMessages) {
  const estimateChars = () =>
    apiMessages.reduce((acc, m) => {
      if (typeof m.content === 'string') return acc + m.content.length;
      if (Array.isArray(m.content)) return acc + JSON.stringify(m.content).length;
      return acc + 200;
    }, 0);

  if (estimateChars() <= MAX_CONTEXT_CHARS) return;

  const toolIndices = [];
  for (let i = 0; i < apiMessages.length; i++) {
    if (apiMessages[i].role === 'tool') toolIndices.push(i);
  }

  // Keep the 6 most recent tool outputs intact; compact older large ones
  const cutoff = Math.max(0, toolIndices.length - 6);
  for (let k = 0; k < cutoff; k++) {
    const idx = toolIndices[k];
    const msg = apiMessages[idx];
    if (typeof msg.content === 'string' && msg.content.length > 800) {
      msg.content = `${msg.content.slice(0, 400)}\n... [compacted ${msg.content.length} chars from earlier step]`;
    }
  }
}

export async function runAgentTurn({
  turnId,
  settings,
  getSettings,
  model,
  mode = 'agent',
  history,
  editorContext,
  workspaceRoot,
  vscodeApi,
  mcpManager,
  checkpointManager,
  sessionAllowedTools,
  signal,
  callbacks,
}) {
  const effectiveTurnId = turnId || `turn_${Date.now()}`;
  if (checkpointManager && workspaceRoot && mode === 'agent') {
    checkpointManager.startTurn(effectiveTurnId, workspaceRoot);
  }

  const projectContext = await loadProjectContext(workspaceRoot);
  const systemPrompt = buildSystemPrompt({
    mode,
    workspaceRoot,
    customSystemPrompt: settings.systemPrompt,
    editorContext,
    projectContext,
  });

  const apiMessages = [
    { role: 'system', content: systemPrompt },
    ...(await buildApiHistory(history, workspaceRoot)),
  ];

  let tools;
  if (mode === 'agent' && workspaceRoot) {
    const mcpTools = mcpManager ? mcpManager.getOpenAiToolDefinitions({ readOnlyOnly: false }) : [];
    tools = [...AGENT_TOOL_DEFINITIONS, ...mcpTools];
  } else if (mode === 'plan' && workspaceRoot) {
    const builtInReadOnly = AGENT_TOOL_DEFINITIONS.filter((t) =>
      READ_ONLY_TOOLS.has(t.function.name)
    );
    const mcpReadOnly = mcpManager ? mcpManager.getOpenAiToolDefinitions({ readOnlyOnly: true }) : [];
    tools = [...builtInReadOnly, ...mcpReadOnly];
  } else if (mode === 'agent' && mcpManager) {
    const mcpTools = mcpManager.getOpenAiToolDefinitions({ readOnlyOnly: false });
    if (mcpTools.length > 0) tools = mcpTools;
  }

  const maxSteps =
    mode === 'chat' ? 1 : Math.min(50, Math.max(1, Number(settings.maxAgentSteps) || 25));

  const accumulatedToolCards = [];
  let planSteps = [];
  let combinedContent = '';
  let combinedReasoning = '';
  let respondedModel = model;
  let totalUsage = null;
  let firstTtftMs = null;
  const turnStartedAt = Date.now();
  let lastStreamEmitAt = 0;

  let consecutiveKey = '';
  let consecutiveCount = 0;

  const emitProgress = (partial = {}, { force = false } = {}) => {
    const now = Date.now();
    if (!force && now - lastStreamEmitAt < STREAM_THROTTLE_MS) return;
    lastStreamEmitAt = now;

    const checkpoint = checkpointManager ? checkpointManager.getTurnSummary(effectiveTurnId) : null;
    callbacks?.onAssistantUpdate?.({
      content: partial.content !== undefined ? partial.content : combinedContent,
      reasoning: partial.reasoning !== undefined ? partial.reasoning : combinedReasoning,
      toolCalls: accumulatedToolCards.map((t) => ({ ...t })),
      planSteps: planSteps.map((s) => ({ ...s })),
      checkpoint,
      model: partial.model || respondedModel,
      usage: partial.usage || totalUsage,
      ttftMs: firstTtftMs,
      durationMs: now - turnStartedAt,
    });
  };

  for (let step = 0; step < maxSteps; step++) {
    if (signal?.aborted) {
      const abortErr = new Error('Aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    compactApiMessagesIfNeeded(apiMessages);

    const stepPrefixContent = combinedContent ? `${combinedContent}\n\n` : '';
    const stepPrefixReasoning = combinedReasoning ? `${combinedReasoning}\n\n` : '';

    const result = await streamChatCompletion({
      baseUrl: settings.baseUrl,
      apiKey: settings.apiKey,
      model,
      messages: apiMessages,
      tools,
      temperature: settings.temperature,
      stream: settings.stream !== false,
      signal,
      onDelta: (delta) => {
        if (firstTtftMs === null && delta.ttftMs != null) {
          firstTtftMs = delta.ttftMs;
        }
        if (delta.model) respondedModel = delta.model;
        if (delta.usage) totalUsage = delta.usage;
        emitProgress({
          content: delta.content ? `${stepPrefixContent}${delta.content}` : combinedContent,
          reasoning: delta.reasoning ? `${stepPrefixReasoning}${delta.reasoning}` : combinedReasoning,
          model: respondedModel,
          usage: totalUsage,
        });
      },
    });

    if (firstTtftMs === null && result.ttftMs != null) {
      firstTtftMs = result.ttftMs;
    }
    if (result.model) respondedModel = result.model;
    if (result.usage) totalUsage = result.usage;

    if (result.content) {
      combinedContent = stepPrefixContent + result.content;
    }
    if (result.reasoning) {
      combinedReasoning = stepPrefixReasoning + result.reasoning;
    }

    const toolCalls = Array.isArray(result.toolCalls) ? result.toolCalls : [];
    if (toolCalls.length === 0) {
      emitProgress({}, { force: true });
      break;
    }

    apiMessages.push({
      role: 'assistant',
      content: result.content || null,
      tool_calls: toolCalls,
    });

    for (const tc of toolCalls) {
      if (signal?.aborted) {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      const toolName = tc.function?.name || '';
      const rawArgsStr = tc.function?.arguments || '{}';
      const isMcp = Boolean(mcpManager && mcpManager.isMcpTool(toolName));
      const mcpInfo = isMcp ? mcpManager.getToolInfo(toolName) : null;

      const card = {
        id: tc.id,
        name: toolName,
        isMcp,
        mcpServer: mcpInfo?.serverName || '',
        mcpTool: mcpInfo?.originalToolName || '',
        rawArgs: rawArgsStr,
        args: null,
        status: 'running',
        output: '',
        preview: null,
      };
      accumulatedToolCards.push(card);
      emitProgress({}, { force: true });

      // Loop breaker: detect 3 identical consecutive tool calls
      const callSignature = `${toolName}::${rawArgsStr.trim()}`;
      if (callSignature === consecutiveKey) {
        consecutiveCount++;
      } else {
        consecutiveKey = callSignature;
        consecutiveCount = 1;
      }
      if (consecutiveCount >= 3) {
        card.status = 'error';
        card.output =
          'Loop detected: identical tool call repeated 3 times consecutively. Choose a different approach or conclude.';
        emitProgress({}, { force: true });
        apiMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: card.output,
        });
        continue;
      }

      // Enforce Plan mode read-only restriction even if model hallucinates a mutating tool
      const isReadOnly = isMcp
        ? Boolean(mcpInfo?.readOnlyHint)
        : READ_ONLY_TOOLS.has(toolName);

      if (mode === 'plan' && !isReadOnly) {
        card.status = 'error';
        card.output = `Tool "${toolName}" is disabled in Plan Mode (read-only).`;
        emitProgress({}, { force: true });
        apiMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: card.output,
        });
        continue;
      }

      let parsedArgs = {};
      try {
        parsedArgs = rawArgsStr.trim() ? JSON.parse(rawArgsStr) : {};
        card.args = parsedArgs;
      } catch (err) {
        card.status = 'error';
        card.output = `Invalid JSON arguments for ${toolName}: ${err?.message}`;
        emitProgress({}, { force: true });
        apiMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: card.output,
        });
        continue;
      }

      let preview = null;
      if (!isMcp) {
        try {
          preview = await prepareToolPreview(toolName, parsedArgs, workspaceRoot);
          card.preview = preview;
        } catch (err) {
          card.status = 'error';
          card.output = err?.message || `Validation failed for ${toolName}`;
          emitProgress({}, { force: true });
          apiMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: card.output,
          });
          continue;
        }
      }

      const liveSettings =
        (typeof getSettings === 'function' ? getSettings() : settings) || settings;
      const mcpAutoApproved = isMcp ? Boolean(mcpManager?.isAutoApproved(toolName)) : false;
      const autoApproved = shouldAutoApproveTool({
        toolName,
        isMcp,
        isReadOnly,
        mcpAutoApproved,
        settings: liveSettings,
        sessionAllowedTools,
      });
      const needsApproval = !autoApproved;

      if (needsApproval && typeof callbacks?.requestApproval === 'function') {
        card.status = 'awaiting_approval';
        emitProgress({}, { force: true });

        const decision = await callbacks.requestApproval({ ...card }, preview, {
          isMcp,
          isReadOnly,
          mcpAutoApproved,
        });
        if (!decision?.approved) {
          card.status = 'rejected';
          card.output = 'Action rejected by user.';
          emitProgress({}, { force: true });
          apiMessages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content:
              'User rejected this action. Ask how they would like to proceed or try another approach.',
          });
          continue;
        }
        if (decision.allowForSession && sessionAllowedTools) {
          sessionAllowedTools.add(toolName);
        }
      }

      card.status = 'running';
      emitProgress({}, { force: true });

      try {
        let toolOutput;
        if (isMcp) {
          toolOutput = await mcpManager.callTool(toolName, parsedArgs, signal);
        } else {
          toolOutput = await executeTool(toolName, parsedArgs, {
            workspaceRoot,
            vscodeApi,
            signal,
            preview,
            checkpointManager,
            turnId: effectiveTurnId,
            onPlanUpdate: (nextSteps) => {
              planSteps = nextSteps;
              emitProgress({}, { force: true });
            },
            onOutput: (partialOut) => {
              card.output = partialOut;
              emitProgress();
            },
          });
        }
        card.status = 'done';
        card.output = String(toolOutput ?? '');
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        card.status = 'error';
        card.output = err?.message || `Tool ${toolName} failed.`;
      }

      emitProgress({}, { force: true });
      apiMessages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: card.output,
      });
    }
  }

  return {
    content: combinedContent,
    reasoning: combinedReasoning,
    toolCalls: accumulatedToolCards.map((t) => ({ ...t })),
    planSteps: planSteps.map((s) => ({ ...s })),
    checkpoint: checkpointManager ? checkpointManager.getTurnSummary(effectiveTurnId) : null,
    model: respondedModel,
    usage: totalUsage,
    ttftMs: firstTtftMs,
    durationMs: Date.now() - turnStartedAt,
  };
}

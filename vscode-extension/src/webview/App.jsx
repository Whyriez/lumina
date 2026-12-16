import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  FileCode2,
  History,
  ListChecks,
  Loader2,
  MessageSquare,
  Play,
  Plug,
  Plus,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sparkles,
  Square,
  TextSelect,
  Trash2,
  Undo2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import ModelSelector from './components/ModelSelector';
import ApprovalSelector from './components/ApprovalSelector';
import ToolCallCard from './components/ToolCallCard';
import SettingsPanel from './components/SettingsPanel';
import McpPanel from './components/McpPanel';
import { renderMarkdown } from './markdown';

const vscode = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;

function makeId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function createChat(model = '') {
  const now = Date.now();
  return {
    id: makeId('chat'),
    title: 'New Chat',
    model,
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

function formatTitle(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'New Chat';
  return clean.length <= 42 ? clean : `${clean.slice(0, 42).trimEnd()}…`;
}

function formatDuration(ms) {
  if (typeof ms !== 'number' || Number.isNaN(ms)) return null;
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

async function resizePastedImage(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read pasted image'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Unsupported image format'));
    el.src = dataUrl;
  });

  const w = img.naturalWidth || 1;
  const h = img.naturalHeight || 1;
  const scale = Math.min(1, 1280 / Math.max(w, h));
  const outW = Math.max(1, Math.round(w * scale));
  const outH = Math.max(1, Math.round(h * scale));

  if (scale === 1 && file.size <= 350 * 1024) {
    return { id: makeId('img'), name: file.name || 'pasted.png', dataUrl };
  }

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  canvas.getContext('2d').drawImage(img, 0, 0, outW, outH);
  let outUrl = canvas.toDataURL('image/webp', 0.84);
  if (!outUrl.startsWith('data:image/webp')) {
    outUrl = canvas.toDataURL('image/jpeg', 0.84);
  }
  return { id: makeId('img'), name: file.name || 'pasted.webp', dataUrl: outUrl };
}

const STARTER_TASKS = [
  {
    icon: Sparkles,
    label: 'Summarize this workspace',
    prompt: 'Inspect the workspace files and summarize this project structure and tech stack.',
    mode: 'agent',
  },
  {
    icon: AlertTriangle,
    label: 'Find & fix diagnostics errors',
    prompt: 'Check workspace diagnostics/problems and help fix any errors or warnings.',
    mode: 'agent',
  },
  {
    icon: ShieldCheck,
    label: 'Plan a refactor or feature',
    prompt: 'Inspect the codebase and design a step-by-step plan to improve modularity and error handling.',
    mode: 'plan',
  },
  {
    icon: FileCode2,
    label: 'Explain active file',
    prompt: 'Explain what the currently active file does, its key functions, and any potential improvements.',
    mode: 'chat',
  },
];

async function copyClipboard(text) {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const MessageItem = memo(function MessageItem({
  msg,
  isStreaming,
  activeModel,
  reasoningOpen,
  isCopied,
  onToggleReasoning,
  onCopyMessage,
  onRegenerate,
  onExecutePlan,
  onRevertCheckpoint,
  onMarkdownClick,
}) {
  const isUser = msg.role === 'user';
  const isThinking =
    isStreaming && !msg.content && (!msg.toolCalls || msg.toolCalls.length === 0);

  const renderedHtml = useMemo(() => {
    if (isUser || !msg.content) return '';
    return renderMarkdown(msg.content, { isStreaming });
  }, [isUser, msg.content, isStreaming]);

  if (isUser) {
    return (
      <div className="msg-row user">
        <div className="user-turn">
          {Array.isArray(msg.images) && msg.images.length > 0 && (
            <div className="user-pasted-images">
              {msg.images.map((img) => (
                <img key={img.id} src={img.dataUrl} alt={img.name} className="user-img-thumb" />
              ))}
            </div>
          )}
          {Array.isArray(msg.contextLabels) && msg.contextLabels.length > 0 && (
            <div className="msg-context-badges">
              {msg.contextLabels.map((lbl, i) => (
                <span key={i} className="ctx-mini-badge">
                  {lbl}
                </span>
              ))}
            </div>
          )}
          {msg.content && <div className="user-bubble">{msg.content}</div>}
        </div>
      </div>
    );
  }

  return (
    <div className="msg-row assistant">
      <div className="assistant-turn">
        <div className="assistant-head">
          <span className={`bot-dot ${isStreaming ? 'pulse' : ''}`}>
            <Bot size={13} />
          </span>
          <span className="assistant-model">{msg.model || activeModel}</span>
          {msg.mode === 'plan' && <span className="mode-tag">Plan</span>}
        </div>

        {(msg.reasoning || isThinking) && (
          <div className="thinking-box">
            <button
              type="button"
              className="thinking-toggle"
              onClick={() => onToggleReasoning(msg.id)}
            >
              <Brain size={12} />
              <span>{isThinking ? 'Thinking...' : 'Thinking process'}</span>
              {reasoningOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>
            {reasoningOpen && msg.reasoning && (
              <pre className="thinking-content">{msg.reasoning}</pre>
            )}
          </div>
        )}

        {Array.isArray(msg.planSteps) && msg.planSteps.length > 0 && (
          <div className="plan-card">
            <div className="plan-card-head">
              <ListChecks size={13} />
              <span>Execution Plan</span>
            </div>
            <div className="plan-steps-list">
              {msg.planSteps.map((step, idx) => (
                <div key={idx} className={`plan-step status-${step.status}`}>
                  <span className="plan-step-icon">
                    {step.status === 'done' ? (
                      <CheckCircle2 size={12} />
                    ) : step.status === 'in_progress' ? (
                      <Loader2 size={12} className="spin" />
                    ) : step.status === 'failed' ? (
                      <AlertCircle size={12} />
                    ) : (
                      <Circle size={11} />
                    )}
                  </span>
                  <span className="plan-step-title">{step.title}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0 && (
          <div className="tool-calls-stack">
            {msg.toolCalls.map((tool) => (
              <ToolCallCard
                key={tool.id}
                tool={tool}
                onApprove={(toolCallId) =>
                  vscode?.postMessage({
                    type: 'approvalDecision',
                    toolCallId,
                    toolName: tool.name,
                    approved: true,
                    allowForSession: false,
                  })
                }
                onAllowSession={(t) =>
                  vscode?.postMessage({
                    type: 'approvalDecision',
                    toolCallId: t.id,
                    toolName: t.name,
                    approved: true,
                    allowForSession: true,
                  })
                }
                onReject={(toolCallId) =>
                  vscode?.postMessage({
                    type: 'approvalDecision',
                    toolCallId,
                    toolName: tool.name,
                    approved: false,
                  })
                }
                onOpenDiff={(t) =>
                  vscode?.postMessage({
                    type: 'openDiff',
                    title: `Lumina Diff: ${t.preview?.targetPath || 'file'}`,
                    originalContent: t.preview?.originalContent || '',
                    proposedContent: t.preview?.proposedContent || '',
                    targetPath: t.preview?.targetPath || 'file',
                  })
                }
                onOpenFile={(filePath) =>
                  vscode?.postMessage({ type: 'openFile', path: filePath })
                }
              />
            ))}
          </div>
        )}

        {msg.content ? (
          <div
            className={`markdown-body ${isStreaming ? 'streaming' : ''}`}
            onClick={onMarkdownClick}
            dangerouslySetInnerHTML={{ __html: renderedHtml }}
          />
        ) : isStreaming && !msg.error ? (
          <div className="typing-dots">
            <span />
            <span />
            <span />
          </div>
        ) : null}

        {msg.checkpoint?.files?.length > 0 && !isStreaming && (
          <div className="checkpoint-bar">
            <div className="checkpoint-files">
              {msg.checkpoint.files.map((f) => (
                <button
                  key={f.relPath}
                  type="button"
                  className="checkpoint-file-pill"
                  onClick={() => vscode?.postMessage({ type: 'openFile', path: f.relPath })}
                  title={`${f.action}: ${f.relPath}`}
                >
                  <span className={`cp-action ${f.action}`}>{f.action[0].toUpperCase()}</span>
                  <span>{f.relPath.split('/').pop()}</span>
                </button>
              ))}
            </div>
            {msg.checkpoint.reverted ? (
              <span className="checkpoint-reverted">Reverted</span>
            ) : (
              <button
                type="button"
                className="btn-secondary small"
                onClick={() => onRevertCheckpoint(msg.checkpoint.checkpointId)}
                title="Undo all file edits from this turn"
              >
                <Undo2 size={11} />
                <span>Undo Changes</span>
              </button>
            )}
          </div>
        )}

        {msg.mode === 'plan' && !isStreaming && !msg.error && msg.content && (
          <div className="plan-execute-bar">
            <button
              type="button"
              className="btn-primary small"
              onClick={() => onExecutePlan(msg)}
            >
              <Play size={11} />
              <span>Execute Plan in Agent Mode</span>
            </button>
          </div>
        )}

        {msg.error && (
          <div className="error-card">
            <AlertCircle size={14} className="error-icon" />
            <div className="error-msg">{msg.error}</div>
            <button
              type="button"
              className="btn-secondary small"
              onClick={() => onRegenerate(msg.id)}
            >
              Retry
            </button>
          </div>
        )}

        {!isStreaming && (
          <div className="assistant-footer">
            <div className="footer-actions">
              {msg.content && (
                <button
                  type="button"
                  className="mini-action-btn"
                  onClick={() => onCopyMessage(msg)}
                >
                  {isCopied ? <Check size={12} /> : <Copy size={12} />}
                  <span>{isCopied ? 'Copied' : 'Copy'}</span>
                </button>
              )}
              <button
                type="button"
                className="mini-action-btn"
                onClick={() => onRegenerate(msg.id)}
              >
                <RotateCcw size={12} />
                <span>Retry</span>
              </button>
            </div>

            {(msg.ttftMs != null || msg.durationMs != null) && (
              <span className="telemetry-text tabular-nums">
                {msg.ttftMs != null ? `TTFT ${formatDuration(msg.ttftMs)}` : ''}
                {msg.ttftMs != null && msg.durationMs != null ? ' · ' : ''}
                {msg.durationMs != null ? formatDuration(msg.durationMs) : ''}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

export default function App() {
  const [settings, setSettings] = useState({
    baseUrl: 'http://localhost:20128/v1',
    apiKey: '9router',
    defaultModel: '',
    mode: 'agent',
    approvalPolicy: 'ask',
    autoApprove: {
      reads: true,
      edits: false,
      deletes: false,
      commands: false,
      mcp: false,
    },
    autoApproveReads: true,
    maxAgentSteps: 25,
    temperature: 0.4,
    systemPrompt: '',
    mcpServers: {},
    stream: true,
    favoriteModels: [],
  });
  const [chats, setChats] = useState(() => [createChat()]);
  const [activeChatId, setActiveChatId] = useState(null);
  const [workspaceName, setWorkspaceName] = useState('');
  const [projectInfo, setProjectInfo] = useState({ ruleFiles: [], skillsCount: 0 });
  const [mcpServers, setMcpServers] = useState([]);
  const [workspaceFiles, setWorkspaceFiles] = useState([]);
  const [editorContext, setEditorContext] = useState({
    activeFile: null,
    selection: null,
    diagnostics: [],
  });

  const [contextFlags, setContextFlags] = useState({
    includeActiveFile: true,
    includeSelection: true,
    includeDiagnostics: false,
  });

  const [models, setModels] = useState([]);
  const [connectionStatus, setConnectionStatus] = useState('checking');
  const [connectionError, setConnectionError] = useState('');
  const [isLoadingModels, setIsLoadingModels] = useState(false);

  const [composerText, setComposerText] = useState('');
  const [pastedImages, setPastedImages] = useState([]);
  const [mentionState, setMentionState] = useState(null); // { query, startIdx, activeIndex }
  const [isGenerating, setIsGenerating] = useState(false);
  const [streamingMsgId, setStreamingMsgId] = useState(null);
  const [panelView, setPanelView] = useState('chat'); // 'chat' | 'settings' | 'history' | 'mcp'
  const [testResult, setTestResult] = useState(null);
  const [isTesting, setIsTesting] = useState(false);
  const [toast, setToast] = useState(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [openReasoningIds, setOpenReasoningIds] = useState(() => new Set());
  const [copiedId, setCopiedId] = useState(null);

  const scrollRef = useRef(null);
  const composerRef = useRef(null);
  const shouldAutoScrollRef = useRef(true);
  const toastTimerRef = useRef(null);
  const saveTimerRef = useRef(null);
  const testRequestIdRef = useRef(null);
  const chatsRef = useRef(chats);
  chatsRef.current = chats;

  const showToast = useCallback((message, variant = 'success') => {
    if (!message) return;
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), message, variant });
    toastTimerRef.current = setTimeout(() => setToast(null), 2500);
  }, []);

  useEffect(() => {
    if (!activeChatId || !chats.some((c) => c.id === activeChatId)) {
      if (chats.length > 0) setActiveChatId(chats[0].id);
    }
  }, [activeChatId, chats]);

  const activeChat = useMemo(
    () => chats.find((c) => c.id === activeChatId) || chats[0],
    [chats, activeChatId]
  );

  const activeModel = activeChat?.model || settings.defaultModel || models[0]?.id || '';

  const requestModels = useCallback((baseUrl, apiKey, requestId = null) => {
    setIsLoadingModels(true);
    setConnectionStatus((prev) => (prev === 'online' ? 'online' : 'checking'));
    vscode?.postMessage({
      type: 'fetchModels',
      baseUrl,
      apiKey,
      requestId,
    });
  }, []);

  // Persist chats to VS Code workspaceState
  useEffect(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    const delay = isGenerating ? 1200 : 200;
    saveTimerRef.current = setTimeout(() => {
      vscode?.postMessage({ type: 'saveChats', chats: chatsRef.current });
    }, delay);
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [chats, isGenerating]);

  // Listen to extension host messages
  useEffect(() => {
    const onMessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;

      switch (msg.type) {
        case 'init': {
          if (msg.settings) setSettings(msg.settings);
          if (Array.isArray(msg.chats) && msg.chats.length > 0) {
            setChats(msg.chats);
            setActiveChatId(msg.chats[0].id);
          } else {
            const fresh = createChat(msg.settings?.defaultModel || '');
            setChats([fresh]);
            setActiveChatId(fresh.id);
          }
          if (msg.editorContext) setEditorContext(msg.editorContext);
          if (msg.workspaceName) setWorkspaceName(msg.workspaceName);
          if (msg.projectInfo) setProjectInfo(msg.projectInfo);
          if (Array.isArray(msg.mcpServers)) setMcpServers(msg.mcpServers);
          requestModels(msg.settings?.baseUrl, msg.settings?.apiKey);
          break;
        }

        case 'modelsResult': {
          setIsLoadingModels(false);
          if (msg.requestId && msg.requestId === testRequestIdRef.current) {
            setIsTesting(false);
            testRequestIdRef.current = null;
            if (msg.ok) {
              setTestResult({
                ok: true,
                message: `Connected! Found ${msg.models?.length || 0} models (${msg.latencyMs ?? 0}ms).`,
              });
            } else {
              setTestResult({
                ok: false,
                message: msg.error || 'Connection failed.',
              });
            }
          }

          if (msg.ok) {
            const list = Array.isArray(msg.models) ? msg.models : [];
            setModels(list);
            setConnectionStatus('online');
            setConnectionError('');
          } else {
            setConnectionStatus('offline');
            setConnectionError(msg.error || 'Failed to connect.');
          }
          break;
        }

        case 'settingsUpdated': {
          if (msg.settings) setSettings(msg.settings);
          break;
        }

        case 'mcpStatus': {
          if (Array.isArray(msg.servers)) setMcpServers(msg.servers);
          break;
        }

        case 'workspaceFiles': {
          if (Array.isArray(msg.files)) setWorkspaceFiles(msg.files);
          break;
        }

        case 'checkpointReverted': {
          setChats((prev) =>
            prev.map((chat) => ({
              ...chat,
              messages: chat.messages.map((m) =>
                m.checkpoint?.checkpointId === msg.checkpointId
                  ? { ...m, checkpoint: { ...m.checkpoint, reverted: true } }
                  : m
              ),
            }))
          );
          break;
        }

        case 'editorContext': {
          if (msg.editorContext) setEditorContext(msg.editorContext);
          break;
        }

        case 'openPanel': {
          if (msg.panel) setPanelView(msg.panel);
          break;
        }

        case 'turnUpdate': {
          const { chatId, assistantMessageId, patch } = msg;
          setChats((prev) =>
            prev.map((c) => {
              if (c.id !== chatId) return c;
              return {
                ...c,
                updatedAt: Date.now(),
                messages: c.messages.map((m) =>
                  m.id === assistantMessageId ? { ...m, ...patch } : m
                ),
              };
            })
          );
          break;
        }

        case 'turnComplete': {
          const { chatId, assistantMessageId, result } = msg;
          setChats((prev) =>
            prev.map((c) => {
              if (c.id !== chatId) return c;
              return {
                ...c,
                updatedAt: Date.now(),
                messages: c.messages.map((m) =>
                  m.id === assistantMessageId ? { ...m, ...result } : m
                ),
              };
            })
          );
          setIsGenerating(false);
          setStreamingMsgId(null);
          break;
        }

        case 'turnAborted': {
          setIsGenerating(false);
          setStreamingMsgId(null);
          break;
        }

        case 'turnError': {
          const { chatId, assistantMessageId, error } = msg;
          setChats((prev) =>
            prev.map((c) => {
              if (c.id !== chatId) return c;
              return {
                ...c,
                updatedAt: Date.now(),
                messages: c.messages.map((m) =>
                  m.id === assistantMessageId ? { ...m, error } : m
                ),
              };
            })
          );
          setIsGenerating(false);
          setStreamingMsgId(null);
          break;
        }

        case 'commandNewChat': {
          const fresh = createChat(activeModel);
          setChats((prev) => [fresh, ...prev]);
          setActiveChatId(fresh.id);
          setPanelView('chat');
          break;
        }

        case 'injectSelection': {
          setPanelView('chat');
          const sel = msg.selection;
          if (sel?.path) {
            const snippet = sel.text
              ? `\`${sel.path}\` (lines ${sel.startLine}-${sel.endLine}):\n\`\`\`${sel.languageId || ''}\n${sel.text}\n\`\`\``
              : `File: \`${sel.path}\``;
            const text = msg.autoPrompt ? `${msg.autoPrompt}\n\n${snippet}` : snippet;
            setComposerText(text);
            setTimeout(() => composerRef.current?.focus(), 40);
          }
          break;
        }

        case 'toast': {
          showToast(msg.message, msg.variant || 'success');
          break;
        }

        default:
          break;
      }
    };

    window.addEventListener('message', onMessage);
    vscode?.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [composerText]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = dist < 64;
    setShowScrollBottom(dist > 140);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !shouldAutoScrollRef.current) return;
    const raf = window.requestAnimationFrame(() => {
      if (scrollRef.current && shouldAutoScrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeChat?.messages, isGenerating]);

  const handleNewChat = useCallback(() => {
    if (isGenerating) {
      vscode?.postMessage({ type: 'stopGeneration' });
      setIsGenerating(false);
      setStreamingMsgId(null);
    }
    const fresh = createChat(activeModel);
    setChats((prev) => [fresh, ...prev]);
    setActiveChatId(fresh.id);
    setPastedImages([]);
    setPanelView('chat');
  }, [activeModel, isGenerating]);

  const handleSelectModel = useCallback(
    (modelId) => {
      const next = { ...settings, defaultModel: modelId };
      setSettings(next);
      vscode?.postMessage({ type: 'updateSettings', settings: next });
      if (activeChat) {
        setChats((prev) =>
          prev.map((c) => (c.id === activeChat.id ? { ...c, model: modelId } : c))
        );
      }
    },
    [activeChat, settings]
  );

  const handleToggleFavorite = useCallback(
    (modelId) => {
      const cur = Array.isArray(settings.favoriteModels) ? settings.favoriteModels : [];
      const nextFavs = cur.includes(modelId)
        ? cur.filter((id) => id !== modelId)
        : [modelId, ...cur];
      const next = { ...settings, favoriteModels: nextFavs };
      setSettings(next);
      vscode?.postMessage({ type: 'updateSettings', settings: next });
    },
    [settings]
  );

  const handleModeChange = useCallback(
    (newMode) => {
      const next = { ...settings, mode: newMode };
      setSettings(next);
      vscode?.postMessage({ type: 'updateSettings', settings: next });
    },
    [settings]
  );

  const handleApprovalChange = useCallback(
    ({ approvalPolicy, autoApprove }) => {
      const next = {
        ...settings,
        approvalPolicy,
        autoApprove,
        autoApproveReads: Boolean(autoApprove?.reads),
      };
      setSettings(next);
      vscode?.postMessage({ type: 'updateSettings', settings: next });
    },
    [settings]
  );

  const handleToggleStream = useCallback(() => {
    const next = { ...settings, stream: !settings.stream };
    setSettings(next);
    vscode?.postMessage({ type: 'updateSettings', settings: next });
  }, [settings]);

  const startAssistantTurn = useCallback(
    (chatId, historyMessages, modelToUse, modeToUse) => {
      const effectiveMode = modeToUse || settings.mode;
      const assistantMsgId = makeId('msg');
      const placeholder = {
        id: assistantMsgId,
        role: 'assistant',
        mode: effectiveMode,
        content: '',
        reasoning: '',
        toolCalls: [],
        planSteps: [],
        model: modelToUse,
        createdAt: Date.now(),
      };

      shouldAutoScrollRef.current = true;
      setChats((prev) =>
        prev.map((c) =>
          c.id === chatId
            ? {
                ...c,
                model: modelToUse,
                updatedAt: Date.now(),
                messages: [...historyMessages, placeholder],
              }
            : c
        )
      );

      setIsGenerating(true);
      setStreamingMsgId(assistantMsgId);

      vscode?.postMessage({
        type: 'sendMessage',
        chatId,
        assistantMessageId: assistantMsgId,
        model: modelToUse,
        mode: effectiveMode,
        history: historyMessages,
        contextFlags,
      });
    },
    [contextFlags, settings.mode]
  );

  const handleSend = useCallback(
    (overrideText, overrideMode) => {
      const isOverride = typeof overrideText === 'string';
      const text = (isOverride ? overrideText : composerText).trim();
      const imagesToSend = isOverride ? [] : pastedImages;
      if ((!text && imagesToSend.length === 0) || isGenerating || !activeChat) return;

      if (!activeModel) {
        setPanelView('settings');
        showToast('Configure your API endpoint & model first', 'error');
        return;
      }

      if (!isOverride) {
        setComposerText('');
        setPastedImages([]);
        setMentionState(null);
      }

      if (overrideMode && overrideMode !== settings.mode) {
        handleModeChange(overrideMode);
      }

      const attachedLabels = [];
      if (contextFlags.includeActiveFile && editorContext.activeFile?.path) {
        attachedLabels.push(editorContext.activeFile.path);
      }
      if (contextFlags.includeSelection && editorContext.selection?.text) {
        attachedLabels.push(
          `Selection L${editorContext.selection.startLine}-${editorContext.selection.endLine}`
        );
      }
      if (contextFlags.includeDiagnostics && editorContext.diagnostics?.length > 0) {
        attachedLabels.push(`${editorContext.diagnostics.length} problems`);
      }

      const userMsg = {
        id: makeId('msg'),
        role: 'user',
        content: text,
        images: imagesToSend.length > 0 ? imagesToSend : undefined,
        contextLabels: attachedLabels,
        createdAt: Date.now(),
      };

      const nextMessages = [...activeChat.messages, userMsg];
      const shouldRename =
        activeChat.messages.length === 0 && (activeChat.title === 'New Chat' || !activeChat.title);

      setChats((prev) =>
        prev.map((c) =>
          c.id === activeChat.id
            ? {
                ...c,
                title: shouldRename ? formatTitle(text || 'Image') : c.title,
                model: activeModel,
                updatedAt: Date.now(),
                messages: nextMessages,
              }
            : c
        )
      );

      startAssistantTurn(activeChat.id, nextMessages, activeModel, overrideMode || settings.mode);
    },
    [
      activeChat,
      activeModel,
      composerText,
      contextFlags,
      editorContext,
      handleModeChange,
      isGenerating,
      pastedImages,
      settings.mode,
      showToast,
      startAssistantTurn,
    ]
  );

  const handleStop = useCallback(() => {
    vscode?.postMessage({ type: 'stopGeneration' });
    setIsGenerating(false);
    setStreamingMsgId(null);
  }, []);

  const handleRegenerate = useCallback(
    (assistantMsgId) => {
      if (isGenerating || !activeChat || !activeModel) return;
      const idx = activeChat.messages.findIndex((m) => m.id === assistantMsgId);
      if (idx === -1) return;
      const historyUpTo = activeChat.messages.slice(0, idx);
      startAssistantTurn(activeChat.id, historyUpTo, activeModel, settings.mode);
    },
    [activeChat, activeModel, isGenerating, settings.mode, startAssistantTurn]
  );

  const handleExecutePlan = useCallback(() => {
    if (isGenerating) return;
    handleSend('Execute the plan above step by step in the workspace.', 'agent');
  }, [handleSend, isGenerating]);

  const handleRevertCheckpoint = useCallback((checkpointId) => {
    vscode?.postMessage({ type: 'revertCheckpoint', checkpointId });
  }, []);

  const handleDeleteChat = useCallback(
    (chatId) => {
      setChats((prev) => {
        const remaining = prev.filter((c) => c.id !== chatId);
        if (remaining.length === 0) {
          const fresh = createChat(activeModel);
          setActiveChatId(fresh.id);
          return [fresh];
        }
        if (chatId === activeChatId) {
          setActiveChatId(remaining[0].id);
        }
        return remaining;
      });
    },
    [activeChatId, activeModel]
  );

  const handleToggleReasoning = useCallback((msgId) => {
    setOpenReasoningIds((prev) => {
      const next = new Set(prev);
      if (next.has(msgId)) next.delete(msgId);
      else next.add(msgId);
      return next;
    });
  }, []);

  const handleMarkdownClick = useCallback(async (e) => {
    const insertBtn = e.target.closest('.code-insert-btn');
    if (insertBtn) {
      const code = insertBtn.closest('.code-block')?.querySelector('code')?.textContent || '';
      vscode?.postMessage({ type: 'insertCode', code });
      return;
    }

    const copyBtn = e.target.closest('.code-copy-btn');
    if (copyBtn) {
      const code = copyBtn.closest('.code-block')?.querySelector('code')?.textContent || '';
      const ok = await copyClipboard(code);
      if (ok) {
        copyBtn.textContent = 'Copied';
        setTimeout(() => {
          copyBtn.textContent = 'Copy';
        }, 1400);
      }
    }
  }, []);

  const handleCopyMessage = useCallback(async (msg) => {
    const ok = await copyClipboard(msg.content || '');
    if (ok) {
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId(null), 1400);
    }
  }, []);

  const handleTestConnection = (baseUrl, apiKey) => {
    const reqId = makeId('test');
    testRequestIdRef.current = reqId;
    setIsTesting(true);
    setTestResult(null);
    requestModels(baseUrl, apiKey, reqId);
  };

  const handleSaveSettings = (nextSettings) => {
    const endpointChanged =
      nextSettings.baseUrl !== settings.baseUrl || nextSettings.apiKey !== settings.apiKey;
    setSettings(nextSettings);
    vscode?.postMessage({ type: 'updateSettings', settings: nextSettings });
    showToast('Settings saved');
    if (endpointChanged) {
      requestModels(nextSettings.baseUrl, nextSettings.apiKey);
    }
  };

  const handleComposerChange = (e) => {
    const val = e.target.value;
    setComposerText(val);

    const cursor = e.target.selectionStart ?? val.length;
    const beforeCursor = val.slice(0, cursor);
    const match = beforeCursor.match(/(?:^|\s)@([A-Za-z0-9_.\-/\\]*)$/);
    if (match) {
      const query = match[1];
      const startIdx = cursor - query.length - 1;
      if (workspaceFiles.length === 0) {
        vscode?.postMessage({ type: 'listWorkspaceFiles' });
      }
      setMentionState({ query, startIdx, activeIndex: 0 });
    } else {
      setMentionState(null);
    }
  };

  const filteredMentions = useMemo(() => {
    if (!mentionState) return [];
    const q = mentionState.query.toLowerCase();
    return workspaceFiles
      .filter((f) => !q || f.toLowerCase().includes(q))
      .slice(0, 8);
  }, [mentionState, workspaceFiles]);

  const insertMention = (filePath) => {
    if (!mentionState) return;
    const cursor = composerRef.current?.selectionStart ?? composerText.length;
    const before = composerText.slice(0, mentionState.startIdx);
    const after = composerText.slice(cursor);
    const inserted = `@${filePath} `;
    const nextVal = `${before}${inserted}${after}`;
    setComposerText(nextVal);
    setMentionState(null);
    setTimeout(() => {
      const el = composerRef.current;
      if (el) {
        el.focus();
        const pos = before.length + inserted.length;
        el.setSelectionRange(pos, pos);
      }
    }, 10);
  };

  const handleComposerPaste = async (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles = [];
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) imageFiles.push(f);
      }
    }
    if (imageFiles.length === 0) return;
    e.preventDefault();
    for (const file of imageFiles) {
      try {
        const processed = await resizePastedImage(file);
        setPastedImages((prev) => [...prev, processed].slice(0, 4));
      } catch (err) {
        showToast(err?.message || 'Failed to paste image', 'error');
      }
    }
  };

  const hasMessages = (activeChat?.messages?.length || 0) > 0;
  const diagCount = editorContext.diagnostics?.length || 0;
  const connectedMcpCount = mcpServers.filter((s) => s.status === 'connected').length;

  return (
    <div className="vscode-shell">
      <header className="topbar">
        <div className="topbar-left">
          <span className="brand-spark" title="Lumina">
            <Sparkles size={13} />
          </span>
          <ModelSelector
            models={models}
            selectedModel={activeModel}
            favoriteModels={settings.favoriteModels}
            onSelectModel={handleSelectModel}
            onToggleFavoriteModel={handleToggleFavorite}
            onRefresh={() => requestModels(settings.baseUrl, settings.apiKey)}
            isLoading={isLoadingModels}
            connectionStatus={connectionStatus}
          />
        </div>

        <div className="topbar-right">
          <button
            type="button"
            className={`icon-btn mcp-btn ${panelView === 'mcp' ? 'active' : ''}`}
            onClick={() => {
              if (panelView !== 'mcp') vscode?.postMessage({ type: 'getMcpStatus' });
              setPanelView((v) => (v === 'mcp' ? 'chat' : 'mcp'));
            }}
            title={`MCP Servers (${connectedMcpCount} connected)`}
          >
            <Plug size={14} />
            {connectedMcpCount > 0 && <span className="mcp-online-badge" />}
          </button>
          <button
            type="button"
            className={`icon-btn ${panelView === 'history' ? 'active' : ''}`}
            onClick={() => setPanelView((v) => (v === 'history' ? 'chat' : 'history'))}
            title="Chat history"
          >
            <History size={14} />
          </button>
          <button type="button" className="icon-btn" onClick={handleNewChat} title="New chat">
            <Plus size={15} />
          </button>
          <button
            type="button"
            className={`icon-btn ${panelView === 'settings' ? 'active' : ''}`}
            onClick={() => setPanelView((v) => (v === 'settings' ? 'chat' : 'settings'))}
            title="Settings"
          >
            <Settings size={14} />
          </button>
        </div>
      </header>

      {panelView === 'mcp' ? (
        <McpPanel
          servers={mcpServers}
          onAddServer={(srv) => vscode?.postMessage({ type: 'saveMcpServer', ...srv })}
          onToggleServer={(name) => vscode?.postMessage({ type: 'toggleMcpServer', name })}
          onRemoveServer={(name) => vscode?.postMessage({ type: 'removeMcpServer', name })}
          onReconnectServer={(name) => vscode?.postMessage({ type: 'reconnectMcpServer', name })}
          onOpenConfigFile={() => vscode?.postMessage({ type: 'openMcpConfigFile' })}
          onClose={() => setPanelView('chat')}
        />
      ) : panelView === 'settings' ? (
        <SettingsPanel
          settings={settings}
          onSave={handleSaveSettings}
          onClose={() => setPanelView('chat')}
          onTestConnection={handleTestConnection}
          testResult={testResult}
          isTesting={isTesting}
        />
      ) : panelView === 'history' ? (
        <div className="history-panel">
          <div className="history-header">
            <h2>Chat History</h2>
            <button type="button" className="btn-secondary small" onClick={handleNewChat}>
              <Plus size={12} />
              <span>New Chat</span>
            </button>
          </div>
          <div className="history-list">
            {[...chats]
              .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
              .map((chat) => (
                <div
                  key={chat.id}
                  className={`history-item ${chat.id === activeChat?.id ? 'active' : ''}`}
                  onClick={() => {
                    setActiveChatId(chat.id);
                    setPanelView('chat');
                  }}
                >
                  <MessageSquare size={13} className="history-icon" />
                  <div className="history-meta">
                    <div className="history-title">{chat.title || 'New Chat'}</div>
                    <div className="history-sub">
                      {chat.model || 'No model'} • {chat.messages?.length || 0} msgs
                    </div>
                  </div>
                  <button
                    type="button"
                    className="icon-btn tiny danger"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteChat(chat.id);
                    }}
                    title="Delete chat"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
          </div>
        </div>
      ) : (
        <>
          <div className="messages-container" ref={scrollRef} onScroll={handleScroll}>
            {!hasMessages ? (
              <div className="empty-state">
                <div className="empty-emblem">
                  <Sparkles size={18} />
                </div>
                <h1>Lumina</h1>
                <p className="empty-sub">
                  {workspaceName ? (
                    <>
                      Workspace: <strong>{workspaceName}</strong>
                      {(projectInfo.ruleFiles?.length > 0 || projectInfo.skillsCount > 0) && (
                        <>
                          {' '}
                          •{' '}
                          {projectInfo.ruleFiles?.length > 0
                            ? projectInfo.ruleFiles.join(', ')
                            : ''}
                          {projectInfo.skillsCount > 0
                            ? ` (${projectInfo.skillsCount} skills)`
                            : ''}
                        </>
                      )}
                    </>
                  ) : (
                    'Open a folder to enable workspace agent tools'
                  )}
                </p>

                {connectionStatus === 'offline' && (
                  <div className="offline-card">
                    <AlertTriangle size={15} />
                    <div className="offline-body">
                      <strong>API endpoint offline</strong>
                      <p>{connectionError || 'Check your 9Router / API URL in Settings.'}</p>
                    </div>
                    <button
                      type="button"
                      className="btn-secondary small"
                      onClick={() => setPanelView('settings')}
                    >
                      Settings
                    </button>
                  </div>
                )}

                <div className="starter-list">
                  {STARTER_TASKS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.label}
                        type="button"
                        className="starter-card"
                        disabled={!activeModel}
                        onClick={() => handleSend(item.prompt, item.mode)}
                      >
                        <Icon size={14} className="starter-icon" />
                        <div className="starter-text">
                          <span className="starter-label">{item.label}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="messages-list">
                {activeChat.messages.map((msg) => (
                  <MessageItem
                    key={msg.id}
                    msg={msg}
                    isStreaming={isGenerating && msg.id === streamingMsgId}
                    activeModel={activeModel}
                    reasoningOpen={openReasoningIds.has(msg.id)}
                    isCopied={copiedId === msg.id}
                    onToggleReasoning={handleToggleReasoning}
                    onCopyMessage={handleCopyMessage}
                    onRegenerate={handleRegenerate}
                    onExecutePlan={handleExecutePlan}
                    onRevertCheckpoint={handleRevertCheckpoint}
                    onMarkdownClick={handleMarkdownClick}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="composer-region">
            {showScrollBottom && hasMessages && (
              <button
                type="button"
                className="scroll-fab"
                onClick={() => {
                  shouldAutoScrollRef.current = true;
                  scrollRef.current?.scrollTo({
                    top: scrollRef.current.scrollHeight,
                    behavior: 'smooth',
                  });
                }}
                title="Scroll to bottom"
              >
                <ArrowDown size={13} />
              </button>
            )}

            {mentionState && filteredMentions.length > 0 && (
              <div className="mention-popup">
                {filteredMentions.map((file, idx) => (
                  <button
                    key={file}
                    type="button"
                    className={`mention-item ${idx === mentionState.activeIndex ? 'active' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertMention(file);
                    }}
                  >
                    <FileCode2 size={12} />
                    <span>{file}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="context-bar">
              {editorContext.activeFile?.path && (
                <button
                  type="button"
                  className={`ctx-pill ${contextFlags.includeActiveFile ? 'active' : ''}`}
                  onClick={() =>
                    setContextFlags((f) => ({ ...f, includeActiveFile: !f.includeActiveFile }))
                  }
                  title={`Active file: ${editorContext.activeFile.path}`}
                >
                  <FileCode2 size={11} />
                  <span>{editorContext.activeFile.path.split('/').pop()}</span>
                </button>
              )}

              {editorContext.selection?.text && (
                <button
                  type="button"
                  className={`ctx-pill ${contextFlags.includeSelection ? 'active' : ''}`}
                  onClick={() =>
                    setContextFlags((f) => ({ ...f, includeSelection: !f.includeSelection }))
                  }
                  title="Include current editor selection"
                >
                  <TextSelect size={11} />
                  <span>
                    L{editorContext.selection.startLine}-{editorContext.selection.endLine}
                  </span>
                </button>
              )}

              {diagCount > 0 && (
                <button
                  type="button"
                  className={`ctx-pill warn ${contextFlags.includeDiagnostics ? 'active' : ''}`}
                  onClick={() =>
                    setContextFlags((f) => ({ ...f, includeDiagnostics: !f.includeDiagnostics }))
                  }
                  title="Include VS Code Problems"
                >
                  <AlertTriangle size={11} />
                  <span>{diagCount} problems</span>
                </button>
              )}
            </div>

            <div className="composer-box">
              {pastedImages.length > 0 && (
                <div className="composer-pasted-images">
                  {pastedImages.map((img) => (
                    <div key={img.id} className="pasted-img-chip">
                      <img src={img.dataUrl} alt={img.name} />
                      <button
                        type="button"
                        onClick={() =>
                          setPastedImages((prev) => prev.filter((p) => p.id !== img.id))
                        }
                        title="Remove image"
                      >
                        <X size={10} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <textarea
                ref={composerRef}
                className="composer-input"
                rows={2}
                value={composerText}
                onChange={handleComposerChange}
                onPaste={handleComposerPaste}
                onKeyDown={(e) => {
                  if (mentionState && filteredMentions.length > 0) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setMentionState((m) => ({
                        ...m,
                        activeIndex: (m.activeIndex + 1) % filteredMentions.length,
                      }));
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setMentionState((m) => ({
                        ...m,
                        activeIndex:
                          (m.activeIndex - 1 + filteredMentions.length) % filteredMentions.length,
                      }));
                      return;
                    }
                    if (e.key === 'Enter' || e.key === 'Tab') {
                      e.preventDefault();
                      insertMention(filteredMentions[mentionState.activeIndex]);
                      return;
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setMentionState(null);
                      return;
                    }
                  }

                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (!isGenerating && activeModel && (composerText.trim() || pastedImages.length > 0)) {
                      handleSend();
                    }
                  }
                }}
                placeholder={
                  settings.mode === 'agent'
                    ? 'Ask Lumina to inspect, edit, or run (@ to mention file)...'
                    : settings.mode === 'plan'
                      ? 'Describe what to research & plan (read-only)...'
                      : 'Ask Lumina anything...'
                }
              />

              <div className="composer-toolbar">
                <div className="composer-left">
                  <div className="mode-switch">
                    <button
                      type="button"
                      className={settings.mode === 'agent' ? 'active' : ''}
                      onClick={() => handleModeChange('agent')}
                      title="Agent mode: workspace + MCP tools"
                    >
                      <Wrench size={11} />
                      <span>Agent</span>
                    </button>
                    <button
                      type="button"
                      className={settings.mode === 'plan' ? 'active' : ''}
                      onClick={() => handleModeChange('plan')}
                      title="Plan mode: read-only research & architecture"
                    >
                      <ShieldCheck size={11} />
                      <span>Plan</span>
                    </button>
                    <button
                      type="button"
                      className={settings.mode === 'chat' ? 'active' : ''}
                      onClick={() => handleModeChange('chat')}
                      title="Chat mode: conversation only"
                    >
                      <MessageSquare size={11} />
                      <span>Chat</span>
                    </button>
                  </div>

                  {settings.mode === 'agent' && (
                    <ApprovalSelector
                      approvalPolicy={settings.approvalPolicy}
                      autoApprove={settings.autoApprove}
                      onChange={handleApprovalChange}
                    />
                  )}

                  <button
                    type="button"
                    className={`stream-pill ${settings.stream !== false ? 'active' : ''}`}
                    onClick={handleToggleStream}
                    title="Toggle SSE streaming"
                  >
                    <Zap size={11} />
                    <span>{settings.stream !== false ? 'Stream' : 'Batch'}</span>
                  </button>
                </div>

                {isGenerating ? (
                  <button
                    type="button"
                    className="send-btn stop"
                    onClick={handleStop}
                    title="Stop generation"
                  >
                    <Square size={11} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="send-btn"
                    onClick={() => handleSend()}
                    disabled={!activeModel || (!composerText.trim() && pastedImages.length === 0)}
                    title="Send (Enter)"
                  >
                    <ArrowUp size={15} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {toast && (
        <div className={`toast ${toast.variant === 'error' ? 'error' : ''}`}>
          {toast.variant === 'error' ? <AlertTriangle size={13} /> : <CheckCircle2 size={13} />}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}

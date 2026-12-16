import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowDown,
  Bug,
  CheckCircle2,
  Code2,
  Download,
  Menu,
  PanelLeftOpen,
  Scale,
  Settings,
  Sparkles,
  SquarePen,
  X,
} from 'lucide-react';
import Sidebar from './components/Sidebar';
import ModelSelector from './components/ModelSelector';
import MessageBubble from './components/MessageBubble';
import Composer from './components/Composer';
import SettingsModal from './components/SettingsModal';
import { processAttachmentFiles } from './lib/attachments';
import { fetchHealth, fetchModels, sendChatCompletion } from './lib/api';
import {
  createMessageId,
  createNewChat,
  exportChatMarkdown,
  exportChatsJson,
  generateChatTitle,
  loadChats,
  loadSettings,
  saveChats,
  saveSettings,
} from './lib/storage';

const QUICK_PROMPTS = [
  {
    icon: Sparkles,
    label: 'Test Connection',
    prompt: 'Test connection & introduce yourself briefly',
  },
  {
    icon: Code2,
    label: 'Code & Syntax',
    prompt: 'Write a clean JavaScript async/await example',
  },
  {
    icon: Scale,
    label: 'Comparison',
    prompt: 'Compare REST API vs GraphQL in a table',
  },
  {
    icon: Bug,
    label: 'Debug Helper',
    prompt: 'Help debug a JSON parse error',
  },
];

function getTimeGreeting() {
  const hour = new Date().getHours();
  if (hour >= 4 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  return 'Good evening';
}

async function copyTextRaw(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

const MessageList = memo(function MessageList({
  messages,
  isGenerating,
  streamingMessageId,
  models,
  onCopy,
  onRegenerate,
  onEditAndResend,
  onDelete,
  onPreviewImage,
}) {
  let lastAssistantId = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'assistant') {
      lastAssistantId = messages[i].id;
      break;
    }
  }

  return (
    <div className="messages-list">
      {messages.map((msg) => (
        <MessageBubble
          key={msg.id}
          message={msg}
          isStreaming={isGenerating && msg.id === streamingMessageId}
          isLastAssistant={msg.id === lastAssistantId}
          models={models}
          onCopy={onCopy}
          onRegenerate={msg.role === 'assistant' ? onRegenerate : undefined}
          onEditAndResend={msg.role === 'user' ? onEditAndResend : undefined}
          onDelete={onDelete}
          onPreviewImage={onPreviewImage}
        />
      ))}
    </div>
  );
});

export default function App() {
  const [settings, setSettings] = useState(() => loadSettings());
  const [chats, setChats] = useState(() => {
    const existing = loadChats();
    return existing.length > 0 ? existing : [createNewChat()];
  });
  const [activeChatId, setActiveChatId] = useState(() => {
    const existing = loadChats();
    return existing[0]?.id || null;
  });

  const [models, setModels] = useState([]);
  const [connectionStatus, setConnectionStatus] = useState('checking');
  const [connectionError, setConnectionError] = useState('');
  const [isLoadingModels, setIsLoadingModels] = useState(false);

  const [composerText, setComposerText] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isDesktopCollapsed, setIsDesktopCollapsed] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [toast, setToast] = useState(null);
  const [previewImage, setPreviewImage] = useState(null);

  const abortControllerRef = useRef(null);
  const messagesScrollRef = useRef(null);
  const searchInputRef = useRef(null);
  const shouldAutoScrollRef = useRef(true);
  const toastTimerRef = useRef(null);
  const saveTimerRef = useRef(null);

  const showToast = useCallback((message, variant = 'success') => {
    if (!message) return;
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), message, variant });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 2500);
  }, []);

  const handleCopy = useCallback(
    async (text, feedbackMsg) => {
      const ok = await copyTextRaw(text);
      if (ok && feedbackMsg) {
        showToast(feedbackMsg);
      }
      return ok;
    },
    [showToast]
  );

  useEffect(() => {
    if (!activeChatId || !chats.some((c) => c.id === activeChatId)) {
      if (chats.length > 0) {
        setActiveChatId(chats[0].id);
      } else {
        const fresh = createNewChat(settings.model);
        setChats([fresh]);
        setActiveChatId(fresh.id);
      }
    }
  }, [activeChatId, chats, settings.model]);

  const activeChat = useMemo(
    () => chats.find((c) => c.id === activeChatId) || chats[0],
    [chats, activeChatId]
  );

  const activeModel = activeChat?.model || settings.model || models[0]?.id || '';

  // Keep refs in sync so callbacks remain referentially stable for React.memo children
  const chatsRef = useRef(chats);
  chatsRef.current = chats;
  const activeChatRef = useRef(activeChat);
  activeChatRef.current = activeChat;
  const activeChatIdRef = useRef(activeChatId);
  activeChatIdRef.current = activeChatId;
  const activeModelRef = useRef(activeModel);
  activeModelRef.current = activeModel;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const isGeneratingRef = useRef(isGenerating);
  isGeneratingRef.current = isGenerating;

  useEffect(() => {
    const activeTheme = settings.theme || 'dark';
    document.documentElement.setAttribute('data-theme', activeTheme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', activeTheme === 'light' ? '#ffffff' : '#131314');
    }
  }, [settings.theme]);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  // Debounce localStorage writes while streaming, flush immediately when idle
  useEffect(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (isGenerating) {
      saveTimerRef.current = setTimeout(() => {
        saveChats(chatsRef.current);
      }, 1500);
    } else {
      saveChats(chats);
    }
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }
    };
  }, [chats, isGenerating]);

  useEffect(() => {
    const flushOnUnload = () => saveChats(chatsRef.current);
    window.addEventListener('beforeunload', flushOnUnload);
    return () => window.removeEventListener('beforeunload', flushOnUnload);
  }, []);

  const loadModelsFromRouter = useCallback(
    async (customBaseUrl, customApiKey, { notify = false } = {}) => {
      setIsLoadingModels(true);
      setConnectionStatus((prev) => (prev === 'online' ? 'online' : 'checking'));
      setConnectionError('');
      try {
        const data = await fetchModels({
          baseUrl: customBaseUrl ?? settingsRef.current.baseUrl,
          apiKey: customApiKey ?? settingsRef.current.apiKey,
        });
        const list = Array.isArray(data.models) ? data.models : [];
        setModels(list);
        setConnectionStatus('online');
        setConnectionError('');

        if (list.length > 0) {
          setSettings((prev) => (prev.model ? prev : { ...prev, model: list[0].id }));
        }
        if (notify) {
          showToast(`Loaded ${list.length} ${list.length === 1 ? 'model' : 'models'}`);
        }
      } catch (err) {
        setConnectionStatus('offline');
        setConnectionError(err?.message || 'Unable to connect to API endpoint.');
      } finally {
        setIsLoadingModels(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let targetUrl = settingsRef.current.baseUrl;
      try {
        const health = await fetchHealth();
        if (
          !cancelled &&
          health?.defaultBaseUrl &&
          !localStorage.getItem('ninerouter_chat_settings_v1')
        ) {
          targetUrl = health.defaultBaseUrl;
          setSettings((prev) => ({ ...prev, baseUrl: health.defaultBaseUrl }));
        }
      } catch {
        // Ignore transient health errors
      }
      if (!cancelled) {
        loadModelsFromRouter(targetUrl, settingsRef.current.apiKey);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Jitter-free smart auto-scroll
  const handleScroll = useCallback(() => {
    const el = messagesScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom < 80;
    setShowScrollBottom(distanceFromBottom > 180);
  }, []);

  const handleUserScrollIntent = useCallback((e) => {
    if (e.type === 'wheel' && e.deltaY < 0) {
      shouldAutoScrollRef.current = false;
    } else if (e.type === 'touchmove') {
      const el = messagesScrollRef.current;
      if (el && el.scrollHeight - el.scrollTop - el.clientHeight > 60) {
        shouldAutoScrollRef.current = false;
      }
    }
  }, []);

  const scrollToBottom = useCallback(() => {
    const el = messagesScrollRef.current;
    if (!el) return;
    shouldAutoScrollRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const el = messagesScrollRef.current;
    if (!el || !shouldAutoScrollRef.current) return;
    const rafId = window.requestAnimationFrame(() => {
      if (shouldAutoScrollRef.current && messagesScrollRef.current) {
        messagesScrollRef.current.scrollTop = messagesScrollRef.current.scrollHeight;
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activeChat?.messages, isGenerating]);

  const handleSelectModel = useCallback((modelId) => {
    setSettings((prev) => ({ ...prev, model: modelId }));
    const currentId = activeChatIdRef.current;
    if (currentId) {
      setChats((prev) =>
        prev.map((c) => (c.id === currentId ? { ...c, model: modelId } : c))
      );
    }
  }, []);

  const handleToggleFavoriteModel = useCallback((modelId) => {
    setSettings((prev) => {
      const current = Array.isArray(prev.favoriteModels) ? prev.favoriteModels : [];
      const exists = current.includes(modelId);
      const next = exists ? current.filter((m) => m !== modelId) : [modelId, ...current];
      return { ...prev, favoriteModels: next };
    });
  }, []);

  const handleNewChat = useCallback(() => {
    if (isGeneratingRef.current) {
      abortControllerRef.current?.abort();
    }
    const fresh = createNewChat(activeModelRef.current);
    setChats((prev) => [fresh, ...prev]);
    setActiveChatId(fresh.id);
    setPendingAttachments([]);
    setSidebarOpen(false);
    setShowScrollBottom(false);
    shouldAutoScrollRef.current = true;
  }, []);

  const handleSelectChat = useCallback((chatId) => {
    if (isGeneratingRef.current && chatId !== activeChatIdRef.current) {
      abortControllerRef.current?.abort();
    }
    setActiveChatId(chatId);
    setSidebarOpen(false);
    setShowScrollBottom(false);
    shouldAutoScrollRef.current = true;
  }, []);

  const handleTogglePinChat = useCallback((chatId) => {
    setChats((prev) =>
      prev.map((c) => (c.id === chatId ? { ...c, pinned: !c.pinned } : c))
    );
  }, []);

  const handleRenameChat = useCallback((chatId, newTitle) => {
    setChats((prev) =>
      prev.map((c) => (c.id === chatId ? { ...c, title: newTitle } : c))
    );
  }, []);

  const handleDeleteChat = useCallback((chatId) => {
    if (isGeneratingRef.current && chatId === activeChatIdRef.current) {
      abortControllerRef.current?.abort();
    }
    setChats((prev) => {
      const remaining = prev.filter((c) => c.id !== chatId);
      if (remaining.length === 0) {
        const fresh = createNewChat(activeModelRef.current);
        setActiveChatId(fresh.id);
        return [fresh];
      }
      if (chatId === activeChatIdRef.current) {
        setActiveChatId(remaining[0].id);
      }
      return remaining;
    });
  }, []);

  const runCompletion = useCallback(async (chatId, conversationMessages, modelToUse) => {
    if (!modelToUse) return;
    const assistantMsgId = createMessageId();
    const assistantPlaceholder = {
      id: assistantMsgId,
      role: 'assistant',
      content: '',
      reasoning: '',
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
              messages: [...conversationMessages, assistantPlaceholder],
            }
          : c
      )
    );

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsGenerating(true);
    setStreamingMessageId(assistantMsgId);

    const updateAssistantMessage = (patch) => {
      setChats((prev) =>
        prev.map((c) => {
          if (c.id !== chatId) return c;
          return {
            ...c,
            updatedAt: Date.now(),
            messages: c.messages.map((m) =>
              m.id === assistantMsgId ? { ...m, ...patch } : m
            ),
          };
        })
      );
    };

    try {
      const s = settingsRef.current;
      const result = await sendChatCompletion({
        baseUrl: s.baseUrl,
        apiKey: s.apiKey,
        model: modelToUse,
        messages: conversationMessages,
        systemPrompt: s.systemPrompt,
        temperature: s.temperature,
        maxTokens: s.maxTokens,
        stream: s.stream,
        signal: controller.signal,
        onChunk: (partial) => {
          updateAssistantMessage({
            content: partial.content,
            reasoning: partial.reasoning,
            model: partial.model || modelToUse,
            usage: partial.usage,
            ttftMs: partial.ttftMs,
            thinkingDurationMs: partial.thinkingDurationMs,
            durationMs: partial.durationMs,
            tokensPerSec: partial.tokensPerSec,
          });
        },
      });

      updateAssistantMessage({
        content: result.content,
        reasoning: result.reasoning,
        model: result.model || modelToUse,
        usage: result.usage,
        ttftMs: result.ttftMs,
        thinkingDurationMs: result.thinkingDurationMs,
        durationMs: result.durationMs,
        tokensPerSec: result.tokensPerSec,
      });
    } catch (err) {
      if (err?.name !== 'AbortError') {
        updateAssistantMessage({
          error: err?.message || 'An error occurred while contacting the API.',
        });
      }
    } finally {
      abortControllerRef.current = null;
      setIsGenerating(false);
      setStreamingMessageId(null);
    }
  }, []);

  const handleAddFiles = useCallback(
    async (fileList) => {
      const { attachments, errors } = await processAttachmentFiles(fileList);
      if (attachments.length > 0) {
        setPendingAttachments((prev) => [...prev, ...attachments].slice(0, 8));
      }
      if (errors.length > 0) {
        showToast(errors[0], 'error');
      }
    },
    [showToast]
  );

  const handleRemoveAttachment = useCallback((attId) => {
    setPendingAttachments((prev) => prev.filter((a) => a.id !== attId));
  }, []);

  const handleSend = async (overrideText) => {
    const isOverride = typeof overrideText === 'string';
    const text = (isOverride ? overrideText : composerText).trim();
    const attachmentsToSend = isOverride ? [] : pendingAttachments;

    if ((!text && attachmentsToSend.length === 0) || isGenerating || !activeChat) return;

    if (!activeModel) {
      setSettingsOpen(true);
      return;
    }

    if (!isOverride) {
      setComposerText('');
      setPendingAttachments([]);
    }

    const userMsg = {
      id: createMessageId(),
      role: 'user',
      content: text,
      attachments: attachmentsToSend.length > 0 ? attachmentsToSend : undefined,
      createdAt: Date.now(),
    };

    const nextMessages = [...activeChat.messages, userMsg];
    const shouldRename =
      activeChat.messages.length === 0 &&
      (activeChat.title === 'New Chat' || activeChat.title === 'Chat Baru' || !activeChat.title);

    setChats((prev) =>
      prev.map((c) =>
        c.id === activeChat.id
          ? {
              ...c,
              title: shouldRename ? generateChatTitle(text, attachmentsToSend) : c.title,
              model: activeModel,
              updatedAt: Date.now(),
              messages: nextMessages,
            }
          : c
      )
    );

    await runCompletion(activeChat.id, nextMessages, activeModel);
  };

  const handleStop = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const handleRegenerate = useCallback(
    async (assistantMessageId, overrideModelId) => {
      const chat = activeChatRef.current;
      const chosenModel = overrideModelId || activeModelRef.current;
      if (isGeneratingRef.current || !chat || !chosenModel) return;

      if (overrideModelId) {
        setSettings((prev) => ({ ...prev, model: overrideModelId }));
      }

      const idx = chat.messages.findIndex((m) => m.id === assistantMessageId);
      if (idx === -1) return;
      const historyUpToPrompt = chat.messages.slice(0, idx);
      await runCompletion(chat.id, historyUpToPrompt, chosenModel);
    },
    [runCompletion]
  );

  const handleEditAndResend = useCallback(
    async (userMessageId, newContent) => {
      const chat = activeChatRef.current;
      const model = activeModelRef.current;
      if (isGeneratingRef.current || !chat || !model) return;
      const idx = chat.messages.findIndex((m) => m.id === userMessageId);
      if (idx === -1) return;
      const truncated = chat.messages.slice(0, idx);
      const updatedUserMsg = {
        ...chat.messages[idx],
        content: newContent,
        createdAt: Date.now(),
      };
      const nextMessages = [...truncated, updatedUserMsg];

      setChats((prev) =>
        prev.map((c) =>
          c.id === chat.id ? { ...c, updatedAt: Date.now(), messages: nextMessages } : c
        )
      );

      await runCompletion(chat.id, nextMessages, model);
    },
    [runCompletion]
  );

  const handleDeleteMessage = useCallback((messageId) => {
    const chatId = activeChatIdRef.current;
    if (isGeneratingRef.current || !chatId) return;
    setChats((prev) =>
      prev.map((c) =>
        c.id === chatId
          ? {
              ...c,
              updatedAt: Date.now(),
              messages: c.messages.filter((m) => m.id !== messageId),
            }
          : c
      )
    );
  }, []);

  const handleClearCurrentChat = useCallback(() => {
    const chatId = activeChatIdRef.current;
    if (isGeneratingRef.current || !chatId) return;
    setChats((prev) =>
      prev.map((c) =>
        c.id === chatId ? { ...c, title: 'New Chat', updatedAt: Date.now(), messages: [] } : c
      )
    );
    showToast('Chat cleared');
  }, [showToast]);

  const handleUpdateSettings = useCallback(
    (nextSettings) => {
      const endpointChanged =
        nextSettings.baseUrl !== settingsRef.current.baseUrl ||
        nextSettings.apiKey !== settingsRef.current.apiKey;
      setSettings(nextSettings);
      showToast('Settings saved');
      if (endpointChanged) {
        loadModelsFromRouter(nextSettings.baseUrl, nextSettings.apiKey);
      }
    },
    [loadModelsFromRouter, showToast]
  );

  const handleModelsLoadedFromModal = useCallback((loadedModels, resolvedBaseUrl) => {
    setModels(loadedModels);
    setConnectionStatus('online');
    setConnectionError('');
    if (loadedModels.length > 0 && !settingsRef.current.model) {
      setSettings((prev) => ({
        ...prev,
        baseUrl: resolvedBaseUrl || prev.baseUrl,
        model: loadedModels[0].id,
      }));
    }
  }, []);

  const handleExportChats = useCallback(() => {
    exportChatsJson(chatsRef.current);
    showToast('Chat history exported');
  }, [showToast]);

  const handleExportActiveMarkdown = useCallback(() => {
    if (!activeChatRef.current?.messages?.length) return;
    exportChatMarkdown(activeChatRef.current);
    showToast('Chat exported to Markdown (.md)');
  }, [showToast]);

  const handleClearAllChats = useCallback(() => {
    const fresh = createNewChat(activeModelRef.current);
    setChats([fresh]);
    setActiveChatId(fresh.id);
    showToast('All chats deleted');
  }, [showToast]);

  const handleToggleTheme = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      theme: prev.theme === 'dark' ? 'light' : 'dark',
    }));
  }, []);

  const handleOpenSettings = useCallback(() => setSettingsOpen(true), []);
  const handleCloseSidebar = useCallback(() => setSidebarOpen(false), []);
  const handleToggleDesktopCollapse = useCallback(
    () => setIsDesktopCollapsed((prev) => !prev),
    []
  );

  // Global keyboard shortcuts (Ctrl/Cmd+K, Ctrl/Cmd+B, Ctrl/Cmd+Shift+O, Ctrl/Cmd+,)
  useEffect(() => {
    const onGlobalKey = (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape' && previewImage) {
        setPreviewImage(null);
        return;
      }
      if (!mod) return;

      const lower = e.key.toLowerCase();
      if (lower === 'k') {
        e.preventDefault();
        if (window.innerWidth <= 820) {
          setSidebarOpen(true);
        } else {
          setIsDesktopCollapsed(false);
        }
        setTimeout(() => searchInputRef.current?.focus(), 40);
      } else if (lower === 'b' && !e.shiftKey) {
        e.preventDefault();
        if (window.innerWidth <= 820) {
          setSidebarOpen((prev) => !prev);
        } else {
          setIsDesktopCollapsed((prev) => !prev);
        }
      } else if (lower === 'o' && e.shiftKey) {
        e.preventDefault();
        handleNewChat();
      } else if (e.key === ',') {
        e.preventDefault();
        setSettingsOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [handleNewChat, previewImage]);

  const hasMessages = (activeChat?.messages?.length || 0) > 0;
  const greeting = useMemo(() => getTimeGreeting(), []);

  return (
    <div className="app-shell">
      <Sidebar
        chats={chats}
        activeChatId={activeChat?.id}
        onSelectChat={handleSelectChat}
        onNewChat={handleNewChat}
        onTogglePinChat={handleTogglePinChat}
        onRenameChat={handleRenameChat}
        onDeleteChat={handleDeleteChat}
        onOpenSettings={handleOpenSettings}
        theme={settings.theme}
        onToggleTheme={handleToggleTheme}
        connectionStatus={connectionStatus}
        modelsCount={models.length}
        isOpen={sidebarOpen}
        isDesktopCollapsed={isDesktopCollapsed}
        onToggleDesktopCollapse={handleToggleDesktopCollapse}
        onClose={handleCloseSidebar}
        searchInputRef={searchInputRef}
      />

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn ghost mobile-only"
              onClick={() => setSidebarOpen(true)}
              title="Open chat list"
            >
              <Menu size={18} />
            </button>

            {isDesktopCollapsed && (
              <>
                <button
                  type="button"
                  className="icon-btn ghost desktop-only"
                  onClick={handleToggleDesktopCollapse}
                  title="Show sidebar (Ctrl+B)"
                >
                  <PanelLeftOpen size={17} />
                </button>
                <button
                  type="button"
                  className="icon-btn ghost desktop-only"
                  onClick={handleNewChat}
                  title="New Chat (Ctrl+Shift+O)"
                >
                  <SquarePen size={17} />
                </button>
              </>
            )}

            <ModelSelector
              models={models}
              selectedModel={activeModel}
              favoriteModels={settings.favoriteModels}
              onSelectModel={handleSelectModel}
              onToggleFavoriteModel={handleToggleFavoriteModel}
              onRefresh={() => loadModelsFromRouter(undefined, undefined, { notify: true })}
              isLoading={isLoadingModels}
              connectionStatus={connectionStatus}
            />
          </div>

          <div className="topbar-right">
            {hasMessages && (
              <button
                type="button"
                className="icon-btn ghost"
                onClick={handleExportActiveMarkdown}
                title="Export this chat to Markdown (.md)"
              >
                <Download size={17} />
              </button>
            )}

            <button
              type="button"
              className="icon-btn ghost"
              onClick={handleNewChat}
              title="New chat"
            >
              <SquarePen size={17} />
            </button>

            <button
              type="button"
              className="icon-btn ghost"
              onClick={handleOpenSettings}
              title="Settings (Ctrl+,)"
            >
              <Settings size={17} />
            </button>
          </div>
        </header>

        {!hasMessages ? (
          <div className="hero-stage">
            <motion.div
              className="hero-content"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="hero-header">
                <div className="hero-emblem" aria-hidden="true">
                  <Sparkles size={20} />
                </div>
                <h1 className="hero-greeting">{greeting}. What can I help you with?</h1>
                <p className="hero-subtitle">
                  {activeModel ? (
                    <>
                      Active model: <strong>{activeModel}</strong>
                    </>
                  ) : (
                    'Select a model to start chatting'
                  )}
                </p>
              </div>

              {connectionStatus === 'offline' && (
                <div className="offline-banner">
                  <AlertTriangle size={18} />
                  <div>
                    <strong>API endpoint not connected</strong>
                    <p>{connectionError || 'Please make sure your router service is running.'}</p>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary small"
                    onClick={handleOpenSettings}
                  >
                    Open Settings
                  </button>
                </div>
              )}

              <Composer
                variant="hero"
                value={composerText}
                onChange={setComposerText}
                onSend={() => handleSend()}
                onStop={handleStop}
                isGenerating={isGenerating}
                canSend={Boolean(activeModel)}
                stream={settings.stream}
                onToggleStream={() =>
                  setSettings((prev) => ({ ...prev, stream: !prev.stream }))
                }
                hasSystemPrompt={Boolean(settings.systemPrompt?.trim())}
                onOpenSettings={handleOpenSettings}
                onClearChat={handleClearCurrentChat}
                hasMessages={hasMessages}
                selectedModel={activeModel}
                attachments={pendingAttachments}
                onAddFiles={handleAddFiles}
                onRemoveAttachment={handleRemoveAttachment}
              />

              {connectionStatus !== 'offline' && (
                <div className="starter-pills">
                  {QUICK_PROMPTS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.prompt}
                        type="button"
                        className="starter-pill"
                        disabled={!activeModel}
                        onClick={() => handleSend(item.prompt)}
                      >
                        <Icon size={14} className="starter-pill-icon" />
                        <span>{item.prompt}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </motion.div>
          </div>
        ) : (
          <>
            <div
              className="messages-container"
              ref={messagesScrollRef}
              onScroll={handleScroll}
              onWheel={handleUserScrollIntent}
              onTouchMove={handleUserScrollIntent}
            >
              <MessageList
                messages={activeChat.messages}
                isGenerating={isGenerating}
                streamingMessageId={streamingMessageId}
                models={models}
                onCopy={handleCopy}
                onRegenerate={handleRegenerate}
                onEditAndResend={handleEditAndResend}
                onDelete={handleDeleteMessage}
                onPreviewImage={setPreviewImage}
              />
            </div>

            <div className="composer-region">
              <AnimatePresence>
                {showScrollBottom && (
                  <motion.button
                    type="button"
                    className="scroll-bottom-fab"
                    onClick={scrollToBottom}
                    initial={{ opacity: 0, y: 8, scale: 0.9 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 8, scale: 0.9 }}
                    transition={{ duration: 0.16 }}
                    title="Scroll to latest message"
                  >
                    <ArrowDown size={15} />
                  </motion.button>
                )}
              </AnimatePresence>

              <Composer
                variant="docked"
                value={composerText}
                onChange={setComposerText}
                onSend={() => handleSend()}
                onStop={handleStop}
                isGenerating={isGenerating}
                canSend={Boolean(activeModel)}
                stream={settings.stream}
                onToggleStream={() =>
                  setSettings((prev) => ({ ...prev, stream: !prev.stream }))
                }
                hasSystemPrompt={Boolean(settings.systemPrompt?.trim())}
                onOpenSettings={handleOpenSettings}
                onClearChat={handleClearCurrentChat}
                hasMessages={hasMessages}
                selectedModel={activeModel}
                attachments={pendingAttachments}
                onAddFiles={handleAddFiles}
                onRemoveAttachment={handleRemoveAttachment}
              />

              <div className="composer-caption">
                Lumina can make mistakes. Please verify important responses.
              </div>
            </div>
          </>
        )}
      </main>

      <SettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        onModelsLoaded={handleModelsLoadedFromModal}
        onExportChats={handleExportChats}
        onClearAllChats={handleClearAllChats}
        chatsCount={chats.length}
      />

      <AnimatePresence>
        {previewImage && (
          <motion.div
            className="lightbox-backdrop"
            onClick={() => setPreviewImage(null)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
          >
            <button
              type="button"
              className="lightbox-close"
              onClick={() => setPreviewImage(null)}
              title="Close preview (Esc)"
            >
              <X size={20} />
            </button>
            <motion.img
              src={previewImage.dataUrl}
              alt={previewImage.name}
              className="lightbox-img"
              onClick={(e) => e.stopPropagation()}
              initial={{ scale: 0.94, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              transition={{ duration: 0.18 }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            className={`toast-pill ${toast.variant === 'error' ? 'error' : ''}`}
            initial={{ opacity: 0, y: 12, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.95 }}
            transition={{ duration: 0.16 }}
          >
            {toast.variant === 'error' ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}
            <span>{toast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

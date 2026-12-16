import React, { memo, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Moon,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-react';

function getGroupLabel(chat) {
  if (chat.pinned) return 'Pinned';
  const ts = chat.updatedAt || chat.createdAt || 0;
  if (!ts) return 'Older';

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86400000;
  const startOf7Days = startOfToday - 6 * 86400000;

  if (ts >= startOfToday) return 'Today';
  if (ts >= startOfYesterday) return 'Yesterday';
  if (ts >= startOf7Days) return 'Last 7 Days';
  return 'Older';
}

const GROUP_ORDER = ['Pinned', 'Today', 'Yesterday', 'Last 7 Days', 'Older'];

const Sidebar = memo(function Sidebar({
  chats,
  activeChatId,
  onSelectChat,
  onNewChat,
  onTogglePinChat,
  onRenameChat,
  onDeleteChat,
  onOpenSettings,
  theme,
  onToggleTheme,
  connectionStatus,
  modelsCount,
  isOpen,
  isDesktopCollapsed,
  onToggleDesktopCollapse,
  onClose,
  searchInputRef,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editingTitle, setEditingTitle] = useState('');

  const groupedChats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = [...chats]
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      })
      .filter((chat) => {
        if (!q) return true;
        const inTitle = (chat.title || '').toLowerCase().includes(q);
        const inModel = (chat.model || '').toLowerCase().includes(q);
        const inMessages = chat.messages?.some((m) =>
          (m.content || '').toLowerCase().includes(q)
        );
        return inTitle || inModel || inMessages;
      });

    const buckets = new Map();
    for (const label of GROUP_ORDER) buckets.set(label, []);
    for (const chat of filtered) {
      const label = getGroupLabel(chat);
      buckets.get(label).push(chat);
    }
    return GROUP_ORDER.map((label) => ({ label, items: buckets.get(label) })).filter(
      (g) => g.items.length > 0
    );
  }, [chats, searchQuery]);

  const startEditing = (e, chat) => {
    e.stopPropagation();
    setEditingId(chat.id);
    setEditingTitle(chat.title || 'New Chat');
  };

  const commitEditing = (e, chatId) => {
    e?.stopPropagation?.();
    const trimmed = editingTitle.trim();
    if (trimmed) {
      onRenameChat(chatId, trimmed);
    }
    setEditingId(null);
    setEditingTitle('');
  };

  const cancelEditing = (e) => {
    e?.stopPropagation?.();
    setEditingId(null);
    setEditingTitle('');
  };

  const isOnline = connectionStatus === 'online';
  const isChecking = connectionStatus === 'checking';

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            className="sidebar-backdrop"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
          />
        )}
      </AnimatePresence>

      <aside
        className={`sidebar ${isOpen ? 'open' : ''} ${isDesktopCollapsed ? 'collapsed' : ''}`}
      >
        <div className="sidebar-inner">
          <div className="sidebar-header">
            <div className="brand-row">
              <div className="brand-mark">
                <div className="brand-logo" aria-hidden="true">
                  <Sparkles size={14} />
                </div>
                <span className="brand-title">Lumina</span>
              </div>

              <button
                type="button"
                className="icon-btn ghost desktop-only"
                onClick={onToggleDesktopCollapse}
                title="Hide sidebar (Ctrl+B)"
              >
                <PanelLeftClose size={17} />
              </button>

              <button
                type="button"
                className="icon-btn ghost mobile-only"
                onClick={onClose}
                title="Close sidebar"
              >
                <X size={18} />
              </button>
            </div>

            <motion.button
              type="button"
              className="new-chat-btn"
              onClick={onNewChat}
              whileTap={{ scale: 0.985 }}
              transition={{ duration: 0.1 }}
            >
              <Plus size={16} />
              <span>New Chat</span>
              <kbd className="kbd-hint desktop-only">Ctrl+Shift+O</kbd>
            </motion.button>

            <div className="sidebar-search">
              <Search size={14} className="search-icon" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search chats..."
                aria-label="Search chat history"
              />
              {searchQuery ? (
                <button
                  type="button"
                  className="search-clear"
                  onClick={() => setSearchQuery('')}
                  title="Clear search"
                >
                  <X size={13} />
                </button>
              ) : (
                <kbd className="search-kbd desktop-only">Ctrl K</kbd>
              )}
            </div>
          </div>

          <div className="chat-list">
            {groupedChats.length === 0 ? (
              <div className="chat-list-empty">
                {searchQuery ? 'No matching chats found.' : 'No chat history yet.'}
              </div>
            ) : (
              groupedChats.map((group) => (
                <div key={group.label} className="chat-group">
                  <div className="chat-group-label">{group.label}</div>
                  {group.items.map((chat) => {
                    const isActive = chat.id === activeChatId;
                    const isEditing = editingId === chat.id;
                    return (
                      <div
                        key={chat.id}
                        className={`chat-item ${isActive ? 'active' : ''}`}
                        onClick={() => {
                          if (!isEditing) onSelectChat(chat.id);
                        }}
                      >
                        {isActive && (
                          <motion.div
                            layoutId="activeChatHighlight"
                            className="chat-item-highlight"
                            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                          />
                        )}

                        <div className="chat-item-body">
                          {isEditing ? (
                            <div
                              className="chat-rename-row"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="text"
                                value={editingTitle}
                                autoFocus
                                onChange={(e) => setEditingTitle(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') commitEditing(e, chat.id);
                                  if (e.key === 'Escape') cancelEditing(e);
                                }}
                              />
                              <button
                                type="button"
                                className="icon-btn tiny"
                                onClick={(e) => commitEditing(e, chat.id)}
                                title="Save title"
                              >
                                <Check size={13} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn tiny"
                                onClick={cancelEditing}
                                title="Cancel"
                              >
                                <X size={13} />
                              </button>
                            </div>
                          ) : (
                            <div className="chat-item-title-row">
                              {chat.pinned && <Pin size={11} className="chat-pin-mark" />}
                              <span className="chat-item-title">
                                {chat.title || 'New Chat'}
                              </span>
                            </div>
                          )}
                        </div>

                        {!isEditing && (
                          <div
                            className="chat-item-actions"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              className="icon-btn tiny"
                              onClick={() => onTogglePinChat(chat.id)}
                              title={chat.pinned ? 'Unpin chat' : 'Pin chat'}
                            >
                              {chat.pinned ? <PinOff size={12.5} /> : <Pin size={12.5} />}
                            </button>
                            <button
                              type="button"
                              className="icon-btn tiny"
                              onClick={(e) => startEditing(e, chat)}
                              title="Rename chat"
                            >
                              <Pencil size={12.5} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn tiny danger"
                              onClick={() => onDeleteChat(chat.id)}
                              title="Delete chat"
                            >
                              <Trash2 size={12.5} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>

          <div className="sidebar-footer">
            <button
              type="button"
              className={`sidebar-status-btn ${
                isOnline ? 'online' : isChecking ? 'checking' : 'offline'
              }`}
              onClick={onOpenSettings}
              title="Click to configure API connection"
            >
              <span className="status-dot" />
              <span className="status-text">
                {isChecking
                  ? 'Connecting...'
                  : isOnline
                    ? `Online • ${modelsCount} ${modelsCount === 1 ? 'model' : 'models'}`
                    : 'Offline'}
              </span>
            </button>

            <div className="sidebar-footer-actions">
              <button
                type="button"
                className="icon-btn ghost"
                onClick={onOpenSettings}
                title="Settings (Ctrl+,)"
              >
                <Settings size={16} />
              </button>
              <button
                type="button"
                className="icon-btn ghost"
                onClick={onToggleTheme}
                title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              >
                {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
              </button>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
});

export default Sidebar;

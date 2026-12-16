import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  Pencil,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { renderMarkdown } from '../lib/markdown';
import { formatBytes } from '../lib/attachments';

function formatMs(ms) {
  if (typeof ms !== 'number' || Number.isNaN(ms)) return null;
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatDurationSec(ms) {
  if (typeof ms !== 'number' || Number.isNaN(ms)) return null;
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

const MessageBubble = memo(function MessageBubble({
  message,
  isStreaming,
  isLastAssistant,
  models = [],
  onCopy,
  onRegenerate,
  onEditAndResend,
  onDelete,
  onPreviewImage,
}) {
  const isUser = message.role === 'user';
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [showReasoning, setShowReasoning] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(message.content || '');
  const [expandedFileId, setExpandedFileId] = useState(null);
  const [switchMenuOpen, setSwitchMenuOpen] = useState(false);
  const switchMenuRef = useRef(null);

  useEffect(() => {
    if (!switchMenuOpen) return;
    const handleOutside = (e) => {
      if (switchMenuRef.current && !switchMenuRef.current.contains(e.target)) {
        setSwitchMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [switchMenuOpen]);

  const renderedHtml = useMemo(() => {
    if (isUser || !message.content) return '';
    return renderMarkdown(message.content, { isStreaming });
  }, [isUser, message.content, isStreaming]);

  const handleCopyMessage = async () => {
    const ok = await onCopy(message.content || '', 'Message copied');
    if (ok) {
      setCopiedMsg(true);
      setTimeout(() => setCopiedMsg(false), 1500);
    }
  };

  const handleMarkdownClick = async (e) => {
    const wrapBtn = e.target.closest('.code-wrap-btn');
    if (wrapBtn) {
      const block = wrapBtn.closest('.code-block');
      if (block) {
        const isWrapped = block.classList.toggle('wrapped');
        wrapBtn.classList.toggle('active', isWrapped);
      }
      return;
    }

    const copyBtn = e.target.closest('.code-copy-btn');
    if (!copyBtn) return;
    const codeEl = copyBtn.closest('.code-block')?.querySelector('code');
    if (!codeEl) return;
    const ok = await onCopy(codeEl.textContent || '', 'Code copied');
    if (ok) {
      copyBtn.textContent = 'Copied';
      copyBtn.classList.add('copied');
      setTimeout(() => {
        copyBtn.textContent = 'Copy';
        copyBtn.classList.remove('copied');
      }, 1500);
    }
  };

  const handleSaveEdit = () => {
    const trimmed = editText.trim();
    if (!trimmed) return;
    setIsEditing(false);
    onEditAndResend(message.id, trimmed);
  };

  const usageTotal =
    message.usage?.total_tokens ??
    (typeof message.usage?.prompt_tokens === 'number' &&
    typeof message.usage?.completion_tokens === 'number'
      ? message.usage.prompt_tokens + message.usage.completion_tokens
      : null);

  const isThinkingActive = isStreaming && !message.content && !message.error;
  const attachments = Array.isArray(message.attachments) ? message.attachments : [];
  const imageAttachments = attachments.filter((a) => a.type === 'image');
  const textAttachments = attachments.filter((a) => a.type === 'text');

  const telemetryParts = [];
  if (message.ttftMs != null) telemetryParts.push(`TTFT ${formatDurationSec(message.ttftMs)}`);
  if (message.durationMs != null) telemetryParts.push(formatDurationSec(message.durationMs));
  if (usageTotal != null) telemetryParts.push(`${usageTotal} tok`);
  if (message.tokensPerSec != null) telemetryParts.push(`${message.tokensPerSec} tok/s`);

  return (
    <motion.div
      className={`message-row ${isUser ? 'user' : 'assistant'} ${
        isLastAssistant ? 'latest-assistant' : ''
      }`}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
    >
      {!isUser && (
        <div className={`assistant-emblem ${isStreaming ? 'streaming' : ''}`} aria-hidden="true">
          <Sparkles size={14} />
        </div>
      )}

      <div className="message-content-col">
        {!isUser && message.model && (
          <div className="assistant-model-label" title="Responding model">
            {message.model}
          </div>
        )}

        {isUser ? (
          isEditing ? (
            <div className="message-edit-box">
              <textarea
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                rows={3}
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSaveEdit();
                  }
                  if (e.key === 'Escape') {
                    setIsEditing(false);
                    setEditText(message.content || '');
                  }
                }}
              />
              <div className="message-edit-actions">
                <button
                  type="button"
                  className="btn-secondary small"
                  onClick={() => {
                    setIsEditing(false);
                    setEditText(message.content || '');
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn-primary small"
                  onClick={handleSaveEdit}
                  disabled={!editText.trim()}
                >
                  Save &amp; Resend
                </button>
              </div>
            </div>
          ) : (
            <div className="user-turn-stack">
              {imageAttachments.length > 0 && (
                <div className="user-attachments-images">
                  {imageAttachments.map((img) =>
                    img.dataUrl ? (
                      <button
                        key={img.id}
                        type="button"
                        className="user-image-thumb"
                        onClick={() => onPreviewImage?.(img)}
                        title={`View ${img.name}`}
                      >
                        <img src={img.dataUrl} alt={img.name} loading="lazy" />
                      </button>
                    ) : (
                      <div key={img.id} className="user-file-chip muted">
                        <span>{img.name} (image archived)</span>
                      </div>
                    )
                  )}
                </div>
              )}

              {textAttachments.length > 0 && (
                <div className="user-attachments-files">
                  {textAttachments.map((file) => {
                    const expanded = expandedFileId === file.id;
                    return (
                      <div key={file.id} className="user-file-card">
                        <button
                          type="button"
                          className="user-file-chip"
                          onClick={() =>
                            setExpandedFileId((prev) => (prev === file.id ? null : file.id))
                          }
                        >
                          <FileCode2 size={13} />
                          <span className="file-chip-name">{file.name}</span>
                          <span className="file-chip-size">{formatBytes(file.size)}</span>
                        </button>
                        {expanded && (
                          <pre className="user-file-preview">{file.textContent}</pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {message.content && <div className="user-bubble">{message.content}</div>}
            </div>
          )
        ) : (
          <div className="assistant-body">
            {(message.reasoning || isThinkingActive) && (
              <div className="thinking-block">
                <button
                  type="button"
                  className="thinking-toggle"
                  onClick={() => setShowReasoning((prev) => !prev)}
                >
                  <Brain size={14} className={isThinkingActive ? 'pulse-icon' : ''} />
                  <span className={isThinkingActive ? 'shimmer-text' : ''}>
                    {isThinkingActive
                      ? 'Thinking...'
                      : message.thinkingDurationMs
                        ? `Thought for ${formatMs(message.thinkingDurationMs)}`
                        : 'Thinking process'}
                  </span>
                  <motion.span
                    className="thinking-chevron"
                    animate={{ rotate: showReasoning ? 90 : 0 }}
                    transition={{ duration: 0.16 }}
                    style={{ display: 'inline-flex' }}
                  >
                    <ChevronRight size={14} />
                  </motion.span>
                </button>

                <AnimatePresence initial={false}>
                  {showReasoning && message.reasoning && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                      style={{ overflow: 'hidden' }}
                    >
                      <pre className="thinking-content">{message.reasoning}</pre>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {message.content ? (
              <div
                className={`markdown-body ${isStreaming ? 'streaming' : ''}`}
                onClick={handleMarkdownClick}
                dangerouslySetInnerHTML={{ __html: renderedHtml }}
              />
            ) : isStreaming && !message.error ? (
              <div className="typing-dots" aria-label="Waiting for response">
                <span />
                <span />
                <span />
              </div>
            ) : null}

            <AnimatePresence>
              {message.error && (
                <motion.div
                  className="message-error-card"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                >
                  <AlertCircle size={16} className="error-icon" />
                  <div className="error-body">
                    <div className="error-title">Failed to get response</div>
                    <div className="error-text">{message.error}</div>
                  </div>
                  {onRegenerate && (
                    <button
                      type="button"
                      className="btn-secondary small"
                      onClick={() => onRegenerate(message.id)}
                    >
                      <RotateCcw size={13} />
                      <span>Retry</span>
                    </button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {!isEditing && (
          <div className="message-footer">
            <div className="message-actions">
              {message.content && (
                <button
                  type="button"
                  className="msg-action-btn"
                  onClick={handleCopyMessage}
                  title="Copy text"
                >
                  {copiedMsg ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedMsg ? 'Copied' : 'Copy'}</span>
                </button>
              )}

              {isUser && !isStreaming && onEditAndResend && (
                <button
                  type="button"
                  className="msg-action-btn"
                  onClick={() => {
                    setEditText(message.content || '');
                    setIsEditing(true);
                  }}
                  title="Edit and resend"
                >
                  <Pencil size={13} />
                  <span>Edit</span>
                </button>
              )}

              {!isUser && !isStreaming && onRegenerate && (
                <>
                  <button
                    type="button"
                    className="msg-action-btn"
                    onClick={() => onRegenerate(message.id)}
                    title="Regenerate with currently active model"
                  >
                    <RotateCcw size={13} />
                    <span>Regenerate</span>
                  </button>

                  {models.length > 1 && (
                    <div className="switch-model-wrap" ref={switchMenuRef}>
                      <button
                        type="button"
                        className="msg-action-btn"
                        onClick={() => setSwitchMenuOpen((prev) => !prev)}
                        title="Retry with another model"
                      >
                        <span>Switch model</span>
                        <ChevronDown size={12} />
                      </button>

                      <AnimatePresence>
                        {switchMenuOpen && (
                          <motion.div
                            className="switch-model-popover"
                            initial={{ opacity: 0, y: 4, scale: 0.96 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: 4, scale: 0.96 }}
                            transition={{ duration: 0.14 }}
                          >
                            <div className="switch-model-header">Regenerate with model:</div>
                            <div className="switch-model-list">
                              {models.map((m) => (
                                <button
                                  key={m.id}
                                  type="button"
                                  className={`switch-model-item ${
                                    m.id === message.model ? 'current' : ''
                                  }`}
                                  onClick={() => {
                                    setSwitchMenuOpen(false);
                                    onRegenerate(message.id, m.id);
                                  }}
                                >
                                  <span>{m.id}</span>
                                  {m.id === message.model && <Check size={12} />}
                                </button>
                              ))}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}
                </>
              )}

              {!isStreaming && onDelete && (
                <button
                  type="button"
                  className="msg-action-btn danger"
                  onClick={() => onDelete(message.id)}
                  title="Delete message"
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>

            {!isUser && telemetryParts.length > 0 && (
              <div className="message-telemetry-text tabular-nums">
                {telemetryParts.join(' · ')}
              </div>
            )}
          </div>
        )}
      </div>
    </motion.div>
  );
});

export default MessageBubble;

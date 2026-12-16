import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUp,
  Eraser,
  FileCode2,
  Plus,
  SlidersHorizontal,
  Square,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { formatBytes } from '../lib/attachments';

export default function Composer({
  variant = 'docked',
  value,
  onChange,
  onSend,
  onStop,
  isGenerating,
  canSend,
  stream,
  onToggleStream,
  hasSystemPrompt,
  onOpenSettings,
  onClearChat,
  hasMessages,
  selectedModel,
  attachments = [],
  onAddFiles,
  onRemoveAttachment,
}) {
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const maxH = variant === 'hero' ? 220 : 200;
    el.style.height = `${Math.min(el.scrollHeight, maxH)}px`;
  }, [value, variant]);

  const hasContent = Boolean(value.trim()) || attachments.length > 0;

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isGenerating && canSend && hasContent) {
        onSend();
      }
    }
  };

  const handlePaste = (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const pastedImages = [];
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) pastedImages.push(file);
      }
    }
    if (pastedImages.length > 0 && onAddFiles) {
      e.preventDefault();
      onAddFiles(pastedImages);
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer?.files?.length && onAddFiles) {
      onAddFiles(e.dataTransfer.files);
    }
  };

  const approxTokens = value.length > 200 ? Math.ceil(value.length / 4) : 0;

  return (
    <div className={`composer-wrap ${variant}`}>
      <div
        className={`composer-box ${isGenerating ? 'generating' : ''} ${
          isDragging ? 'dragging' : ''
        }`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {isDragging && (
          <div className="composer-drop-overlay">
            <Upload size={18} />
            <span>Drop images or code files here</span>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          accept="image/*,text/*,.md,.json,.js,.jsx,.mjs,.ts,.tsx,.py,.go,.rs,.java,.kt,.sql,.html,.css,.scss,.yaml,.yml,.csv,.log,.sh,.ps1"
          onChange={(e) => {
            if (e.target.files?.length && onAddFiles) {
              onAddFiles(e.target.files);
            }
            e.target.value = '';
          }}
        />

        <AnimatePresence initial={false}>
          {attachments.length > 0 && (
            <motion.div
              className="composer-attachments"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.16 }}
            >
              {attachments.map((att) => (
                <div key={att.id} className={`att-chip ${att.type}`}>
                  {att.type === 'image' ? (
                    <img src={att.dataUrl} alt={att.name} className="att-thumb" />
                  ) : (
                    <span className="att-file-icon">
                      <FileCode2 size={14} />
                    </span>
                  )}
                  <div className="att-meta">
                    <span className="att-name">{att.name}</span>
                    <span className="att-size">{formatBytes(att.size)}</span>
                  </div>
                  <button
                    type="button"
                    className="att-remove"
                    onClick={() => onRemoveAttachment?.(att.id)}
                    title="Remove attachment"
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>

        <textarea
          ref={textareaRef}
          className="composer-input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          rows={variant === 'hero' ? 2 : 1}
          placeholder={
            selectedModel
              ? `Ask anything to ${selectedModel}...`
              : 'Select a model at the top left first...'
          }
        />

        <div className="composer-toolbar">
          <div className="composer-tools-left">
            <button
              type="button"
              className="attach-btn"
              onClick={() => fileInputRef.current?.click()}
              title="Attach images or text/code files (supports drag & drop or Ctrl+V)"
            >
              <Plus size={16} />
            </button>

            <button
              type="button"
              className={`tool-pill ${stream ? 'active' : ''}`}
              onClick={onToggleStream}
              title="Toggle SSE streaming"
            >
              <Zap size={12.5} />
              <span>Stream {stream ? 'ON' : 'OFF'}</span>
            </button>

            <button
              type="button"
              className={`tool-pill ${hasSystemPrompt ? 'active' : ''}`}
              onClick={onOpenSettings}
              title="Configure System Prompt & model parameters"
            >
              <SlidersHorizontal size={12.5} />
              <span>{hasSystemPrompt ? 'System Active' : 'System'}</span>
            </button>

            {hasMessages && !isGenerating && (
              <button
                type="button"
                className="tool-pill"
                onClick={onClearChat}
                title="Clear messages in this chat"
              >
                <Eraser size={12.5} />
                <span>Clear</span>
              </button>
            )}
          </div>

          <div className="composer-tools-right">
            {approxTokens > 0 && (
              <span className="composer-token-est tabular-nums">~{approxTokens} tok</span>
            )}

            <AnimatePresence mode="wait" initial={false}>
              {isGenerating ? (
                <motion.button
                  key="stop"
                  type="button"
                  className="send-btn stop"
                  onClick={onStop}
                  title="Stop generating response"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  whileTap={{ scale: 0.92 }}
                  transition={{ duration: 0.14 }}
                >
                  <Square size={12} fill="currentColor" />
                </motion.button>
              ) : (
                <motion.button
                  key="send"
                  type="button"
                  className="send-btn"
                  onClick={onSend}
                  disabled={!canSend || !hasContent}
                  title="Send message (Enter)"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  whileTap={{ scale: 0.92 }}
                  transition={{ duration: 0.14 }}
                >
                  <ArrowUp size={17} strokeWidth={2.25} />
                </motion.button>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
}

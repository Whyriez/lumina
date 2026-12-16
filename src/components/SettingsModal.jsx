import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Moon,
  PlugZap,
  Sun,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { fetchModels } from '../lib/api';

function buildPreviewUrl(rawUrl, suffix) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return suffix;
  try {
    const parsed = new URL(trimmed);
    const path = parsed.pathname.replace(/\/+$/, '');
    parsed.pathname = path === '' || path === '/' ? '/v1' : path;
    parsed.search = '';
    parsed.hash = '';
    return `${parsed.toString().replace(/\/+$/, '')}${suffix}`;
  } catch {
    return `${trimmed}${suffix}`;
  }
}

export default function SettingsModal({
  isOpen,
  onClose,
  settings,
  onUpdateSettings,
  onModelsLoaded,
  onExportChats,
  onClearAllChats,
  chatsCount,
}) {
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [showKey, setShowKey] = useState(false);
  const [systemPrompt, setSystemPrompt] = useState(settings.systemPrompt);
  const [temperature, setTemperature] = useState(settings.temperature);
  const [maxTokens, setMaxTokens] = useState(settings.maxTokens);
  const [stream, setStream] = useState(settings.stream);
  const [theme, setTheme] = useState(settings.theme);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setBaseUrl(settings.baseUrl);
      setApiKey(settings.apiKey);
      setSystemPrompt(settings.systemPrompt);
      setTemperature(settings.temperature);
      setMaxTokens(settings.maxTokens);
      setStream(settings.stream);
      setTheme(settings.theme);
      setTestResult(null);
      setConfirmClear(false);
    }
  }, [isOpen, settings]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const previewModelsUrl = useMemo(() => buildPreviewUrl(baseUrl, '/models'), [baseUrl]);
  const previewChatUrl = useMemo(
    () => buildPreviewUrl(baseUrl, '/chat/completions'),
    [baseUrl]
  );

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const data = await fetchModels({ baseUrl, apiKey });
      const count = Array.isArray(data.models) ? data.models.length : 0;
      setTestResult({
        ok: true,
        message: `Connected! Found ${count} ${count === 1 ? 'model' : 'models'} (${data.latencyMs ?? 0}ms).`,
      });
      onModelsLoaded(data.models || [], data.baseUrl || baseUrl);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err?.message || 'Failed to connect to API endpoint.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = (e) => {
    e.preventDefault();
    const cleanedBaseUrl = baseUrl.trim() || 'http://localhost:20128/v1';
    onUpdateSettings({
      ...settings,
      baseUrl: cleanedBaseUrl,
      apiKey,
      systemPrompt,
      temperature: Number(temperature),
      maxTokens: maxTokens === '' ? '' : String(maxTokens),
      stream,
      theme,
    });
    onClose();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className="modal-backdrop"
          onClick={onClose}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
        >
          <motion.div
            className="modal-panel"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-modal-title"
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="modal-header">
              <h2 id="settings-modal-title">Settings</h2>
              <button type="button" className="icon-btn ghost" onClick={onClose} title="Close">
                <X size={18} />
              </button>
            </div>

            <form className="modal-body" onSubmit={handleSave}>
              <section className="settings-section">
                <h3>API Connection</h3>

                <div className="form-group">
                  <label htmlFor="nr-base-url">Base URL</label>
                  <input
                    id="nr-base-url"
                    type="text"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="http://localhost:20128/v1"
                  />
                  <div className="url-preview">
                    <div>
                      <span>Models:</span> <code>{previewModelsUrl}</code>
                    </div>
                    <div>
                      <span>Chat:</span> <code>{previewChatUrl}</code>
                    </div>
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="nr-api-key">API Key (optional if not enforced by server)</label>
                  <div className="password-input-wrap">
                    <input
                      id="nr-api-key"
                      type={showKey ? 'text' : 'password'}
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder="9router"
                    />
                    <button
                      type="button"
                      className="icon-btn tiny"
                      onClick={() => setShowKey((prev) => !prev)}
                      title={showKey ? 'Hide API Key' : 'Show API Key'}
                    >
                      {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>

                <div className="connection-test-row">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={handleTestConnection}
                    disabled={testing}
                  >
                    {testing ? <Loader2 size={15} className="spin" /> : <PlugZap size={15} />}
                    <span>{testing ? 'Connecting...' : 'Test Connection & Load Models'}</span>
                  </button>

                  <AnimatePresence mode="wait">
                    {testResult && (
                      <motion.div
                        key={testResult.message}
                        className={`test-result ${testResult.ok ? 'ok' : 'err'}`}
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.15 }}
                      >
                        {testResult.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
                        <span>{testResult.message}</span>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </section>

              <section className="settings-section">
                <h3>Model Parameters</h3>

                <div className="form-group">
                  <label htmlFor="nr-system-prompt">System Prompt</label>
                  <textarea
                    id="nr-system-prompt"
                    rows={3}
                    value={systemPrompt}
                    onChange={(e) => setSystemPrompt(e.target.value)}
                    placeholder="Example: Answer concisely and clearly."
                  />
                </div>

                <div className="form-row-2">
                  <div className="form-group">
                    <label htmlFor="nr-temperature">
                      Temperature:{' '}
                      <strong className="tabular-nums">{Number(temperature).toFixed(1)}</strong>
                    </label>
                    <input
                      id="nr-temperature"
                      type="range"
                      min="0"
                      max="2"
                      step="0.1"
                      value={temperature}
                      onChange={(e) => setTemperature(parseFloat(e.target.value))}
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor="nr-max-tokens">Max Tokens (blank = model default)</label>
                    <input
                      id="nr-max-tokens"
                      type="number"
                      min="1"
                      step="1"
                      value={maxTokens}
                      onChange={(e) => setMaxTokens(e.target.value)}
                      placeholder="Default"
                    />
                  </div>
                </div>

                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={stream}
                    onChange={(e) => setStream(e.target.checked)}
                  />
                  <span>Enable response streaming (SSE) by default</span>
                </label>
              </section>

              <section className="settings-section">
                <h3>Appearance &amp; Data</h3>

                <div className="theme-toggle-row">
                  <span>App Theme</span>
                  <div className="segmented-control">
                    <button
                      type="button"
                      className={theme === 'dark' ? 'active' : ''}
                      onClick={() => setTheme('dark')}
                    >
                      {theme === 'dark' && (
                        <motion.span
                          layoutId="themeSegmentPill"
                          className="segment-pill-bg"
                          transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                        />
                      )}
                      <Moon size={14} />
                      <span>Dark</span>
                    </button>
                    <button
                      type="button"
                      className={theme === 'light' ? 'active' : ''}
                      onClick={() => setTheme('light')}
                    >
                      {theme === 'light' && (
                        <motion.span
                          layoutId="themeSegmentPill"
                          className="segment-pill-bg"
                          transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                        />
                      )}
                      <Sun size={14} />
                      <span>Light</span>
                    </button>
                  </div>
                </div>

                <div className="data-actions-row">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={onExportChats}
                    disabled={chatsCount === 0}
                  >
                    <Download size={15} />
                    <span>Export All Chats ({chatsCount})</span>
                  </button>

                  {!confirmClear ? (
                    <button
                      type="button"
                      className="btn-danger-outline"
                      onClick={() => setConfirmClear(true)}
                      disabled={chatsCount === 0}
                    >
                      <Trash2 size={15} />
                      <span>Delete All Chats</span>
                    </button>
                  ) : (
                    <div className="confirm-clear-group">
                      <button
                        type="button"
                        className="btn-danger"
                        onClick={() => {
                          onClearAllChats();
                          setConfirmClear(false);
                        }}
                      >
                        Yes, Delete All
                      </button>
                      <button
                        type="button"
                        className="btn-secondary small"
                        onClick={() => setConfirmClear(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </section>

              <div className="modal-footer">
                <button type="button" className="btn-secondary" onClick={onClose}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary">
                  Save Settings
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

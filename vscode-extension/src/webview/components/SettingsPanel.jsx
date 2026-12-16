import React, { useEffect, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Loader2, PlugZap, X, XCircle } from 'lucide-react';
import {
  APPROVAL_CATEGORIES,
  PRESET_PERMISSIONS,
  inferApprovalPolicy,
  resolveApprovalSettings,
} from '../../shared/approvalPolicy';

export default function SettingsPanel({
  settings,
  onSave,
  onClose,
  onTestConnection,
  testResult,
  isTesting,
}) {
  const initialApproval = resolveApprovalSettings({
    rawPolicy: settings.approvalPolicy,
    hasExplicitPolicy: Boolean(settings.approvalPolicy),
    rawAutoApprove: settings.autoApprove,
    rawAutoApproveReads: settings.autoApproveReads,
  });

  const [baseUrl, setBaseUrl] = useState(settings.baseUrl || 'http://localhost:20128/v1');
  const [apiKey, setApiKey] = useState(settings.apiKey ?? '9router');
  const [showKey, setShowKey] = useState(false);
  const [mode, setMode] = useState(settings.mode || 'agent');
  const [approvalPolicy, setApprovalPolicy] = useState(initialApproval.approvalPolicy);
  const [autoApprove, setAutoApprove] = useState(initialApproval.autoApprove);
  const [maxAgentSteps, setMaxAgentSteps] = useState(settings.maxAgentSteps || 25);
  const [temperature, setTemperature] = useState(
    typeof settings.temperature === 'number' ? settings.temperature : 0.4
  );
  const [systemPrompt, setSystemPrompt] = useState(settings.systemPrompt || '');

  useEffect(() => {
    const resolved = resolveApprovalSettings({
      rawPolicy: settings.approvalPolicy,
      hasExplicitPolicy: Boolean(settings.approvalPolicy),
      rawAutoApprove: settings.autoApprove,
      rawAutoApproveReads: settings.autoApproveReads,
    });
    setBaseUrl(settings.baseUrl || 'http://localhost:20128/v1');
    setApiKey(settings.apiKey ?? '9router');
    setMode(settings.mode || 'agent');
    setApprovalPolicy(resolved.approvalPolicy);
    setAutoApprove(resolved.autoApprove);
    setMaxAgentSteps(settings.maxAgentSteps || 25);
    setTemperature(typeof settings.temperature === 'number' ? settings.temperature : 0.4);
    setSystemPrompt(settings.systemPrompt || '');
  }, [settings]);

  const handlePolicySelect = (nextPolicy) => {
    setApprovalPolicy(nextPolicy);
    if (PRESET_PERMISSIONS[nextPolicy]) {
      setAutoApprove({ ...PRESET_PERMISSIONS[nextPolicy] });
    }
  };

  const handlePermissionToggle = (key) => {
    const nextPerms = {
      ...autoApprove,
      [key]: !autoApprove[key],
    };
    setAutoApprove(nextPerms);
    setApprovalPolicy(inferApprovalPolicy(nextPerms));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    onSave({
      ...settings,
      baseUrl: baseUrl.trim() || 'http://localhost:20128/v1',
      apiKey,
      mode,
      approvalPolicy,
      autoApprove,
      autoApproveReads: Boolean(autoApprove.reads),
      maxAgentSteps: Math.min(50, Math.max(1, Number(maxAgentSteps) || 25)),
      temperature: Number(temperature),
      systemPrompt,
    });
    onClose();
  };

  return (
    <div className="settings-panel">
      <div className="settings-header">
        <h2>Settings</h2>
        <button type="button" className="icon-btn" onClick={onClose} title="Back to chat">
          <X size={15} />
        </button>
      </div>

      <form className="settings-form" onSubmit={handleSubmit}>
        <section className="settings-section">
          <h3>API Connection</h3>

          <div className="form-group">
            <label htmlFor="lumina-url">Base URL</label>
            <input
              id="lumina-url"
              type="text"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="http://localhost:20128/v1"
            />
          </div>

          <div className="form-group">
            <label htmlFor="lumina-key">API Key (optional)</label>
            <div className="password-wrap">
              <input
                id="lumina-key"
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="9router"
              />
              <button
                type="button"
                className="icon-btn tiny"
                onClick={() => setShowKey((prev) => !prev)}
                title={showKey ? 'Hide key' : 'Show key'}
              >
                {showKey ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
            </div>
          </div>

          <div className="test-row">
            <button
              type="button"
              className="btn-secondary small"
              onClick={() => onTestConnection(baseUrl, apiKey)}
              disabled={isTesting}
            >
              {isTesting ? <Loader2 size={13} className="spin" /> : <PlugZap size={13} />}
              <span>{isTesting ? 'Connecting...' : 'Test Connection & Load Models'}</span>
            </button>

            {testResult && (
              <div className={`test-feedback ${testResult.ok ? 'ok' : 'err'}`}>
                {testResult.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                <span>{testResult.message}</span>
              </div>
            )}
          </div>
        </section>

        <section className="settings-section">
          <h3>Agent &amp; Model Behavior</h3>

          <div className="form-row-2">
            <div className="form-group">
              <label htmlFor="lumina-mode">Default Mode</label>
              <select
                id="lumina-mode"
                value={mode}
                onChange={(e) => setMode(e.target.value)}
              >
                <option value="agent">Agent (workspace + MCP tools)</option>
                <option value="plan">Plan (read-only architect)</option>
                <option value="chat">Chat (conversation only)</option>
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="lumina-steps">Max Agent Steps</label>
              <input
                id="lumina-steps"
                type="number"
                min="1"
                max="50"
                value={maxAgentSteps}
                onChange={(e) => setMaxAgentSteps(e.target.value)}
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="lumina-temp">
              Temperature: <strong>{Number(temperature).toFixed(1)}</strong>
            </label>
            <input
              id="lumina-temp"
              type="range"
              min="0"
              max="2"
              step="0.1"
              value={temperature}
              onChange={(e) => setTemperature(parseFloat(e.target.value))}
            />
          </div>

          <div className="form-group">
            <label htmlFor="lumina-approval-policy">Tool Approval &amp; Auto-Approve</label>
            <select
              id="lumina-approval-policy"
              value={approvalPolicy}
              onChange={(e) => handlePolicySelect(e.target.value)}
            >
              <option value="strict">Strict (Ask every tool)</option>
              <option value="ask">Ask (Auto reads, ask edits &amp; terminal)</option>
              <option value="auto-edits">Auto Edits (Auto reads &amp; file edits)</option>
              <option value="full-auto">Full Auto (Auto-approve all tools &amp; MCP)</option>
              <option value="custom">Custom</option>
            </select>
          </div>

          <div className="settings-permissions-box">
            {APPROVAL_CATEGORIES.map((cat) => (
              <label key={cat.key} className="checkbox-row" title={cat.description}>
                <input
                  type="checkbox"
                  checked={Boolean(autoApprove[cat.key])}
                  onChange={() => handlePermissionToggle(cat.key)}
                />
                <span>
                  {cat.label} <small className="perm-hint">({cat.description})</small>
                </span>
              </label>
            ))}
          </div>

          <div className="form-group">
            <label htmlFor="lumina-sys">Custom System Prompt</label>
            <textarea
              id="lumina-sys"
              rows={3}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder="Optional instructions for Lumina..."
            />
          </div>
        </section>

        <div className="settings-footer">
          <button type="button" className="btn-secondary small" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary small">
            Save Settings
          </button>
        </div>
      </form>
    </div>
  );
}

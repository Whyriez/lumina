import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileJson,
  Plug,
  Plus,
  Power,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';

export default function McpPanel({
  servers = [],
  onAddServer,
  onToggleServer,
  onRemoveServer,
  onReconnectServer,
  onOpenConfigFile,
  onClose,
}) {
  const [name, setName] = useState('');
  const [transport, setTransport] = useState('stdio');
  const [commandLine, setCommandLine] = useState('');
  const [url, setUrl] = useState('');
  const [expandedName, setExpandedName] = useState(null);

  const handleAdd = (e) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) return;
    if (transport === 'http' && !url.trim()) return;
    if (transport === 'stdio' && !commandLine.trim()) return;

    onAddServer({
      name: cleanName,
      transport,
      commandLine: commandLine.trim(),
      url: url.trim(),
    });
    setName('');
    setCommandLine('');
    setUrl('');
  };

  return (
    <div className="mcp-panel">
      <div className="settings-header">
        <div className="mcp-title-row">
          <Plug size={14} />
          <h2>MCP Servers</h2>
        </div>
        <div className="mcp-header-actions">
          <button
            type="button"
            className="btn-secondary small"
            onClick={onOpenConfigFile}
            title="Edit .lumina/mcp.json in editor"
          >
            <FileJson size={12} />
            <span>Edit mcp.json</span>
          </button>
          <button type="button" className="icon-btn" onClick={onClose} title="Back to chat">
            <X size={15} />
          </button>
        </div>
      </div>

      <p className="mcp-desc">
        Connect external Model Context Protocol (MCP) tools via <code>stdio</code> or Streamable{' '}
        <code>HTTP</code>. Workspace configs in <code>.lumina/mcp.json</code> or{' '}
        <code>.vscode/mcp.json</code> load automatically.
      </p>

      <div className="mcp-servers-list">
        {servers.length === 0 ? (
          <div className="mcp-empty">No MCP servers configured yet. Add one below.</div>
        ) : (
          servers.map((srv) => {
            const isExpanded = expandedName === srv.name;
            return (
              <div key={srv.name} className="mcp-server-card">
                <div
                  className="mcp-server-head"
                  onClick={() => setExpandedName(isExpanded ? null : srv.name)}
                >
                  <div className="mcp-server-left">
                    <span className={`mcp-dot ${srv.status}`} />
                    <div className="mcp-server-meta">
                      <div className="mcp-server-name-row">
                        <span className="mcp-server-name">{srv.name}</span>
                        <span className="mcp-transport-badge">{srv.transport}</span>
                        {srv.status === 'connected' && (
                          <span className="mcp-tools-count">
                            {srv.tools.length} {srv.tools.length === 1 ? 'tool' : 'tools'}
                          </span>
                        )}
                      </div>
                      <div className="mcp-server-target" title={srv.target}>
                        {srv.target}
                      </div>
                    </div>
                  </div>

                  <div className="mcp-server-actions" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="icon-btn tiny"
                      onClick={() => onReconnectServer(srv.name)}
                      title="Reconnect"
                    >
                      <RefreshCw size={12} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn tiny"
                      onClick={() => onToggleServer(srv.name)}
                      title={srv.disabled ? 'Enable server' : 'Disable server'}
                    >
                      <Power size={12} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn tiny danger"
                      onClick={() => onRemoveServer(srv.name)}
                      title="Remove server"
                    >
                      <Trash2 size={12} />
                    </button>
                    <span className="mcp-chevron">
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </span>
                  </div>
                </div>

                {isExpanded && (
                  <div className="mcp-server-body">
                    {srv.error && <div className="mcp-error-box">{srv.error}</div>}
                    {srv.tools.length > 0 && (
                      <div className="mcp-tool-pills">
                        {srv.tools.map((t) => (
                          <span
                            key={t.name}
                            className="mcp-tool-pill"
                            title={t.description || t.name}
                          >
                            {t.name}
                          </span>
                        ))}
                      </div>
                    )}
                    {srv.stderr && srv.stderr.length > 0 && (
                      <pre className="mcp-stderr">{srv.stderr.join('\n')}</pre>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <form className="mcp-add-form" onSubmit={handleAdd}>
        <h3>Add MCP Server</h3>
        <div className="form-row-2">
          <div className="form-group">
            <label htmlFor="mcp-name">Server Name</label>
            <input
              id="mcp-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. memory or context7"
            />
          </div>
          <div className="form-group">
            <label htmlFor="mcp-transport">Transport</label>
            <select
              id="mcp-transport"
              value={transport}
              onChange={(e) => setTransport(e.target.value)}
            >
              <option value="stdio">stdio (local process)</option>
              <option value="http">http (Streamable HTTP)</option>
            </select>
          </div>
        </div>

        {transport === 'stdio' ? (
          <div className="form-group">
            <label htmlFor="mcp-cmd">Command &amp; Arguments</label>
            <input
              id="mcp-cmd"
              type="text"
              value={commandLine}
              onChange={(e) => setCommandLine(e.target.value)}
              placeholder="npx -y @modelcontextprotocol/server-memory"
            />
          </div>
        ) : (
          <div className="form-group">
            <label htmlFor="mcp-url">Server URL</label>
            <input
              id="mcp-url"
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="http://localhost:8080/mcp"
            />
          </div>
        )}

        <button
          type="submit"
          className="btn-primary small"
          disabled={
            !name.trim() || (transport === 'stdio' ? !commandLine.trim() : !url.trim())
          }
        >
          <Plus size={12} />
          <span>Add &amp; Connect</span>
        </button>
      </form>
    </div>
  );
}

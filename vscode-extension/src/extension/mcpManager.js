import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

const PROTOCOL_VERSION = '2024-11-05';
const CLIENT_INFO = { name: 'lumina-agent', version: '0.2.0' };
const DEFAULT_CALL_TIMEOUT_MS = 30000;

function quoteWinArg(arg) {
  const s = String(arg ?? '');
  if (!s) return '""';
  if (!/[\s"&|<>^()]/.test(s)) return s;
  return `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

function killChildTree(child) {
  if (!child || child.killed || !child.pid) return;
  try {
    child.stdin?.end?.();
  } catch {
    // ignore
  }
  try {
    if (process.platform === 'win32') {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('error', () => {});
    } else {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

function sanitizeToolIdPart(str) {
  return String(str || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

function buildQualifiedToolName(serverName, toolName, usedNames) {
  const srv = sanitizeToolIdPart(serverName).slice(0, 18) || 'mcp';
  const tl = sanitizeToolIdPart(toolName).slice(0, 38) || 'tool';
  let candidate = `mcp__${srv}__${tl}`.slice(0, 64);
  let suffix = 2;
  while (usedNames.has(candidate)) {
    const tag = `_${suffix++}`;
    candidate = `mcp__${srv}__${tl}`.slice(0, 64 - tag.length) + tag;
  }
  usedNames.add(candidate);
  return candidate;
}

function formatMcpToolResult(result) {
  if (!result) return '(empty MCP tool result)';
  const parts = [];
  if (Array.isArray(result.content)) {
    for (const item of result.content) {
      if (!item) continue;
      if (item.type === 'text' && typeof item.text === 'string') {
        parts.push(item.text);
      } else if (item.type === 'resource' && item.resource) {
        parts.push(item.resource.text || JSON.stringify(item.resource));
      } else if (item.type === 'image') {
        parts.push(`[Image: ${item.mimeType || 'image/*'}]`);
      } else {
        parts.push(JSON.stringify(item));
      }
    }
  } else if (typeof result === 'string') {
    parts.push(result);
  } else {
    parts.push(JSON.stringify(result, null, 2));
  }

  let text = parts.join('\n').trim() || JSON.stringify(result);
  if (result.isError) {
    text = `MCP Tool Error:\n${text}`;
  }
  if (text.length > 32 * 1024) {
    text = `${text.slice(0, 32 * 1024)}\n... (truncated at 32 KB)`;
  }
  return text;
}

class StdioMcpClient {
  constructor(name, config, { workspaceRoot, onToolsChanged, onStatusChange }) {
    this.name = name;
    this.config = config;
    this.workspaceRoot = workspaceRoot;
    this.onToolsChanged = onToolsChanged;
    this.onStatusChange = onStatusChange;

    this.child = null;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.stderrLines = [];
    this.tools = [];
    this.status = 'disconnected';
    this.error = '';
    this.closed = false;
  }

  _pushStderr(text) {
    const lines = String(text || '')
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter(Boolean);
    if (lines.length === 0) return;
    this.stderrLines.push(...lines);
    if (this.stderrLines.length > 30) {
      this.stderrLines = this.stderrLines.slice(-30);
    }
  }

  async connect() {
    this.closed = false;
    this.status = 'connecting';
    this.error = '';
    this.stderrLines = [];
    this.onStatusChange?.();

    const rawCmd = String(this.config.command || '').trim();
    if (!rawCmd) {
      this.status = 'error';
      this.error = 'Missing stdio command.';
      this.onStatusChange?.();
      throw new Error(this.error);
    }

    const args = Array.isArray(this.config.args) ? this.config.args.map(String) : [];
    const cwd = this.config.cwd || this.workspaceRoot || process.cwd();
    const env = { ...process.env, ...(this.config.env || {}) };

    const isWin = process.platform === 'win32';
    const cmdLower = rawCmd.toLowerCase();
    const needsWinShell =
      isWin &&
      (cmdLower.endsWith('.cmd') ||
        cmdLower.endsWith('.bat') ||
        ['npx', 'npm', 'pnpm', 'yarn', 'bunx', 'uvx'].includes(cmdLower));

    if (needsWinShell) {
      const fullCmdLine = [quoteWinArg(rawCmd), ...args.map(quoteWinArg)].join(' ');
      this.child = spawn(fullCmdLine, {
        cwd,
        env,
        shell: true,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } else {
      this.child = spawn(rawCmd, args, {
        cwd,
        env,
        shell: false,
        detached: !isWin,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    }

    this.child.stdout?.on('data', (chunk) => {
      this.buffer += chunk.toString('utf8');
      let nl = this.buffer.indexOf('\n');
      while (nl !== -1) {
        const line = this.buffer.slice(0, nl).replace(/\r$/, '').trim();
        this.buffer = this.buffer.slice(nl + 1);
        if (line) this._handleLine(line);
        nl = this.buffer.indexOf('\n');
      }
    });

    this.child.stderr?.on('data', (chunk) => {
      this._pushStderr(chunk.toString('utf8'));
    });

    this.child.on('error', (err) => {
      const msg = err?.message || 'Failed to spawn MCP server process.';
      this.status = 'error';
      this.error = msg;
      this._rejectAllPending(new Error(msg));
      this.onStatusChange?.();
    });

    this.child.on('close', (code) => {
      if (!this.closed && this.status !== 'error') {
        this.status = 'error';
        this.error = `Process exited (code ${code ?? 'null'}).`;
      }
      this._rejectAllPending(new Error(this.error || 'MCP stdio process closed.'));
      this.child = null;
      this.onStatusChange?.();
    });

    try {
      await this._request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: CLIENT_INFO,
      });
      this._notify('notifications/initialized', {});
      await this.refreshTools();
      this.status = 'connected';
      this.error = '';
      this.onStatusChange?.();
    } catch (err) {
      this.status = 'error';
      this.error = err?.message || 'MCP handshake failed.';
      this.close();
      this.onStatusChange?.();
      throw err;
    }
  }

  _rejectAllPending(err) {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }

  _handleLine(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      this._pushStderr(`[non-json stdout] ${line.slice(0, 200)}`);
      return;
    }

    // Handle server-initiated requests (e.g., ping)
    if (msg.id !== undefined && msg.method) {
      if (msg.method === 'ping') {
        this._writeJson({ jsonrpc: '2.0', id: msg.id, result: {} });
      } else {
        this._writeJson({
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32601, message: `Method not implemented: ${msg.method}` },
        });
      }
      return;
    }

    // Handle notifications
    if (msg.method && msg.id === undefined) {
      if (msg.method === 'notifications/tools/list_changed') {
        this.refreshTools().catch(() => {});
      }
      return;
    }

    // Handle JSON-RPC response
    if (msg.id !== undefined && this.pending.has(msg.id)) {
      const entry = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        entry.reject(new Error(msg.error.message || `MCP error ${msg.error.code || ''}`));
      } else {
        entry.resolve(msg.result);
      }
    }
  }

  _writeJson(obj) {
    if (!this.child?.stdin?.writable) {
      throw new Error(`MCP server "${this.name}" stdin is not writable.`);
    }
    this.child.stdin.write(`${JSON.stringify(obj)}\n`, 'utf8');
  }

  _notify(method, params) {
    this._writeJson({ jsonrpc: '2.0', method, params });
  }

  _request(method, params, { timeoutMs = DEFAULT_CALL_TIMEOUT_MS, signal } = {}) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        reject(abortErr);
        return;
      }

      const id = this.nextId++;
      const cleanupAbort = () => {
        if (signal && onAbort) {
          signal.removeEventListener('abort', onAbort);
        }
      };

      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          cleanupAbort();
          reject(new Error(`MCP "${this.name}" request "${method}" timed out after ${timeoutMs}ms.`));
        }
      }, timeoutMs);

      const onAbort = () => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          clearTimeout(timer);
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        }
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      this.pending.set(id, {
        timer,
        resolve: (val) => {
          cleanupAbort();
          resolve(val);
        },
        reject: (err) => {
          cleanupAbort();
          reject(err);
        },
      });

      try {
        this._writeJson({ jsonrpc: '2.0', id, method, params });
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        cleanupAbort();
        reject(err);
      }
    });
  }

  async refreshTools() {
    const collected = [];
    let cursor = undefined;
    for (let page = 0; page < 10; page++) {
      const res = await this._request('tools/list', cursor ? { cursor } : {});
      if (Array.isArray(res?.tools)) {
        collected.push(...res.tools);
      }
      if (!res?.nextCursor) break;
      cursor = res.nextCursor;
    }
    this.tools = collected;
    this.onToolsChanged?.();
    return collected;
  }

  async callTool(toolName, args, signal) {
    const res = await this._request(
      'tools/call',
      { name: toolName, arguments: args || {} },
      { timeoutMs: Number(this.config.timeoutMs) || DEFAULT_CALL_TIMEOUT_MS, signal }
    );
    return formatMcpToolResult(res);
  }

  close() {
    this.closed = true;
    this._rejectAllPending(new Error('MCP client closed.'));
    if (this.child) {
      killChildTree(this.child);
      this.child = null;
    }
  }
}

class HttpMcpClient {
  constructor(name, config, { onToolsChanged, onStatusChange }) {
    this.name = name;
    this.config = config;
    this.onToolsChanged = onToolsChanged;
    this.onStatusChange = onStatusChange;

    this.nextId = 1;
    this.sessionId = null;
    this.tools = [];
    this.stderrLines = [];
    this.status = 'disconnected';
    this.error = '';
  }

  async connect() {
    this.status = 'connecting';
    this.error = '';
    this.sessionId = null;
    this.onStatusChange?.();

    const url = String(this.config.url || '').trim();
    if (!url) {
      this.status = 'error';
      this.error = 'Missing HTTP MCP url.';
      this.onStatusChange?.();
      throw new Error(this.error);
    }

    try {
      await this._request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: CLIENT_INFO,
      });
      await this._notify('notifications/initialized', {});
      await this.refreshTools();
      this.status = 'connected';
      this.error = '';
      this.onStatusChange?.();
    } catch (err) {
      this.status = 'error';
      this.error = err?.message || 'HTTP MCP handshake failed.';
      this.onStatusChange?.();
      throw err;
    }
  }

  _headers() {
    const h = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(this.config.headers || {}),
    };
    if (this.sessionId) {
      h['Mcp-Session-Id'] = this.sessionId;
    }
    return h;
  }

  async _notify(method, params) {
    try {
      await fetch(this.config.url, {
        method: 'POST',
        headers: this._headers(),
        body: JSON.stringify({ jsonrpc: '2.0', method, params }),
      });
    } catch {
      // Notifications are best-effort
    }
  }

  async _request(method, params, { timeoutMs = DEFAULT_CALL_TIMEOUT_MS, signal } = {}) {
    const id = this.nextId++;
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), timeoutMs);

    const onParentAbort = () => timeoutController.abort();
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      signal.addEventListener('abort', onParentAbort, { once: true });
    }

    try {
      const res = await fetch(this.config.url, {
        method: 'POST',
        headers: this._headers(),
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal: timeoutController.signal,
      });

      const returnedSession = res.headers.get('mcp-session-id');
      if (returnedSession) this.sessionId = returnedSession;

      const text = await res.text();
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/event-stream')) {
        const lines = text.split(/\r?\n/);
        let matched = null;
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const dataStr = line.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') continue;
          try {
            const parsed = JSON.parse(dataStr);
            if (parsed.id === id || parsed.result !== undefined || parsed.error !== undefined) {
              matched = parsed;
            }
          } catch {
            // ignore non-json SSE data
          }
        }
        if (!matched) {
          throw new Error('No JSON-RPC payload received in SSE response.');
        }
        if (matched.error) {
          throw new Error(matched.error.message || 'MCP error');
        }
        return matched.result;
      }

      const parsed = text ? JSON.parse(text) : {};
      if (parsed.error) {
        throw new Error(parsed.error.message || 'MCP error');
      }
      return parsed.result;
    } catch (err) {
      if (signal?.aborted) {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      throw err;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
    }
  }

  async refreshTools() {
    const collected = [];
    let cursor = undefined;
    for (let page = 0; page < 10; page++) {
      const res = await this._request('tools/list', cursor ? { cursor } : {});
      if (Array.isArray(res?.tools)) {
        collected.push(...res.tools);
      }
      if (!res?.nextCursor) break;
      cursor = res.nextCursor;
    }
    this.tools = collected;
    this.onToolsChanged?.();
    return collected;
  }

  async callTool(toolName, args, signal) {
    const res = await this._request(
      'tools/call',
      { name: toolName, arguments: args || {} },
      { timeoutMs: Number(this.config.timeoutMs) || DEFAULT_CALL_TIMEOUT_MS, signal }
    );
    return formatMcpToolResult(res);
  }

  close() {
    this.sessionId = null;
  }
}

function extractServersMap(rawJson) {
  if (!rawJson || typeof rawJson !== 'object') return {};
  if (rawJson.mcpServers && typeof rawJson.mcpServers === 'object') return rawJson.mcpServers;
  if (rawJson.servers && typeof rawJson.servers === 'object') return rawJson.servers;
  return rawJson;
}

export class McpManager {
  constructor({ onStatusChange } = {}) {
    this.onStatusChange = onStatusChange;
    this.clients = new Map();
    this.configs = new Map();
    this.toolRegistry = new Map();
    this.workspaceRoot = '';
  }

  async syncConfigs(workspaceRoot, settingsServers = {}) {
    this.workspaceRoot = workspaceRoot || '';
    const merged = new Map();

    // 1. Settings servers
    if (settingsServers && typeof settingsServers === 'object') {
      for (const [name, cfg] of Object.entries(settingsServers)) {
        if (cfg && typeof cfg === 'object') {
          merged.set(name, { ...cfg, source: 'settings' });
        }
      }
    }

    // 2. Workspace .vscode/mcp.json & .lumina/mcp.json (override settings on conflict)
    if (this.workspaceRoot) {
      for (const rel of ['.vscode/mcp.json', '.lumina/mcp.json']) {
        try {
          const raw = await fs.readFile(path.join(this.workspaceRoot, rel), 'utf8');
          const parsed = JSON.parse(raw);
          const map = extractServersMap(parsed);
          for (const [name, cfg] of Object.entries(map)) {
            if (cfg && typeof cfg === 'object') {
              merged.set(name, { ...cfg, source: rel });
            }
          }
        } catch {
          // File missing or invalid JSON
        }
      }
    }

    // Close removed or disabled or changed clients
    for (const [name, client] of this.clients.entries()) {
      const nextCfg = merged.get(name);
      const prevCfg = this.configs.get(name);
      if (!nextCfg || nextCfg.disabled || JSON.stringify(nextCfg) !== JSON.stringify(prevCfg)) {
        client.close();
        this.clients.delete(name);
      }
    }

    this.configs = merged;

    const connectPromises = [];
    for (const [name, cfg] of merged.entries()) {
      if (cfg.disabled) continue;
      if (this.clients.has(name)) continue;

      const isHttp = Boolean(cfg.url) && !cfg.command;
      const client = isHttp
        ? new HttpMcpClient(name, cfg, {
            onToolsChanged: () => this._rebuildToolRegistry(),
            onStatusChange: () => this._emitStatus(),
          })
        : new StdioMcpClient(name, cfg, {
            workspaceRoot: this.workspaceRoot,
            onToolsChanged: () => this._rebuildToolRegistry(),
            onStatusChange: () => this._emitStatus(),
          });

      this.clients.set(name, client);
      connectPromises.push(client.connect().catch(() => {}));
    }

    await Promise.allSettled(connectPromises);
    this._rebuildToolRegistry();
    this._emitStatus();
  }

  async reconnectServer(name) {
    const cfg = this.configs.get(name);
    if (!cfg || cfg.disabled) return;
    const prev = this.clients.get(name);
    if (prev) {
      prev.close();
      this.clients.delete(name);
    }

    const isHttp = Boolean(cfg.url) && !cfg.command;
    const client = isHttp
      ? new HttpMcpClient(name, cfg, {
          onToolsChanged: () => this._rebuildToolRegistry(),
          onStatusChange: () => this._emitStatus(),
        })
      : new StdioMcpClient(name, cfg, {
          workspaceRoot: this.workspaceRoot,
          onToolsChanged: () => this._rebuildToolRegistry(),
          onStatusChange: () => this._emitStatus(),
        });
    this.clients.set(name, client);
    try {
      await client.connect();
    } catch {
      // Status already set to 'error' on client
    }
    this._rebuildToolRegistry();
    this._emitStatus();
  }

  _rebuildToolRegistry() {
    this.toolRegistry.clear();
    const usedNames = new Set();

    for (const [serverName, client] of this.clients.entries()) {
      if (client.status !== 'connected') continue;
      const cfg = this.configs.get(serverName) || {};
      const autoApproveList = Array.isArray(cfg.autoApprove) ? new Set(cfg.autoApprove) : null;

      for (const tool of client.tools || []) {
        if (!tool?.name) continue;
        const qualified = buildQualifiedToolName(serverName, tool.name, usedNames);
        const readOnlyHint = Boolean(tool.annotations?.readOnlyHint);
        const autoApprove =
          cfg.autoApprove === true ||
          (autoApproveList && autoApproveList.has(tool.name)) ||
          readOnlyHint;

        this.toolRegistry.set(qualified, {
          qualifiedName: qualified,
          serverName,
          originalToolName: tool.name,
          description: tool.description || `MCP tool ${tool.name} from ${serverName}`,
          parameters:
            tool.inputSchema && typeof tool.inputSchema === 'object'
              ? tool.inputSchema
              : { type: 'object', properties: {} },
          readOnlyHint,
          autoApprove,
        });
      }
    }
  }

  _emitStatus() {
    this.onStatusChange?.(this.getServerStatuses());
  }

  getServerStatuses() {
    const out = [];
    for (const [name, cfg] of this.configs.entries()) {
      const client = this.clients.get(name);
      out.push({
        name,
        transport: cfg.url && !cfg.command ? 'http' : 'stdio',
        target: cfg.url || [cfg.command, ...(cfg.args || [])].join(' '),
        source: cfg.source || 'settings',
        disabled: Boolean(cfg.disabled),
        status: cfg.disabled ? 'disabled' : client?.status || 'disconnected',
        error: client?.error || '',
        stderr: client?.stderrLines || [],
        tools: (client?.tools || []).map((t) => ({
          name: t.name,
          description: t.description || '',
          readOnlyHint: Boolean(t.annotations?.readOnlyHint),
        })),
      });
    }
    return out;
  }

  getOpenAiToolDefinitions({ readOnlyOnly = false } = {}) {
    const defs = [];
    for (const entry of this.toolRegistry.values()) {
      if (readOnlyOnly && !entry.readOnlyHint) continue;
      defs.push({
        type: 'function',
        function: {
          name: entry.qualifiedName,
          description: `[MCP:${entry.serverName}] ${entry.description}`,
          parameters: entry.parameters,
        },
      });
    }
    return defs;
  }

  isMcpTool(qualifiedName) {
    return this.toolRegistry.has(qualifiedName);
  }

  getToolInfo(qualifiedName) {
    return this.toolRegistry.get(qualifiedName) || null;
  }

  isAutoApproved(qualifiedName) {
    return Boolean(this.toolRegistry.get(qualifiedName)?.autoApprove);
  }

  async callTool(qualifiedName, args, signal) {
    const entry = this.toolRegistry.get(qualifiedName);
    if (!entry) {
      throw new Error(`Unknown or disconnected MCP tool: ${qualifiedName}`);
    }
    const client = this.clients.get(entry.serverName);
    if (!client || client.status !== 'connected') {
      throw new Error(`MCP server "${entry.serverName}" is not connected.`);
    }
    return client.callTool(entry.originalToolName, args, signal);
  }

  dispose() {
    for (const client of this.clients.values()) {
      client.close();
    }
    this.clients.clear();
    this.toolRegistry.clear();
  }
}

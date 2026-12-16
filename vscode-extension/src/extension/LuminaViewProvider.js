import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as vscode from 'vscode';
import { fetchModels } from './apiClient.js';
import { runAgentTurn } from './agentRunner.js';
import { CheckpointManager } from './checkpointManager.js';
import { McpManager } from './mcpManager.js';
import { listWorkspaceFilesQuick, loadProjectContext } from './projectContext.js';
import { resolveWorkspacePath } from './tools.js';
import {
  inferApprovalPolicy,
  normalizeAutoApprove,
  resolveApprovalSettings,
  shouldAutoApproveTool,
} from '../shared/approvalPolicy.js';

const CHATS_STATE_KEY = 'lumina.chats.v1';
const FAVORITES_STATE_KEY = 'lumina.favoriteModels.v1';
const STREAM_STATE_KEY = 'lumina.stream.v1';

function createNonce() {
  return crypto.randomBytes(16).toString('hex');
}

function parseCommandLineInput(raw) {
  const parts = [];
  const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = regex.exec(String(raw || '').trim())) !== null) {
    parts.push(m[1] ?? m[2] ?? m[3]);
  }
  return {
    command: parts[0] || '',
    args: parts.slice(1),
  };
}

export class LuminaViewProvider {
  constructor(context) {
    this._context = context;
    this._view = null;
    this._abortController = null;
    this._pendingApprovals = new Map();
    this._sessionAllowedTools = new Set();
    this._diffDocs = new Map();
    this._diffChangedEmitter = new vscode.EventEmitter();
    this.onDidChange = this._diffChangedEmitter.event;
    this._pendingAction = null;

    this._checkpointManager = new CheckpointManager();
    this._mcpManager = new McpManager({
      onStatusChange: (servers) => {
        this._post({ type: 'mcpStatus', servers });
      },
    });

    const mcpWatcher = vscode.workspace.createFileSystemWatcher('**/{.vscode,.lumina}/mcp.json');
    const resyncMcp = () => this._syncMcp();
    mcpWatcher.onDidChange(resyncMcp);
    mcpWatcher.onDidCreate(resyncMcp);
    mcpWatcher.onDidDelete(resyncMcp);

    this._disposables = [
      this._diffChangedEmitter,
      mcpWatcher,
      vscode.window.onDidChangeActiveTextEditor(() => this._sendEditorContext()),
      vscode.window.onDidChangeTextEditorSelection(() => this._sendEditorContext()),
      vscode.languages.onDidChangeDiagnostics(() => this._sendEditorContext()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('lumina.mcpServers')) {
          this._syncMcp();
        }
        if (e.affectsConfiguration('lumina')) {
          this._post({ type: 'settingsUpdated', settings: this.getSettings() });
          this._autoResolvePendingApprovals();
        }
      }),
    ];
  }

  dispose() {
    this._abortActiveRun();
    this._mcpManager.dispose();
    for (const d of this._disposables) {
      d.dispose();
    }
  }

  provideTextDocumentContent(uri) {
    return this._diffDocs.get(uri.toString()) ?? '';
  }

  getWorkspaceRoot() {
    const folders = vscode.workspace.workspaceFolders;
    return folders && folders.length > 0 ? folders[0].uri.fsPath : '';
  }

  getSettings() {
    const cfg = vscode.workspace.getConfiguration('lumina');
    const rawMode = cfg.get('mode');
    const mode = rawMode === 'chat' || rawMode === 'plan' ? rawMode : 'agent';
    const inspectedPolicy = cfg.inspect('approvalPolicy');
    const hasExplicitPolicy =
      inspectedPolicy?.globalValue !== undefined ||
      inspectedPolicy?.workspaceValue !== undefined ||
      inspectedPolicy?.workspaceFolderValue !== undefined;
    const approval = resolveApprovalSettings({
      rawPolicy: cfg.get('approvalPolicy'),
      hasExplicitPolicy,
      rawAutoApprove: cfg.get('autoApprove'),
      rawAutoApproveReads: cfg.get('autoApproveReads'),
    });

    return {
      baseUrl: cfg.get('baseUrl') || 'http://localhost:20128/v1',
      apiKey: cfg.get('apiKey') ?? '9router',
      defaultModel: cfg.get('defaultModel') || '',
      mode,
      approvalPolicy: approval.approvalPolicy,
      autoApprove: approval.autoApprove,
      autoApproveReads: approval.autoApproveReads,
      maxAgentSteps: Number(cfg.get('maxAgentSteps')) || 25,
      temperature: typeof cfg.get('temperature') === 'number' ? cfg.get('temperature') : 0.4,
      systemPrompt: cfg.get('systemPrompt') || '',
      mcpServers: cfg.get('mcpServers') || {},
      stream: this._context.globalState.get(STREAM_STATE_KEY, true),
      favoriteModels: this._context.globalState.get(FAVORITES_STATE_KEY, []),
    };
  }

  async updateSettings(next) {
    const cfg = vscode.workspace.getConfiguration('lumina');
    const target = vscode.ConfigurationTarget.Global;
    const patch = { ...(next || {}) };

    if (
      patch.autoApprove !== undefined ||
      patch.approvalPolicy !== undefined ||
      patch.autoApproveReads !== undefined
    ) {
      const current = this.getSettings();
      let resolved;
      if (patch.autoApprove && typeof patch.autoApprove === 'object') {
        const normalized = normalizeAutoApprove(
          patch.autoApprove,
          typeof patch.autoApproveReads === 'boolean'
            ? patch.autoApproveReads
            : current.autoApproveReads
        );
        resolved = {
          approvalPolicy: inferApprovalPolicy(normalized),
          autoApprove: normalized,
          autoApproveReads: normalized.reads,
        };
      } else if (patch.approvalPolicy !== undefined) {
        resolved = resolveApprovalSettings({
          rawPolicy: patch.approvalPolicy,
          hasExplicitPolicy: true,
          rawAutoApprove: current.autoApprove,
          rawAutoApproveReads: patch.autoApproveReads ?? current.autoApproveReads,
        });
      } else {
        const updatedPerms = {
          ...current.autoApprove,
          reads: Boolean(patch.autoApproveReads),
        };
        resolved = {
          approvalPolicy: inferApprovalPolicy(updatedPerms),
          autoApprove: updatedPerms,
          autoApproveReads: updatedPerms.reads,
        };
      }
      patch.approvalPolicy = resolved.approvalPolicy;
      patch.autoApprove = resolved.autoApprove;
      patch.autoApproveReads = resolved.autoApproveReads;
    }

    const keys = [
      'baseUrl',
      'apiKey',
      'defaultModel',
      'mode',
      'approvalPolicy',
      'autoApprove',
      'autoApproveReads',
      'maxAgentSteps',
      'temperature',
      'systemPrompt',
      'mcpServers',
    ];

    for (const key of keys) {
      if (patch[key] !== undefined) {
        await cfg.update(key, patch[key], target);
      }
    }
    if (typeof patch.stream === 'boolean') {
      await this._context.globalState.update(STREAM_STATE_KEY, patch.stream);
    }
    if (Array.isArray(patch.favoriteModels)) {
      await this._context.globalState.update(FAVORITES_STATE_KEY, patch.favoriteModels);
    }

    this._autoResolvePendingApprovals();
  }

  _autoResolvePendingApprovals() {
    if (this._pendingApprovals.size === 0) return;
    const settings = this.getSettings();
    for (const [toolCallId, entry] of this._pendingApprovals.entries()) {
      const isMcp = Boolean(entry.meta?.isMcp ?? entry.toolCall?.isMcp);
      const isReadOnly = Boolean(entry.meta?.isReadOnly);
      const mcpAutoApproved = Boolean(
        entry.meta?.mcpAutoApproved ??
          (isMcp && entry.toolCall?.name
            ? this._mcpManager.isAutoApproved(entry.toolCall.name)
            : false)
      );
      const allowed = shouldAutoApproveTool({
        toolName: entry.toolCall?.name || '',
        isMcp,
        isReadOnly,
        mcpAutoApproved,
        settings,
        sessionAllowedTools: this._sessionAllowedTools,
      });
      if (allowed) {
        this._pendingApprovals.delete(toolCallId);
        entry.resolve({ approved: true, allowForSession: false });
      }
    }
  }

  async _syncMcp() {
    const settings = this.getSettings();
    await this._mcpManager.syncConfigs(this.getWorkspaceRoot(), settings.mcpServers);
    this._post({ type: 'mcpStatus', servers: this._mcpManager.getServerStatuses() });
  }

  collectEditorContext() {
    const workspaceRoot = this.getWorkspaceRoot();
    const editor = vscode.window.activeTextEditor;

    let activeFile = null;
    let selection = null;

    if (editor && editor.document && editor.document.uri.scheme === 'file') {
      const doc = editor.document;
      const relPath = workspaceRoot
        ? path.relative(workspaceRoot, doc.uri.fsPath).replace(/\\/g, '/')
        : path.basename(doc.uri.fsPath);
      const rawText = doc.getText();
      const maxSnippet = 12000;
      activeFile = {
        path: relPath,
        languageId: doc.languageId,
        lineCount: doc.lineCount,
        content:
          rawText.length > maxSnippet
            ? `${rawText.slice(0, maxSnippet)}\n... (truncated)`
            : rawText,
      };

      if (!editor.selection.isEmpty) {
        const selText = doc.getText(editor.selection);
        if (selText.trim()) {
          selection = {
            path: relPath,
            languageId: doc.languageId,
            startLine: editor.selection.start.line + 1,
            endLine: editor.selection.end.line + 1,
            text: selText.slice(0, 8000),
          };
        }
      }
    }

    const diagnostics = [];
    const allDiags = vscode.languages.getDiagnostics();
    for (const [uri, list] of allDiags) {
      if (!list || list.length === 0 || uri.scheme !== 'file') continue;
      const rel = workspaceRoot
        ? path.relative(workspaceRoot, uri.fsPath).replace(/\\/g, '/')
        : path.basename(uri.fsPath);
      for (const d of list) {
        if (d.severity > 1) continue;
        const sev = d.severity === 0 ? 'Error' : 'Warning';
        const lineNo = (d.range?.start?.line ?? 0) + 1;
        diagnostics.push(`${rel}:${lineNo} [${sev}] ${d.message}`);
        if (diagnostics.length >= 25) break;
      }
      if (diagnostics.length >= 25) break;
    }

    return { activeFile, selection, diagnostics };
  }

  _post(message) {
    this._view?.webview.postMessage(message);
  }

  _sendEditorContext() {
    if (!this._view) return;
    this._post({
      type: 'editorContext',
      editorContext: this.collectEditorContext(),
    });
  }

  async openView() {
    await vscode.commands.executeCommand('lumina.chatView.focus');
  }

  async openPanel(panel) {
    await this.openView();
    const payload = { type: 'openPanel', panel };
    if (this._view) {
      this._post(payload);
    } else {
      this._pendingAction = payload;
    }
  }

  async triggerNewChat() {
    await this.openView();
    if (this._view) {
      this._post({ type: 'commandNewChat' });
    } else {
      this._pendingAction = { type: 'commandNewChat' };
    }
  }

  async addSelectionToChat(autoPrompt = '') {
    const ctx = this.collectEditorContext();
    await this.openView();

    const payload = {
      type: 'injectSelection',
      selection: ctx.selection || ctx.activeFile,
      autoPrompt,
    };
    if (this._view) {
      this._post(payload);
    } else {
      this._pendingAction = payload;
    }
  }

  resolveWebviewView(webviewView) {
    this._view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this._context.extensionUri, 'dist'),
        vscode.Uri.joinPath(this._context.extensionUri, 'media'),
      ],
    };

    webviewView.webview.html = this._getHtmlForWebview(webviewView.webview);

    webviewView.onDidDispose(() => {
      this._view = null;
      this._abortActiveRun();
    });

    webviewView.webview.onDidReceiveMessage((msg) => {
      this._handleMessage(msg).catch((err) => {
        this._post({
          type: 'toast',
          variant: 'error',
          message: err?.message || 'Unexpected extension error.',
        });
      });
    });
  }

  _abortActiveRun() {
    if (this._abortController) {
      this._abortController.abort();
      this._abortController = null;
    }
    for (const [, entry] of this._pendingApprovals) {
      entry.resolve({ approved: false });
    }
    this._pendingApprovals.clear();
  }

  async _mutateMcpConfig(name, mutator) {
    const statuses = this._mcpManager.getServerStatuses();
    const existing = statuses.find((s) => s.name === name);
    const workspaceRoot = this.getWorkspaceRoot();

    if (
      existing &&
      (existing.source === '.lumina/mcp.json' || existing.source === '.vscode/mcp.json') &&
      workspaceRoot
    ) {
      const filePath = path.join(workspaceRoot, existing.source);
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      const key = parsed.mcpServers ? 'mcpServers' : parsed.servers ? 'servers' : null;
      const targetObj = key ? parsed[key] : parsed;
      mutator(targetObj);
      await fs.writeFile(filePath, JSON.stringify(parsed, null, 2), 'utf8');
      await this._syncMcp();
      return;
    }

    const cfg = vscode.workspace.getConfiguration('lumina');
    const servers = { ...(cfg.get('mcpServers') || {}) };
    mutator(servers);
    await cfg.update('mcpServers', servers, vscode.ConfigurationTarget.Global);
    await this._syncMcp();
  }

  async _handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return;

    switch (msg.type) {
      case 'ready': {
        const chats = this._context.workspaceState.get(CHATS_STATE_KEY, []);
        const workspaceRoot = this.getWorkspaceRoot();
        const projectCtx = await loadProjectContext(workspaceRoot);
        this._post({
          type: 'init',
          settings: this.getSettings(),
          chats: Array.isArray(chats) ? chats : [],
          editorContext: this.collectEditorContext(),
          workspaceName: workspaceRoot ? path.basename(workspaceRoot) : '',
          projectInfo: {
            ruleFiles: projectCtx.ruleFiles,
            skillsCount: projectCtx.skills.length,
          },
          mcpServers: this._mcpManager.getServerStatuses(),
        });
        this._syncMcp();
        if (this._pendingAction) {
          this._post(this._pendingAction);
          this._pendingAction = null;
        }
        break;
      }

      case 'fetchModels': {
        const settings = this.getSettings();
        const baseUrl = msg.baseUrl ?? settings.baseUrl;
        const apiKey = msg.apiKey ?? settings.apiKey;
        try {
          const result = await fetchModels({ baseUrl, apiKey });
          this._post({
            type: 'modelsResult',
            ok: true,
            requestId: msg.requestId,
            ...result,
          });
        } catch (err) {
          this._post({
            type: 'modelsResult',
            ok: false,
            requestId: msg.requestId,
            error: err?.message || 'Failed to load models.',
          });
        }
        break;
      }

      case 'updateSettings': {
        await this.updateSettings(msg.settings || {});
        this._post({
          type: 'settingsUpdated',
          settings: this.getSettings(),
        });
        break;
      }

      case 'saveChats': {
        const chats = Array.isArray(msg.chats) ? msg.chats : [];
        await this._context.workspaceState.update(CHATS_STATE_KEY, chats);
        break;
      }

      case 'stopGeneration': {
        this._abortActiveRun();
        break;
      }

      case 'approvalDecision': {
        const entry = this._pendingApprovals.get(msg.toolCallId);
        if (entry) {
          this._pendingApprovals.delete(msg.toolCallId);
          if (msg.allowForSession && msg.toolName) {
            this._sessionAllowedTools.add(msg.toolName);
          }
          entry.resolve({
            approved: Boolean(msg.approved),
            allowForSession: Boolean(msg.allowForSession),
          });
        }
        break;
      }

      case 'getMcpStatus': {
        this._post({ type: 'mcpStatus', servers: this._mcpManager.getServerStatuses() });
        break;
      }

      case 'saveMcpServer': {
        const name = String(msg.name || '').trim();
        if (!name) return;
        let serverCfg;
        if (msg.transport === 'http') {
          serverCfg = {
            url: String(msg.url || '').trim(),
            disabled: false,
          };
        } else {
          const parsedCmd = parseCommandLineInput(msg.commandLine);
          serverCfg = {
            command: parsedCmd.command,
            args: parsedCmd.args,
            disabled: false,
          };
        }
        await this._mutateMcpConfig(name, (obj) => {
          obj[name] = serverCfg;
        });
        this._post({ type: 'toast', message: `MCP server "${name}" saved` });
        break;
      }

      case 'toggleMcpServer': {
        const name = String(msg.name || '').trim();
        if (!name) return;
        await this._mutateMcpConfig(name, (obj) => {
          if (obj[name]) {
            obj[name] = { ...obj[name], disabled: !obj[name].disabled };
          }
        });
        break;
      }

      case 'removeMcpServer': {
        const name = String(msg.name || '').trim();
        if (!name) return;
        await this._mutateMcpConfig(name, (obj) => {
          delete obj[name];
        });
        this._post({ type: 'toast', message: `MCP server "${name}" removed` });
        break;
      }

      case 'reconnectMcpServer': {
        if (msg.name) {
          await this._mcpManager.reconnectServer(msg.name);
        } else {
          await this._syncMcp();
        }
        break;
      }

      case 'openMcpConfigFile': {
        const root = this.getWorkspaceRoot();
        if (!root) {
          await vscode.commands.executeCommand('workbench.action.openSettings', 'lumina.mcpServers');
          return;
        }
        const cfgPath = path.join(root, '.lumina', 'mcp.json');
        await fs.mkdir(path.dirname(cfgPath), { recursive: true });
        try {
          await fs.access(cfgPath);
        } catch {
          await fs.writeFile(
            cfgPath,
            JSON.stringify({ mcpServers: {} }, null, 2) + '\n',
            'utf8'
          );
        }
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(cfgPath));
        await vscode.window.showTextDocument(doc);
        break;
      }

      case 'listWorkspaceFiles': {
        const files = await listWorkspaceFilesQuick(this.getWorkspaceRoot(), 400);
        this._post({ type: 'workspaceFiles', files });
        break;
      }

      case 'revertCheckpoint': {
        if (!msg.checkpointId) return;
        const { revertedFiles } = await this._checkpointManager.revertTurn(
          msg.checkpointId,
          vscode
        );
        this._post({
          type: 'checkpointReverted',
          checkpointId: msg.checkpointId,
          revertedFiles,
        });
        this._post({
          type: 'toast',
          message: `Reverted ${revertedFiles.length} ${
            revertedFiles.length === 1 ? 'file' : 'files'
          }`,
        });
        break;
      }

      case 'openDiff': {
        await this._openDiffEditor(
          msg.title,
          msg.originalContent || '',
          msg.proposedContent || '',
          msg.targetPath
        );
        break;
      }

      case 'openFile': {
        const root = this.getWorkspaceRoot();
        if (!root || !msg.path) return;
        const { absPath } = resolveWorkspacePath(root, msg.path);
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(absPath));
        await vscode.window.showTextDocument(doc, { preview: true });
        break;
      }

      case 'insertCode': {
        const code = String(msg.code || '');
        const editor = vscode.window.activeTextEditor;
        if (editor) {
          await editor.edit((eb) => {
            eb.replace(editor.selection, code);
          });
          this._post({ type: 'toast', message: 'Inserted into editor' });
        } else {
          await vscode.env.clipboard.writeText(code);
          this._post({ type: 'toast', message: 'No active editor — copied to clipboard' });
        }
        break;
      }

      case 'sendMessage': {
        await this._runTurn(msg);
        break;
      }

      default:
        break;
    }
  }

  async _openDiffEditor(title, originalContent, proposedContent, targetPath = 'file') {
    const id = crypto.randomBytes(6).toString('hex');
    const safeName = path.basename(targetPath || 'file');
    const leftUri = vscode.Uri.parse(`lumina-diff://before/${id}/${safeName}`);
    const rightUri = vscode.Uri.parse(`lumina-diff://after/${id}/${safeName}`);

    this._diffDocs.set(leftUri.toString(), originalContent);
    this._diffDocs.set(rightUri.toString(), proposedContent);

    await vscode.commands.executeCommand(
      'vscode.diff',
      leftUri,
      rightUri,
      title || `Lumina Diff: ${targetPath}`
    );
  }

  async _runTurn({ chatId, assistantMessageId, model, mode, history, contextFlags }) {
    this._abortActiveRun();
    const controller = new AbortController();
    this._abortController = controller;

    const settings = this.getSettings();
    const workspaceRoot = this.getWorkspaceRoot();
    const rawCtx = this.collectEditorContext();
    const flags = contextFlags || {};

    const editorContext = {
      activeFile: flags.includeActiveFile ? rawCtx.activeFile : null,
      selection: flags.includeSelection ? rawCtx.selection : null,
      diagnostics: flags.includeDiagnostics ? rawCtx.diagnostics : [],
    };

    try {
      const finalState = await runAgentTurn({
        turnId: assistantMessageId,
        settings,
        getSettings: () => this.getSettings(),
        model,
        mode: mode || settings.mode,
        history: Array.isArray(history) ? history : [],
        editorContext,
        workspaceRoot,
        vscodeApi: vscode,
        mcpManager: this._mcpManager,
        checkpointManager: this._checkpointManager,
        sessionAllowedTools: this._sessionAllowedTools,
        signal: controller.signal,
        callbacks: {
          onAssistantUpdate: (patch) => {
            this._post({
              type: 'turnUpdate',
              chatId,
              assistantMessageId,
              patch,
            });
          },
          requestApproval: (toolCall, _preview, meta) =>
            new Promise((resolve) => {
              this._pendingApprovals.set(toolCall.id, {
                resolve,
                toolCall,
                meta: meta || {},
              });
            }),
        },
      });

      this._post({
        type: 'turnComplete',
        chatId,
        assistantMessageId,
        result: finalState,
      });
    } catch (err) {
      if (err?.name === 'AbortError') {
        this._post({
          type: 'turnAborted',
          chatId,
          assistantMessageId,
        });
      } else {
        this._post({
          type: 'turnError',
          chatId,
          assistantMessageId,
          error: err?.message || 'Agent execution failed.',
        });
      }
    } finally {
      if (this._abortController === controller) {
        this._abortController = null;
      }
      this._pendingApprovals.clear();
    }
  }

  _getHtmlForWebview(webview) {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this._context.extensionUri, 'dist', 'webview.js')
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this._context.extensionUri, 'dist', 'webview.css')
    );
    const nonce = createNonce();

    return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';"
    />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Lumina</title>
    <link rel="stylesheet" href="${styleUri}" />
  </head>
  <body>
    <div id="root"></div>
    <script nonce="${nonce}" src="${scriptUri}"></script>
  </body>
</html>`;
  }
}

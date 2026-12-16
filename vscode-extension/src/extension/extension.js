import * as vscode from 'vscode';
import { LuminaViewProvider } from './LuminaViewProvider.js';

let activeProvider = null;

export function activate(context) {
  const provider = new LuminaViewProvider(context);
  activeProvider = provider;

  context.subscriptions.push(
    provider,
    vscode.workspace.registerTextDocumentContentProvider('lumina-diff', provider),
    vscode.window.registerWebviewViewProvider('lumina.chatView', provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand('lumina.openChat', () => provider.openView()),
    vscode.commands.registerCommand('lumina.newChat', () => provider.triggerNewChat()),
    vscode.commands.registerCommand('lumina.manageMcp', () => provider.openPanel('mcp')),
    vscode.commands.registerCommand('lumina.addSelectionToChat', () =>
      provider.addSelectionToChat('')
    ),
    vscode.commands.registerCommand('lumina.explainSelection', () =>
      provider.addSelectionToChat('Explain the selected code clearly.')
    ),
    vscode.commands.registerCommand('lumina.fixSelection', () =>
      provider.addSelectionToChat('Find any issues and improve or fix the selected code.')
    )
  );
}

export function deactivate() {
  if (activeProvider) {
    activeProvider.dispose();
    activeProvider = null;
  }
}

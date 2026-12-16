import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_CHECKPOINTS = 20;

export class CheckpointManager {
  constructor() {
    this.checkpoints = new Map();
    this.order = [];
  }

  startTurn(turnId, workspaceRoot) {
    if (!turnId) return;
    if (!this.checkpoints.has(turnId)) {
      this.checkpoints.set(turnId, {
        checkpointId: turnId,
        workspaceRoot,
        reverted: false,
        snapshots: new Map(), // absPath -> { absPath, relPath, existed, originalContent, action }
      });
      this.order.push(turnId);
      while (this.order.length > MAX_CHECKPOINTS) {
        const oldest = this.order.shift();
        if (oldest) this.checkpoints.delete(oldest);
      }
    }
  }

  async recordBeforeWrite(turnId, absPath, relPath) {
    const cp = this.checkpoints.get(turnId);
    if (!cp || cp.snapshots.has(absPath)) return;

    let existed = true;
    let originalContent = '';
    try {
      originalContent = await fs.readFile(absPath, 'utf8');
    } catch {
      existed = false;
    }

    cp.snapshots.set(absPath, {
      absPath,
      relPath,
      existed,
      originalContent,
      action: existed ? 'modified' : 'created',
    });
  }

  recordAction(turnId, absPath, action) {
    const cp = this.checkpoints.get(turnId);
    if (!cp) return;
    const snap = cp.snapshots.get(absPath);
    if (!snap) return;
    if (!snap.existed && action === 'deleted') {
      // Created and deleted in same turn — no net effect
      cp.snapshots.delete(absPath);
      return;
    }
    snap.action = snap.existed ? action : 'created';
  }

  getTurnSummary(turnId) {
    const cp = this.checkpoints.get(turnId);
    if (!cp || cp.snapshots.size === 0) return null;
    return {
      checkpointId: cp.checkpointId,
      reverted: cp.reverted,
      files: [...cp.snapshots.values()].map((s) => ({
        relPath: s.relPath,
        action: s.action,
      })),
    };
  }

  async revertTurn(turnId, vscodeApi) {
    const cp = this.checkpoints.get(turnId);
    if (!cp) {
      throw new Error('Checkpoint not found or expired.');
    }
    if (cp.reverted) {
      return { revertedFiles: [] };
    }

    const revertedFiles = [];
    for (const snap of cp.snapshots.values()) {
      if (snap.existed) {
        await fs.mkdir(path.dirname(snap.absPath), { recursive: true });
        if (vscodeApi?.WorkspaceEdit && vscodeApi?.Uri && vscodeApi?.workspace) {
          const uri = vscodeApi.Uri.file(snap.absPath);
          const edit = new vscodeApi.WorkspaceEdit();
          let fileExists = true;
          try {
            await fs.access(snap.absPath);
          } catch {
            fileExists = false;
          }
          if (!fileExists) {
            edit.createFile(uri, { ignoreIfExists: true });
            edit.insert(uri, new vscodeApi.Position(0, 0), snap.originalContent);
            await vscodeApi.workspace.applyEdit(edit);
          } else {
            const doc = await vscodeApi.workspace.openTextDocument(uri);
            const lastLine = Math.max(0, doc.lineCount - 1);
            const endPos = doc.lineAt(lastLine).range.end;
            edit.replace(uri, new vscodeApi.Range(new vscodeApi.Position(0, 0), endPos), snap.originalContent);
            await vscodeApi.workspace.applyEdit(edit);
          }
          const doc = await vscodeApi.workspace.openTextDocument(uri);
          await doc.save();
        } else {
          await fs.writeFile(snap.absPath, snap.originalContent, 'utf8');
        }
      } else {
        // File was newly created during this turn -> delete it
        if (vscodeApi?.workspace?.fs && vscodeApi?.Uri) {
          try {
            await vscodeApi.workspace.fs.delete(vscodeApi.Uri.file(snap.absPath), {
              useTrash: false,
            });
          } catch {
            await fs.rm(snap.absPath, { force: true });
          }
        } else {
          await fs.rm(snap.absPath, { force: true });
        }
      }
      revertedFiles.push(snap.relPath);
    }

    cp.reverted = true;
    return { revertedFiles };
  }
}

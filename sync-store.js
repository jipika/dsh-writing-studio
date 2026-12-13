/**
 * Bidirectional sync state store for dsh-writing-studio.
 *
 * Responsibilities:
 *  1. Track per-session pending user manual edits (relative to the baseline
 *     the AI last saw) so multiple sequential saves merge cleanly into one
 *     net unified diff per file.
 *  2. Format a concise `<system-reminder>` runtime-context block for
 *     `ctx.systemPrompt.context(...)` without triggering any automatic reply
 *     or visible user message.
 *  3. Track delivery via `runtime-context` session events and clear delivered
 *     entries cleanly on `turn/end` (while preserving any newer edits saved
 *     mid-turn).
 *  4. Track workspace revision counters, self-write echo suppression, and
 *     recent AI/external file changes so the UI updates smoothly.
 */

import { computeDiff } from "./diff.js";
import { countWritingStats, hashText, normalizeRelPath } from "./workspace.js";

const SELF_WRITE_TTL_MS = 3000;
const MAX_PROMPT_TOTAL_CHARS = 7500;
const MAX_EXTERNAL_EVENTS = 24;

function formatClock(ts) {
  try {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const ss = String(d.getSeconds()).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
  } catch {
    return "";
  }
}

export class WritingSyncStore {
  constructor() {
    /** @type {Map<string, object>} keyed by sessionId */
    this.sessions = new Map();
    /** @type {Map<string, object>} keyed by normalized workspace root path */
    this.workspaces = new Map();
  }

  getSession(sessionId) {
    let entry = this.sessions.get(sessionId);
    if (!entry) {
      entry = {
        sessionId,
        cwd: null,
        batchCounter: 0,
        deliveredBatchId: 0,
        lastSyncedAt: null,
        lastSyncedFiles: [],
        /** @type {Map<string, { relPath: string, baseContent: string, baseHash: string, currentContent: string, currentHash: string, updatedAt: number, editCount: number, batchId: number, diff: object, stats: object }>} */
        pendingEdits: new Map(),
      };
      this.sessions.set(sessionId, entry);
    }
    return entry;
  }

  getWorkspace(cwd) {
    let ws = this.workspaces.get(cwd);
    if (!ws) {
      ws = {
        cwd,
        revision: 1,
        /** @type {Map<string, { hash: string, expiresAt: number }>} keyed by relPath */
        selfWrites: new Map(),
        /** @type {Map<string, { content: string, hash: string, mtimeMs: number }>} keyed by relPath */
        lastKnown: new Map(),
        /** @type {Map<string, { relPath: string, source: string, at: number, hash: string, revision: number, diff: object | null }>} */
        externalChanges: new Map(),
      };
      this.workspaces.set(cwd, ws);
    }
    return ws;
  }

  bindSessionCwd(sessionId, cwd) {
    const session = this.getSession(sessionId);
    if (session.cwd && cwd && session.cwd !== cwd) {
      session.pendingEdits.clear();
      session.deliveredBatchId = session.batchCounter;
    }
    if (cwd) session.cwd = cwd;
    return session;
  }

  /**
   * Cache a read snapshot so future external changes can show a meaningful diff.
   */
  observeRead(cwd, fileSnapshot) {
    if (!cwd || !fileSnapshot?.relPath) return;
    const ws = this.getWorkspace(cwd);
    const relPath = normalizeRelPath(fileSnapshot.relPath);
    ws.lastKnown.set(relPath, {
      content: fileSnapshot.content,
      hash: fileSnapshot.hash,
      mtimeMs: fileSnapshot.mtimeMs,
    });
  }

  /**
   * Record a user save from the Writing Studio panel.
   * Multiple saves of the same file before AI sees them collapse into one net diff.
   */
  recordUserSave({ sessionId, cwd, relPath, beforeContent, afterContent, afterHash, afterMtimeMs, now = Date.now() }) {
    const cleanRel = normalizeRelPath(relPath);
    const session = this.bindSessionCwd(sessionId, cwd);
    const ws = this.getWorkspace(cwd);

    ws.selfWrites.set(cleanRel, { hash: afterHash, expiresAt: now + SELF_WRITE_TTL_MS });
    ws.lastKnown.set(cleanRel, { content: afterContent, hash: afterHash, mtimeMs: afterMtimeMs });
    ws.externalChanges.delete(cleanRel);
    ws.revision += 1;

    const existing = session.pendingEdits.get(cleanRel);
    const baseContent = existing ? existing.baseContent : beforeContent;
    const baseHash = existing ? existing.baseHash : hashText(beforeContent);

    const netDiff = computeDiff(baseContent, afterContent);
    if (!netDiff.changed) {
      // User reverted back to the exact version AI already knows.
      session.pendingEdits.delete(cleanRel);
      return {
        revision: ws.revision,
        diff: netDiff,
        pendingSync: this.getPendingSummary(sessionId),
      };
    }

    session.batchCounter += 1;
    const batchId = session.batchCounter;
    session.pendingEdits.set(cleanRel, {
      relPath: cleanRel,
      baseContent,
      baseHash,
      currentContent: afterContent,
      currentHash: afterHash,
      updatedAt: now,
      editCount: (existing?.editCount ?? 0) + 1,
      batchId,
      diff: netDiff,
      stats: countWritingStats(afterContent),
    });

    return {
      revision: ws.revision,
      diff: netDiff,
      pendingSync: this.getPendingSummary(sessionId),
    };
  }

  /**
   * Record a newly created chapter from the panel so AI knows about it too.
   */
  recordUserCreate({ sessionId, cwd, relPath, content, hash, mtimeMs, now = Date.now() }) {
    return this.recordUserSave({
      sessionId,
      cwd,
      relPath,
      beforeContent: "",
      afterContent: content,
      afterHash: hash,
      afterMtimeMs: mtimeMs,
      now,
    });
  }

  /**
   * Check whether a filesystem event matches our own recent save (echo suppression).
   */
  isSelfWriteEcho(cwd, relPath, currentHash, now = Date.now()) {
    const ws = this.workspaces.get(cwd);
    if (!ws) return false;
    const cleanRel = normalizeRelPath(relPath);
    const rec = ws.selfWrites.get(cleanRel);
    if (!rec) return false;
    if (now > rec.expiresAt) {
      ws.selfWrites.delete(cleanRel);
      return false;
    }
    return rec.hash === currentHash;
  }

  /**
   * Record an AI or external file change on disk.
   */
  recordExternalChange({ cwd, relPath, content, hash, mtimeMs, source = "ai", now = Date.now() }) {
    if (!cwd) return null;
    const ws = this.getWorkspace(cwd);
    const cleanRel = relPath ? normalizeRelPath(relPath) : null;

    if (!cleanRel) {
      ws.revision += 1;
      return { revision: ws.revision, changed: true };
    }

    if (hash && this.isSelfWriteEcho(cwd, cleanRel, hash, now)) {
      return { revision: ws.revision, changed: false, echo: true };
    }

    const prev = ws.lastKnown.get(cleanRel);
    if (prev && hash && prev.hash === hash) {
      return { revision: ws.revision, changed: false };
    }

    const diff = prev && typeof content === "string"
      ? computeDiff(prev.content, content, { maxChars: 2400 })
      : null;

    if (typeof content === "string" && hash) {
      ws.lastKnown.set(cleanRel, { content, hash, mtimeMs: mtimeMs ?? now });
    }

    ws.revision += 1;
    const record = {
      relPath: cleanRel,
      source,
      at: now,
      hash: hash ?? null,
      revision: ws.revision,
      diff,
    };
    ws.externalChanges.set(cleanRel, record);

    // Keep map bounded
    if (ws.externalChanges.size > MAX_EXTERNAL_EVENTS) {
      const oldestKey = ws.externalChanges.keys().next().value;
      ws.externalChanges.delete(oldestKey);
    }

    // If AI itself just rewrote this file, any older pending user edit on this exact
    // file is now superseded by AI's write.
    if (source === "ai") {
      for (const session of this.sessions.values()) {
        if (session.cwd === cwd && session.pendingEdits.has(cleanRel)) {
          session.pendingEdits.delete(cleanRel);
        }
      }
    }

    return { revision: ws.revision, changed: true, record };
  }

  bumpWorkspaceRevision(cwd) {
    if (!cwd) return 1;
    const ws = this.getWorkspace(cwd);
    ws.revision += 1;
    return ws.revision;
  }

  ackExternalChange(cwd, relPath) {
    const ws = this.workspaces.get(cwd);
    if (!ws) return;
    if (relPath) {
      ws.externalChanges.delete(normalizeRelPath(relPath));
    } else {
      ws.externalChanges.clear();
    }
    ws.revision += 1;
  }

  getExternalChanges(cwd) {
    const ws = this.workspaces.get(cwd);
    if (!ws) return [];
    return [...ws.externalChanges.values()].sort((a, b) => b.at - a.at);
  }

  getExternalChangeFor(cwd, relPath) {
    const ws = this.workspaces.get(cwd);
    if (!ws || !relPath) return null;
    return ws.externalChanges.get(normalizeRelPath(relPath)) ?? null;
  }

  getWorkspaceRevision(cwd) {
    return this.workspaces.get(cwd)?.revision ?? 1;
  }

  getPendingSummary(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return {
        count: 0,
        batchId: 0,
        deliveredBatchId: 0,
        lastSyncedAt: null,
        files: [],
      };
    }
    const files = [...session.pendingEdits.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((item) => ({
        relPath: item.relPath,
        updatedAt: item.updatedAt,
        editCount: item.editCount,
        batchId: item.batchId,
        delivered: item.batchId <= session.deliveredBatchId,
        addedLines: item.diff.addedLines,
        removedLines: item.diff.removedLines,
        patch: item.diff.patch,
        truncated: item.diff.truncated,
        words: item.stats.words,
      }));
    return {
      count: files.length,
      batchId: session.batchCounter,
      deliveredBatchId: session.deliveredBatchId,
      lastSyncedAt: session.lastSyncedAt,
      files,
    };
  }

  /**
   * Build the silent `systemPrompt.context` reminder text for a session.
   * Returns empty string when there are no pending user edits.
   */
  buildPromptContext(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session || session.pendingEdits.size === 0) return "";

    const entries = [...session.pendingEdits.values()].sort((a, b) => a.updatedAt - b.updatedAt);
    const maxBatchId = entries.reduce((m, e) => (e.batchId > m ? e.batchId : m), 0);

    const header = [
      `写作工作台同步记录（用户手动编辑批次 #${maxBatchId}）：`,
      "用户在右侧写作工作台手动修改并保存了以下文件（磁盘已是最新内容）。后续续写、改稿或分析请直接以最新内容为准，不要拿旧记忆覆写用户改动，也无需针对本同步提示单独寒暄或回复：",
    ].join("\n");

    const blocks = [];
    let usedChars = header.length;

    for (const item of entries) {
      const clock = formatClock(item.updatedAt);
      const meta = `- ${item.relPath}（保存于 ${clock}，+${item.diff.addedLines}/-${item.diff.removedLines} 行，当前约 ${item.stats.words} 字）`;
      const remaining = MAX_PROMPT_TOTAL_CHARS - usedChars - meta.length - 24;
      let block;
      if (remaining > 220 && item.diff.patch) {
        const snippet = item.diff.patch.length > remaining
          ? `${item.diff.patch.slice(0, remaining).trimEnd()}\n... (diff 已截断，完整内容请直接读取该文件)`
          : item.diff.patch;
        block = `${meta}\n\`\`\`diff\n${snippet}\n\`\`\``;
      } else {
        block = `${meta}\n  （改动较多，如需细节请直接读取磁盘最新文件）`;
      }
      blocks.push(block);
      usedChars += block.length + 2;
    }

    return `${header}\n\n${blocks.join("\n\n")}`;
  }

  /**
   * Observe a committed `runtime-context` user/message event to mark which batch
   * was actually sent to the model.
   */
  observeRuntimeContextEvent(sessionId, event) {
    if (!event || event.type !== "user/message") return;
    const source = event.data?.source;
    if (source?.kind !== "runtime-context") return;
    const session = this.sessions.get(sessionId);
    if (!session || session.pendingEdits.size === 0) return;

    const texts = [];
    if (Array.isArray(source.sections)) {
      for (const sec of source.sections) {
        if (sec?.name === "writing-studio:user-edits" && typeof sec.text === "string") {
          texts.push(sec.text);
        }
      }
    }
    if (texts.length === 0 && Array.isArray(event.data?.content)) {
      for (const part of event.data.content) {
        if (part?.type === "text" && typeof part.text === "string") {
          texts.push(part.text);
        }
      }
    }

    for (const text of texts) {
      const match = text.match(/用户手动编辑批次\s*#(\d+)/);
      if (match) {
        const delivered = Number.parseInt(match[1], 10);
        if (Number.isFinite(delivered) && delivered > session.deliveredBatchId) {
          session.deliveredBatchId = delivered;
        }
      }
    }
  }

  /**
   * When a turn finishes, clear all edits that were already delivered to the model
   * during this turn, while keeping any brand-new edits saved after delivery.
   */
  completeTurn(sessionId, now = Date.now()) {
    const session = this.sessions.get(sessionId);
    if (!session || session.pendingEdits.size === 0) return false;

    let clearedAny = false;
    const syncedFiles = [];
    for (const [relPath, item] of session.pendingEdits.entries()) {
      if (item.batchId <= session.deliveredBatchId) {
        session.pendingEdits.delete(relPath);
        syncedFiles.push(relPath);
        clearedAny = true;
      }
    }

    if (clearedAny) {
      session.lastSyncedAt = now;
      session.lastSyncedFiles = syncedFiles;
      if (session.cwd) {
        this.bumpWorkspaceRevision(session.cwd);
      }
    }
    return clearedAny;
  }

  disposeSession(sessionId) {
    this.sessions.delete(sessionId);
  }

  clearAll() {
    this.sessions.clear();
    this.workspaces.clear();
  }
}

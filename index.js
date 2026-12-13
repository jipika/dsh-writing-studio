/**
 * dsh-writing-studio — Host half.
 *
 * Provides:
 *  - Mode gating by session `agentPreset` projection (default: `["writing"]`).
 *  - Safe workspace scanning & file I/O for novel chapters, outlines, and reference docs.
 *  - Bidirectional sync:
 *      * AI/external edits -> fs.watch + tool/result hooks -> bumped workspace revision & diff.
 *      * User panel saves -> net diff vs AI baseline -> silent `systemPrompt.context` injection
 *        (never triggers an autonomous AI turn or visible user message).
 *  - Owner-only authenticated RPC channel at `/dsh-writing-studio`.
 */

import Schema from "@deepseek-ai/schemastery";
import { watch } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { computeDiff } from "./diff.js";
import { mountRpcChannel } from "./rpc.js";
import { WritingSyncStore } from "./sync-store.js";
import {
  createChapterFile,
  normalizeRelPath,
  readWritingFile,
  scanWritingWorkspace,
  writeWritingFile,
} from "./workspace.js";

export const name = "dsh-writing-studio";
export const inject = ["systemPrompt", "sessionProjections"];

export const RPC_CHANNEL = "/dsh-writing-studio";
const CONTEXT_NAME = "writing-studio:user-edits";
const CONTEXT_ORDER = 128;

const WRITE_TOOLS = new Set([
  "write",
  "edit",
  "write_file",
  "edit_file",
  "replace_file_content",
  "multi_replace_file_content",
]);

export const Config = Schema.object({
  presets: Schema.array(Schema.string())
    .default(["writing"])
    .description("显示写作工作台按钮并启用同步提醒的模式 ID 列表（默认仅写作模式 writing）"),
});

const readConfig = (value) =>
  value && typeof value === "object" && typeof value.get === "function" ? value.get() : value;

export function normalizeAllowedPresets(config) {
  const raw = readConfig(config?.presets);
  if (!Array.isArray(raw)) return ["writing"];
  const list = raw
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean);
  return list.length > 0 ? [...new Set(list)] : ["writing"];
}

/**
 * Authoritative preset read per DSH convention:
 * sessionProjections.stateOf(session, 'agentPreset') first; only fall back to
 * session.header.agentPreset when the projection itself is unavailable.
 */
export function resolveSessionPreset(ctx, session) {
  if (!session) return null;
  const projections = typeof ctx?.get === "function"
    ? ctx.get("sessionProjections")
    : ctx?.sessionProjections;
  if (projections) {
    if (typeof projections.getProjections === "function") {
      try {
        const snap = projections.getProjections(session, ["agentPreset"]);
        const value = snap?.values?.agentPreset;
        if (value !== undefined) return typeof value === "string" ? value : null;
      } catch {
        // Fall through to legacy stateOf / header fallback.
      }
    }
    if (typeof projections.stateOf === "function") {
      try {
        const value = projections.stateOf(session, "agentPreset");
        if (value !== undefined) return typeof value === "string" ? value : null;
      } catch {
        // Fall through to header fallback when projection is not registered in tests.
      }
    }
  }
  const headerPreset = session.header?.agentPreset;
  return typeof headerPreset === "string" && headerPreset.trim() ? headerPreset.trim() : null;
}

function resolveSessionCwd(ctx, session) {
  if (!session) return null;
  const wd = typeof ctx?.get === "function"
    ? ctx.get("workingDirectory")
    : ctx?.workingDirectory;
  if (wd && typeof wd.get === "function") {
    try {
      const cwd = wd.get(session);
      if (typeof cwd === "string" && isAbsolute(cwd)) return cwd;
    } catch {
      // ignore
    }
  }
  const fallback = session.header?.cwd;
  return typeof fallback === "string" && isAbsolute(fallback) ? fallback : null;
}

/**
 * Unwrap both native DSH tool calls and bridged `agy_tool` calls.
 */
export function unwrapToolCall(data) {
  if (!data || typeof data.name !== "string") return null;
  let args;
  try {
    args = typeof data.arguments === "string" ? JSON.parse(data.arguments) : data.arguments;
  } catch {
    return null;
  }
  if (!args || typeof args !== "object") return null;
  if (data.name === "agy_tool") {
    const innerTool = typeof args.tool === "string" ? args.tool : null;
    const innerInput = args.input && typeof args.input === "object" ? args.input : {};
    return innerTool ? { tool: innerTool, input: innerInput } : null;
  }
  return { tool: data.name, input: args };
}

function targetPathOf(input) {
  if (!input || typeof input !== "object") return null;
  for (const key of ["path", "Path", "file_path", "filePath", "TargetFile", "target_file"]) {
    if (typeof input[key] === "string" && input[key].length > 0) return input[key];
  }
  return null;
}

function toRelativeInside(cwd, targetPath) {
  if (!cwd || !targetPath) return null;
  try {
    const abs = isAbsolute(targetPath) ? targetPath : join(cwd, targetPath);
    const rel = relative(cwd, abs);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
    const norm = rel.split(sep).join("/");
    if (norm.split("/").some((seg) => seg.startsWith("."))) return null;
    return norm;
  } catch {
    return null;
  }
}

/**
 * Lightweight debounced workspace watcher manager (lazy-started per workspace,
 * cleaned up when plugin disposes or idle).
 */
class WorkspaceWatchManager {
  constructor(store) {
    this.store = store;
    /** @type {Map<string, { watchers: Map<string, import('node:fs').FSWatcher>, timers: Map<string, any> }>} */
    this.entries = new Map();
  }

  ensureWatching(cwd, dirs) {
    if (!cwd || !Array.isArray(dirs) || dirs.length === 0) return;
    let entry = this.entries.get(cwd);
    if (!entry) {
      entry = { watchers: new Map(), timers: new Map() };
      this.entries.set(cwd, entry);
    }

    for (const dir of dirs) {
      if (entry.watchers.has(dir)) continue;
      try {
        const watcher = watch(dir, { persistent: false }, (_eventType, filename) => {
          const fname = filename ? String(filename) : "";
          if (fname && (fname.startsWith(".") || fname.includes(".dsh-ws-"))) return;
          const absCandidate = fname ? join(dir, fname) : null;
          const relCandidate = absCandidate ? toRelativeInside(cwd, absCandidate) : null;
          const key = relCandidate || "__dir__";

          const prevTimer = entry.timers.get(key);
          if (prevTimer) clearTimeout(prevTimer);
          const timer = setTimeout(() => {
            entry.timers.delete(key);
            if (!relCandidate) {
              this.store.bumpWorkspaceRevision(cwd);
              return;
            }
            try {
              const snap = readWritingFile(cwd, relCandidate);
              this.store.recordExternalChange({
                cwd,
                relPath: snap.relPath,
                content: snap.content,
                hash: snap.hash,
                mtimeMs: snap.mtimeMs,
                source: "external",
              });
            } catch {
              // File may have been deleted or renamed, or a directory changed.
              this.store.bumpWorkspaceRevision(cwd);
            }
          }, 200);
          timer.unref?.();
          entry.timers.set(key, timer);
        });
        watcher.on("error", () => {
          try { watcher.close(); } catch { /* ignore */ }
          entry.watchers.delete(dir);
        });
        entry.watchers.set(dir, watcher);
      } catch {
        // Directory may not be watchable; fallback polling still works.
      }
    }
  }

  disposeAll() {
    for (const entry of this.entries.values()) {
      for (const timer of entry.timers.values()) clearTimeout(timer);
      for (const watcher of entry.watchers.values()) {
        try { watcher.close(); } catch { /* ignore */ }
      }
      entry.timers.clear();
      entry.watchers.clear();
    }
    this.entries.clear();
  }
}

export async function apply(ctx, config) {
  const store = new WritingSyncStore();
  const watchManager = new WorkspaceWatchManager(store);
  /** @type {Map<string, Map<string, string>>} sessionId -> (callId -> relPath) */
  const pendingToolWrites = new Map();

  const isPresetAllowed = (preset) => {
    if (!preset) return false;
    return normalizeAllowedPresets(config).includes(preset);
  };

  // Silent dynamic context injection: delivers net diffs of user manual edits
  // into the next model step's <system-reminder>, without initiating a reply
  // or inserting any visible user chat bubble.
  if (typeof ctx.systemPrompt?.context === "function") {
    ctx.effect(() =>
      ctx.systemPrompt.context({
        name: CONTEXT_NAME,
        order: CONTEXT_ORDER,
        required: true,
        interpolate: false,
        text: (assemble) => {
          const session = assemble?.session ?? assemble?.agent?.session;
          if (!session || session.header?.origin === "subagent") return "";
          const preset = resolveSessionPreset(ctx, session);
          if (!isPresetAllowed(preset)) return "";
          const cwd = resolveSessionCwd(ctx, session);
          if (cwd) store.bindSessionCwd(session.id, cwd);
          return store.buildPromptContext(session.id);
        },
      }),
    "dsh-writing-studio: prompt context");
  }

  // Observe session events for AI file writes, runtime-context delivery, and turn boundaries.
  if (typeof ctx.on === "function") {
    ctx.on("session/event", (session, event) => {
      if (!session || !event || session.header?.origin === "subagent") return;
      const cwd = resolveSessionCwd(ctx, session);
      if (cwd) store.bindSessionCwd(session.id, cwd);

      if (event.type === "workspace-root/change") {
        if (event.data?.cwd) store.bindSessionCwd(session.id, event.data.cwd);
        return;
      }

      if (event.type === "user/message") {
        store.observeRuntimeContextEvent(session.id, event);
        return;
      }

      if (event.type === "turn/end") {
        store.completeTurn(session.id);
        pendingToolWrites.delete(session.id);
        return;
      }

      if (event.type === "tool/call") {
        const unwrapped = unwrapToolCall(event.data);
        if (!unwrapped || !WRITE_TOOLS.has(unwrapped.tool)) return;
        const target = targetPathOf(unwrapped.input);
        const rel = cwd && target ? toRelativeInside(cwd, target) : null;
        if (rel && typeof event.data?.callId === "string") {
          let map = pendingToolWrites.get(session.id);
          if (!map) {
            map = new Map();
            pendingToolWrites.set(session.id, map);
          }
          map.set(event.data.callId, rel);
        }
        return;
      }

      if (event.type === "tool/result") {
        const callId = event.data?.message?.toolCallId;
        const map = pendingToolWrites.get(session.id);
        if (!callId || !map || !map.has(callId)) return;
        const rel = map.get(callId);
        map.delete(callId);
        if (event.data?.message?.isError === true || !cwd) return;

        try {
          const snap = readWritingFile(cwd, rel);
          store.recordExternalChange({
            cwd,
            relPath: snap.relPath,
            content: snap.content,
            hash: snap.hash,
            mtimeMs: snap.mtimeMs,
            source: "ai",
          });
        } catch {
          store.bumpWorkspaceRevision(cwd);
        }
      }
    }, { global: true });

    ctx.on("agent/disposed", ({ agent }) => {
      const id = agent?.session?.id;
      if (id) {
        pendingToolWrites.delete(id);
        // Note: keep store.sessions entry alive across quiescent teardown so
        // edits made while the agent is idle are delivered on the next resume!
      }
    }, { global: true });
  }

  ctx.effect(() => () => {
    watchManager.disposeAll();
    pendingToolWrites.clear();
    store.clearAll();
  }, "dsh-writing-studio: cleanup");

  // Owner-only authenticated RPC channel.
  ctx.inject(["connection", "webServer", "sessions", "workingDirectory"], (host) => {
    const resolveSessionInfo = (sessionId) => {
      if (typeof sessionId !== "string" || !sessionId) {
        return { error: "缺少 sessionId" };
      }
      const session = host.sessions.get(sessionId);
      if (!session) {
        return { error: "未找到对应会话" };
      }
      const preset = resolveSessionPreset(ctx, session);
      const allowedPresets = normalizeAllowedPresets(config);
      const visible = Boolean(preset && allowedPresets.includes(preset));
      let cwd = null;
      try {
        cwd = host.workingDirectory.get(session);
      } catch {
        cwd = session.header?.cwd ?? null;
      }
      if (cwd && isAbsolute(cwd)) {
        store.bindSessionCwd(sessionId, cwd);
      } else {
        cwd = null;
      }
      return { session, sessionId, preset, allowedPresets, visible, cwd };
    };

    mountRpcChannel(host, RPC_CHANNEL, async (method, payload, signal, peer) => {
      if (peer?.principal?.kind !== "owner") {
        return { ok: false, error: { code: "writing/forbidden", message: "无权访问写作工作台", details: {} } };
      }
      signal?.throwIfAborted();

      const body = payload && typeof payload === "object" ? payload : {};
      const info = resolveSessionInfo(body.sessionId);
      if (info.error) {
        return { ok: false, error: { code: "writing/bad-session", message: info.error, details: {} } };
      }

      try {
        if (method === "bootstrap") {
          const tree = info.cwd
            ? scanWritingWorkspace(info.cwd)
            : { chapters: [], outlines: [], references: [], chapterDir: "正文", watchDirs: [] };
          if (info.cwd && info.visible) {
            watchManager.ensureWatching(info.cwd, tree.watchDirs);
          }
          return {
            ok: true,
            value: {
              preset: info.preset,
              allowedPresets: info.allowedPresets,
              visible: info.visible,
              cwd: info.cwd,
              revision: info.cwd ? store.getWorkspaceRevision(info.cwd) : 0,
              tree: {
                chapters: tree.chapters,
                outlines: tree.outlines,
                references: tree.references,
                chapterDir: tree.chapterDir,
              },
              pendingSync: store.getPendingSummary(info.sessionId),
              externalChanges: info.cwd ? store.getExternalChanges(info.cwd) : [],
            },
          };
        }

        if (method === "poll") {
          const sinceRevision = typeof body.sinceRevision === "number" ? body.sinceRevision : -1;
          const currentRevision = info.cwd ? store.getWorkspaceRevision(info.cwd) : 0;
          const pendingSync = store.getPendingSummary(info.sessionId);
          const externalChanges = info.cwd ? store.getExternalChanges(info.cwd) : [];

          if (currentRevision === sinceRevision) {
            return {
              ok: true,
              value: {
                changed: false,
                preset: info.preset,
                allowedPresets: info.allowedPresets,
                visible: info.visible,
                revision: currentRevision,
                pendingSync,
                externalChanges,
              },
            };
          }

          const tree = info.cwd
            ? scanWritingWorkspace(info.cwd)
            : { chapters: [], outlines: [], references: [], chapterDir: "正文", watchDirs: [] };
          if (info.cwd && info.visible) {
            watchManager.ensureWatching(info.cwd, tree.watchDirs);
          }
          return {
            ok: true,
            value: {
              changed: true,
              preset: info.preset,
              allowedPresets: info.allowedPresets,
              visible: info.visible,
              cwd: info.cwd,
              revision: currentRevision,
              tree: {
                chapters: tree.chapters,
                outlines: tree.outlines,
                references: tree.references,
                chapterDir: tree.chapterDir,
              },
              pendingSync,
              externalChanges,
            },
          };
        }

        if (method === "read") {
          if (!info.cwd) {
            return { ok: false, error: { code: "writing/no-workspace", message: "当前会话尚未绑定工作区目录", details: {} } };
          }
          const snap = readWritingFile(info.cwd, body.relPath);
          store.observeRead(info.cwd, snap);
          const pending = store.getPendingSummary(info.sessionId);
          const pendingItem = pending.files.find((f) => f.relPath === snap.relPath) ?? null;
          const externalChange = store.getExternalChangeFor(info.cwd, snap.relPath);
          return {
            ok: true,
            value: {
              relPath: snap.relPath,
              name: snap.name,
              title: snap.title,
              content: snap.content,
              hash: snap.hash,
              mtimeMs: snap.mtimeMs,
              stats: snap.stats,
              headings: snap.headings,
              revision: store.getWorkspaceRevision(info.cwd),
              pendingItem,
              externalChange,
            },
          };
        }

        if (method === "save") {
          if (!info.cwd) {
            return { ok: false, error: { code: "writing/no-workspace", message: "当前会话尚未绑定工作区目录", details: {} } };
          }
          const relPath = normalizeRelPath(body.relPath);
          const content = body.content;
          const baseHash = typeof body.baseHash === "string" ? body.baseHash : null;
          const force = body.force === true;

          let currentDisk = null;
          try {
            currentDisk = readWritingFile(info.cwd, relPath);
          } catch (err) {
            if (!err || err.code !== "ENOENT") throw err;
          }

          // Optimistic concurrency guard: never silently overwrite AI/external edits.
          if (!force && baseHash && currentDisk && currentDisk.hash !== baseHash) {
            const conflictDiff = computeDiff(currentDisk.content, String(content ?? ""), { maxChars: 3600 });
            return {
              ok: true,
              value: {
                conflict: true,
                relPath,
                diskContent: currentDisk.content,
                diskHash: currentDisk.hash,
                diskMtimeMs: currentDisk.mtimeMs,
                diskStats: currentDisk.stats,
                diskHeadings: currentDisk.headings,
                diff: conflictDiff,
              },
            };
          }

          const beforeContent = currentDisk ? currentDisk.content : "";
          const written = writeWritingFile(info.cwd, relPath, content);
          const syncResult = store.recordUserSave({
            sessionId: info.sessionId,
            cwd: info.cwd,
            relPath: written.relPath,
            beforeContent,
            afterContent: written.content,
            afterHash: written.hash,
            afterMtimeMs: written.mtimeMs,
          });

          return {
            ok: true,
            value: {
              conflict: false,
              relPath: written.relPath,
              name: written.name,
              title: written.title,
              hash: written.hash,
              mtimeMs: written.mtimeMs,
              stats: written.stats,
              headings: written.headings,
              revision: syncResult.revision,
              diff: syncResult.diff,
              pendingSync: syncResult.pendingSync,
            },
          };
        }

        if (method === "createChapter") {
          if (!info.cwd) {
            return { ok: false, error: { code: "writing/no-workspace", message: "当前会话尚未绑定工作区目录", details: {} } };
          }
          const created = createChapterFile(info.cwd, {
            title: body.title,
            dir: body.dir,
            initialContent: body.initialContent,
          });
          const syncResult = store.recordUserCreate({
            sessionId: info.sessionId,
            cwd: info.cwd,
            relPath: created.relPath,
            content: created.content,
            hash: created.hash,
            mtimeMs: created.mtimeMs,
          });
          const tree = scanWritingWorkspace(info.cwd);
          watchManager.ensureWatching(info.cwd, tree.watchDirs);
          return {
            ok: true,
            value: {
              file: {
                relPath: created.relPath,
                name: created.name,
                title: created.title,
                content: created.content,
                hash: created.hash,
                mtimeMs: created.mtimeMs,
                stats: created.stats,
                headings: created.headings,
              },
              tree: {
                chapters: tree.chapters,
                outlines: tree.outlines,
                references: tree.references,
                chapterDir: tree.chapterDir,
              },
              revision: syncResult.revision,
              pendingSync: syncResult.pendingSync,
            },
          };
        }

        if (method === "ackExternal") {
          if (info.cwd) {
            store.ackExternalChange(info.cwd, body.relPath);
          }
          return {
            ok: true,
            value: {
              revision: info.cwd ? store.getWorkspaceRevision(info.cwd) : 0,
              externalChanges: info.cwd ? store.getExternalChanges(info.cwd) : [],
            },
          };
        }

        return { ok: false, error: { code: "writing/unknown-method", message: `不支持的操作：${method}`, details: {} } };
      } catch (error) {
        return {
          ok: false,
          error: {
            code: "writing/op-failed",
            message: String(error?.message ?? error),
            details: {},
          },
        };
      }
    });
  });
}

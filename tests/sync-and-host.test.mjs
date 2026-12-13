import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computeDiff } from "../diff.js";
import { WritingSyncStore } from "../sync-store.js";
import { apply, RPC_CHANNEL } from "../index.js";

test("computeDiff generates clean unified diff and truncates huge patches safely", () => {
  const d1 = computeDiff("a\nb\nc\n", "a\nb2\nc\nd\n");
  assert.equal(d1.changed, true);
  assert.equal(d1.addedLines, 2);
  assert.equal(d1.removedLines, 1);
  assert.match(d1.patch, /-b/);
  assert.match(d1.patch, /\+b2/);
  assert.match(d1.patch, /\+d/);

  const same = computeDiff("hello", "hello");
  assert.equal(same.changed, false);
  assert.equal(same.patch, "");

  const bigBefore = Array.from({ length: 200 }, (_, i) => `旧行 ${i}：这是一段很长很长的小说正文描写`).join("\n");
  const bigAfter = Array.from({ length: 200 }, (_, i) => `新行 ${i}：这是被大幅改写过的小说正文描写`).join("\n");
  const d2 = computeDiff(bigBefore, bigAfter, { maxChars: 600 });
  assert.equal(d2.truncated, true);
  assert.ok(d2.patch.length <= 720);
});

test("WritingSyncStore collapses repeated saves, clears only delivered batches on turn/end, and suppresses self-write echo", () => {
  const store = new WritingSyncStore();
  const sid = "sess-1";
  const cwd = "/tmp/fake-novel";

  // Save #1 and #2 before AI runs -> should merge into net diff from baseline "原句一\n原句二"
  store.recordUserSave({
    sessionId: sid,
    cwd,
    relPath: "正文/第001章.md",
    beforeContent: "原句一\n原句二\n",
    afterContent: "改句一\n原句二\n",
    afterHash: "hash-1",
    afterMtimeMs: 100,
    now: 1000,
  });
  const res2 = store.recordUserSave({
    sessionId: sid,
    cwd,
    relPath: "正文/第001章.md",
    beforeContent: "改句一\n原句二\n",
    afterContent: "最终句一\n原句二\n",
    afterHash: "hash-2",
    afterMtimeMs: 200,
    now: 1100,
  });

  assert.equal(res2.pendingSync.count, 1);
  assert.equal(res2.pendingSync.files[0].editCount, 2);
  assert.match(res2.diff.patch, /-原句一/);
  assert.match(res2.diff.patch, /\+最终句一/);
  assert.doesNotMatch(res2.diff.patch, /改句一/);

  // Self-write echo is ignored
  const echo = store.recordExternalChange({
    cwd,
    relPath: "正文/第001章.md",
    content: "最终句一\n原句二\n",
    hash: "hash-2",
    mtimeMs: 200,
    source: "external",
    now: 1500,
  });
  assert.equal(echo.echo, true);
  assert.equal(echo.changed, false);

  // Prompt context includes batch #2
  const promptText = store.buildPromptContext(sid);
  assert.match(promptText, /用户手动编辑批次 #2/);
  assert.match(promptText, /最终句一/);

  // Simulate runtime-context delivery for batch #2
  store.observeRuntimeContextEvent(sid, {
    type: "user/message",
    data: {
      source: {
        kind: "runtime-context",
        form: "snapshot",
        sections: [{ name: "writing-studio:user-edits", text: promptText }],
      },
    },
  });

  // Mid-turn, user edits another file (batch #3, not yet delivered)
  store.recordUserSave({
    sessionId: sid,
    cwd,
    relPath: "章节蓝图.md",
    beforeContent: "# 蓝图\n旧大纲\n",
    afterContent: "# 蓝图\n新大纲\n",
    afterHash: "hash-outline",
    afterMtimeMs: 300,
    now: 1600,
  });

  // Turn ends -> batch #2 (第001章) is cleared, batch #3 (章节蓝图) stays pending!
  const cleared = store.completeTurn(sid, 2000);
  assert.equal(cleared, true);
  const summaryAfter = store.getPendingSummary(sid);
  assert.equal(summaryAfter.count, 1);
  assert.equal(summaryAfter.files[0].relPath, "章节蓝图.md");
  assert.equal(summaryAfter.lastSyncedAt, 2000);

  // Reverting outline back to original removes it from pending queue
  const reverted = store.recordUserSave({
    sessionId: sid,
    cwd,
    relPath: "章节蓝图.md",
    beforeContent: "# 蓝图\n新大纲\n",
    afterContent: "# 蓝图\n旧大纲\n",
    afterHash: "hash-outline-old",
    afterMtimeMs: 400,
    now: 2100,
  });
  assert.equal(reverted.pendingSync.count, 0);
  assert.equal(store.buildPromptContext(sid), "");
});

function createMockHost(cwd, presetValue = "writing") {
  const session = { id: "s-writing", header: { cwd, agentPreset: presetValue } };
  const listeners = new Map();
  const contextProviders = [];
  let webRoute = null;
  let currentPreset = presetValue;

  const services = {
    systemPrompt: {
      context(spec) {
        contextProviders.push(spec);
        return () => {};
      },
    },
    sessionProjections: {
      stateOf(_session, key) {
        if (key === "agentPreset") return currentPreset;
        return undefined;
      },
    },
    sessions: {
      get(id) {
        return id === session.id ? session : undefined;
      },
    },
    workingDirectory: {
      get(s) {
        return s === session ? cwd : null;
      },
    },
    connection: {
      rpc: {
        // Simulate DSH 0.2.2-rc.5 host bug to verify webServer prefix fallback!
        handle() {
          throw new Error('cannot get property "webServer" without inject');
        },
      },
      admit(req) {
        if (req.headers?.["x-owner"] === "1") {
          return { peer: { principal: { kind: "owner" } } };
        }
        return { rejection: 403 };
      },
    },
    webServer: {
      register(route) {
        webRoute = route;
        return () => { webRoute = null; };
      },
    },
  };

  const ctx = {
    ...services,
    get(key) {
      return services[key];
    },
    effect(fn) {
      const cleanup = fn();
      return typeof cleanup === "function" ? cleanup : () => {};
    },
    on(event, fn) {
      const arr = listeners.get(event) ?? [];
      arr.push(fn);
      listeners.set(event, arr);
      return () => {};
    },
    inject(_deps, fn) {
      fn(ctx);
    },
  };

  async function invokeHttp(method, payload, { owner = true } = {}) {
    assert.ok(webRoute, "fallback webServer route should be registered");
    const req = new EventEmitter();
    req.method = "POST";
    req.url = `${RPC_CHANNEL}/${method}`;
    req.headers = {
      "content-type": "application/json",
      ...(owner ? { "x-owner": "1" } : {}),
    };
    let statusCode = 200;
    let rawBody = "";
    const res = new EventEmitter();
    res.writableEnded = false;
    res.destroyed = false;
    res.writeHead = (code) => { statusCode = code; };
    res.end = (chunk = "") => {
      rawBody += String(chunk);
      res.writableEnded = true;
    };

    const done = webRoute.handler(req, res);
    req.emit("data", Buffer.from(JSON.stringify({
      type: "client-request",
      rpcId: "rpc-1",
      method,
      payload,
    })));
    req.emit("end");
    await done;
    let body = null;
    try { body = rawBody ? JSON.parse(rawBody) : null; } catch { body = null; }
    return { statusCode, body, rawBody };
  }

  return {
    ctx,
    session,
    contextProviders,
    invokeHttp,
    setPreset(next) { currentPreset = next; },
    emitSessionEvent(event) {
      for (const fn of listeners.get("session/event") ?? []) fn(session, event);
    },
  };
}

test("Host apply() end-to-end: auth, fallback RPC, optimistic conflict guard, AI tool write, and silent context injection", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dws-host-"));
  try {
    mkdirSync(join(dir, "正文"));
    writeFileSync(join(dir, "正文", "第001章_开篇.md"), "# 第1章\n\n第一句。\n");
    writeFileSync(join(dir, "章节蓝图.md"), "# 蓝图\n\n- 第 1 章：开篇\n");

    const host = createMockHost(dir, "writing");
    await apply(host.ctx, { presets: ["writing"] });

    // Non-owner rejected with 403
    const denied = await host.invokeHttp("bootstrap", { sessionId: "s-writing" }, { owner: false });
    assert.equal(denied.statusCode, 403);

    // Bootstrap succeeds
    const boot = await host.invokeHttp("bootstrap", { sessionId: "s-writing" });
    assert.equal(boot.statusCode, 200);
    assert.equal(boot.body.result.ok, true);
    assert.equal(boot.body.result.value.visible, true);
    assert.equal(boot.body.result.value.tree.chapters.length, 1);
    assert.equal(boot.body.result.value.tree.outlines.length, 1);

    // Read chapter
    const read1 = await host.invokeHttp("read", { sessionId: "s-writing", relPath: "正文/第001章_开篇.md" });
    const baseHash = read1.body.result.value.hash;

    // User saves edit -> updates disk and populates silent systemPrompt.context
    const save1 = await host.invokeHttp("save", {
      sessionId: "s-writing",
      relPath: "正文/第001章_开篇.md",
      content: "# 第1章\n\n用户手改的句子。\n",
      baseHash,
    });
    assert.equal(save1.body.result.value.conflict, false);
    assert.equal(readFileSync(join(dir, "正文", "第001章_开篇.md"), "utf8"), "# 第1章\n\n用户手改的句子。\n");

    const ctxTextWriting = host.contextProviders[0].text({ session: host.session });
    assert.match(ctxTextWriting, /用户手改的句子/);

    // Poll with current revision -> changed: false
    const rev1 = save1.body.result.value.revision;
    const pollNoChange = await host.invokeHttp("poll", { sessionId: "s-writing", sinceRevision: rev1 });
    assert.equal(pollNoChange.body.result.ok, true);
    assert.equal(pollNoChange.body.result.value.changed, false);

    // Simulate AI receiving runtime-context & finishing turn -> prompt context clears!
    host.emitSessionEvent({
      type: "user/message",
      data: {
        source: {
          kind: "runtime-context",
          form: "snapshot",
          sections: [{ name: "writing-studio:user-edits", text: ctxTextWriting }],
        },
      },
    });
    host.emitSessionEvent({ type: "turn/end", data: { turn: 1 } });
    assert.equal(host.contextProviders[0].text({ session: host.session }), "");

    // Switch mode to standard -> zero injection!
    host.setPreset("standard");
    assert.equal(host.contextProviders[0].text({ session: host.session }), "");
    host.setPreset("writing");

    // Simulate AI writing the file via agy_tool -> triggers external change & conflict guard
    writeFileSync(join(dir, "正文", "第001章_开篇.md"), "# 第1章\n\nAI 刚改的新内容。\n");
    host.emitSessionEvent({
      type: "tool/call",
      data: {
        callId: "c1",
        name: "agy_tool",
        arguments: JSON.stringify({ tool: "edit_file", input: { Path: join(dir, "正文", "第001章_开篇.md") } }),
      },
    });
    host.emitSessionEvent({
      type: "tool/result",
      data: { message: { toolCallId: "c1", role: "tool", isError: false } },
    });

    // User attempts to save with stale baseHash -> conflict returned, disk untouched!
    const staleSave = await host.invokeHttp("save", {
      sessionId: "s-writing",
      relPath: "正文/第001章_开篇.md",
      content: "# 第1章\n\n旧草稿。\n",
      baseHash: save1.body.result.value.hash,
    });
    assert.equal(staleSave.body.result.value.conflict, true);
    assert.equal(readFileSync(join(dir, "正文", "第001章_开篇.md"), "utf8"), "# 第1章\n\nAI 刚改的新内容。\n");

    // Force save overwrites disk cleanly
    const forceSave = await host.invokeHttp("save", {
      sessionId: "s-writing",
      relPath: "正文/第001章_开篇.md",
      content: "# 第1章\n\n我决定的最终版。\n",
      baseHash: save1.body.result.value.hash,
      force: true,
    });
    assert.equal(forceSave.body.result.value.conflict, false);
    assert.equal(readFileSync(join(dir, "正文", "第001章_开篇.md"), "utf8"), "# 第1章\n\n我决定的最终版。\n");

    // Create new chapter
    const created = await host.invokeHttp("createChapter", {
      sessionId: "s-writing",
      title: "第二夜",
    });
    assert.equal(created.body.result.ok, true);
    assert.equal(created.body.result.value.file.relPath, "正文/第002章_第二夜.md");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";

const __dirname = dirname(fileURLToPath(import.meta.url));
const clientSource = readFileSync(join(__dirname, "..", "client.js"), "utf8");

function loadClientModule() {
  const registered = [];
  const styleEls = new Map();
  const fakeDocument = {
    visibilityState: "visible",
    head: {
      appendChild(el) {
        if (el.id) styleEls.set(el.id, el);
      },
    },
    getElementById(id) {
      return styleEls.get(id) ?? null;
    },
    createElement(tag) {
      return { tagName: tag.toUpperCase(), id: "", textContent: "" };
    },
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    AbortController,
    document: fakeDocument,
    window: {
      localStorage: {
        _m: new Map(),
        getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
        setItem(k, v) { this._m.set(k, String(v)); },
      },
      confirm: () => true,
      __ModuleLoader__: {
        load(entry) {
          registered.push(entry);
        },
      },
    },
  };

  // Run twice to verify HMR safety (no window.__registered guard blocking re-registration).
  vm.runInNewContext(clientSource, sandbox, { filename: "client.js" });
  vm.runInNewContext(clientSource, sandbox, { filename: "client.js" });

  assert.equal(registered.length, 2, "client.js must support HMR re-execution without window guard");
  assert.equal(registered[1].id, "dsh-writing-studio");

  const requiredIds = [];
  const stateHook = {
    overrideSetState: null,
  };
  const fakeReact = {
    Fragment: Symbol("Fragment"),
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children };
    },
    useMemo(fn) { return fn(); },
    useState(init) {
      const val = typeof init === "function" ? init() : init;
      return [val, stateHook.overrideSetState || (() => {})];
    },
    useRef(init) { return { current: init }; },
    useEffect() {},
    useSyncExternalStore(_sub, getSnap) { return getSnap(); },
  };

  const exportsObj = registered[1].factory((id) => {
    requiredIds.push(id);
    if (id === "react") return fakeReact;
    throw new Error(`Unexpected require: ${id}`);
  });

  return { exportsObj, requiredIds, styleEls, fakeReact, stateHook };
}

function makeMiniDom() {
  const decodeEnt = (s) => s
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");

  class MiniNode {
    constructor(nodeType) {
      this.nodeType = nodeType;
      this.childNodes = [];
      this.parentElement = null;
    }
  }
  class MiniText extends MiniNode {
    constructor(v) {
      super(3);
      this.nodeValue = v;
    }
    get textContent() { return this.nodeValue; }
  }
  class MiniElement extends MiniNode {
    constructor(tag) {
      super(1);
      this.tagName = tag.toUpperCase();
      this.attrs = new Map();
      this.dataset = {};
    }
    get children() {
      return this.childNodes.filter((c) => c.nodeType === 1);
    }
    get textContent() {
      return this.childNodes.map((c) => c.textContent).join("");
    }
    appendChild(child) {
      child.parentElement = this;
      this.childNodes.push(child);
      return child;
    }
    setAttribute(k, v) {
      const sv = String(v);
      this.attrs.set(k, sv);
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = sv;
      }
    }
    getAttribute(k) {
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        if (this.dataset[camel] !== undefined) return this.dataset[camel];
      }
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    removeAttribute(k) {
      this.attrs.delete(k);
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        delete this.dataset[camel];
      }
    }
    querySelector(sel) {
      const want = new Set(sel.split(",").map((s) => s.trim().toUpperCase()));
      const walk = (n) => {
        for (const c of n.children) {
          if (want.has(c.tagName)) return c;
          const hit = walk(c);
          if (hit) return hit;
        }
        return null;
      };
      return walk(this);
    }
    set innerHTML(html) {
      this.childNodes = [];
      parseInto(html, this);
    }
  }

  const VOID = new Set(["BR", "HR"]);
  function parseInto(html, root) {
    const stack = [root];
    const tokenRe = /<(\/?)([a-zA-Z0-9]+)([^>]*)>|([^<]+)/g;
    let m;
    while ((m = tokenRe.exec(html)) !== null) {
      if (m[4] !== undefined) {
        const txt = decodeEnt(m[4]);
        if (txt) stack[stack.length - 1].appendChild(new MiniText(txt));
        continue;
      }
      const closing = m[1] === "/";
      const tag = m[2].toUpperCase();
      if (closing) {
        for (let idx = stack.length - 1; idx >= 1; idx -= 1) {
          if (stack[idx].tagName === tag) {
            stack.length = idx;
            break;
          }
        }
        continue;
      }
      const el = new MiniElement(tag);
      const attrStr = m[3] || "";
      const attrRe = /([a-zA-Z0-9:-]+)(?:="([^"]*)")?/g;
      let am;
      while ((am = attrRe.exec(attrStr)) !== null) {
        el.setAttribute(am[1], am[2] !== undefined ? decodeEnt(am[2]) : "");
      }
      stack[stack.length - 1].appendChild(el);
      if (!VOID.has(tag)) stack.push(el);
    }
  }

  return { MiniElement, MiniText };
}

function findElements(node, pred, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) findElements(item, pred, out);
    return out;
  }
  if (pred(node)) out.push(node);
  if (Array.isArray(node.children)) findElements(node.children, pred, out);
  return out;
}

test("client.js satisfies DSH Cordis client contract, HMR rules, and slot registrations", () => {
  const { exportsObj, requiredIds, styleEls } = loadClientModule();

  assert.deepEqual(requiredIds, ["react"], "client.js should only depend on seed react");
  assert.equal(typeof exportsObj.apply, "function");
  assert.ok(Array.isArray(exportsObj.inject), "inject must be exported as array");
  assert.ok(exportsObj.inject.includes("slots"));
  assert.ok(exportsObj.inject.includes("connection"));

  const slotRegs = [];
  const tabDefs = [];
  let openedTab = null;
  let hiddenTabId = null;
  let expanded = false;
  let activeTab = null;

  const sidebarRight = {
    openTab(kind) { openedTab = kind; expanded = true; activeTab = { id: "tab-1", kind }; },
    hide(id) { hiddenTabId = id; expanded = false; },
    isExpanded() { return expanded; },
    active() { return activeTab; },
  };

  const mockCtx = {
    slots: {
      inject(_name, fn) { return fn(); },
      register(meta, component) {
        slotRegs.push({ meta, component });
        return () => {};
      },
    },
    sidebarRight,
    sidebarRightTabs: {
      register(def) {
        tabDefs.push(def);
        return () => {};
      },
    },
    connection: {
      rpc: {
        call: async () => ({
          ok: true,
          value: {
            preset: "writing",
            allowedPresets: ["writing"],
            visible: true,
            cwd: "/tmp/book",
            revision: 1,
            tree: { chapters: [], outlines: [], references: [], chapterDir: "正文" },
            pendingSync: { count: 0, batchId: 0, deliveredBatchId: 0, lastSyncedAt: null, files: [] },
            externalChanges: [],
          },
        }),
      },
    },
    get(k) { return this[k]; },
    effect(fn) { return fn(); },
    inject(_deps, fn) { fn(mockCtx); },
  };

  exportsObj.apply(mockCtx);

  assert.ok(styleEls.has("dsh-writing-studio-style"), "style element must be installed");
  assert.equal(tabDefs.length, 1);
  assert.equal(tabDefs[0].id, "dsh-writing-studio");
  assert.equal(tabDefs[0].kind, "writing-studio");
  assert.equal(tabDefs[0].keepMounted, true);

  const headerSlot = slotRegs.find((r) => r.meta.name === "conversation.session.header.utilities");
  const bodySlot = slotRegs.find((r) => r.meta.name === "sidebar.right.pane.tab");
  const titleSlot = slotRegs.find((r) => r.meta.name === "sidebar.right.pane.tab.title");
  assert.ok(headerSlot && headerSlot.meta.id === "writing-studio");
  assert.ok(bodySlot && bodySlot.meta.key === "dsh-writing-studio");
  assert.ok(titleSlot && titleSlot.meta.key === "dsh-writing-studio");

  // Render header button in standard mode -> hidden (null)
  const headerWrapperStd = headerSlot.component({
    sessionId: "s-1",
    useSession: (sel) => sel({ openState: "open" }),
    useProjection: () => "standard",
  });
  const elStd = headerWrapperStd.type(headerWrapperStd.props);
  assert.equal(elStd, null, "header button must be hidden in non-writing mode");

  // Render header button in writing mode -> visible, click opens then hides tab
  const headerWrapperWr = headerSlot.component({
    sessionId: "s-2",
    useSession: (sel) => sel({ openState: "open" }),
    useProjection: () => "writing",
  });
  const elWr = headerWrapperWr.type(headerWrapperWr.props);
  assert.ok(elWr && elWr.type === "div");
  const btn = elWr.children[0];
  btn.props.onClick();
  assert.equal(openedTab, "writing-studio");
  btn.props.onClick();
  assert.equal(hiddenTabId, "tab-1");
});

test("StudioTabBody defaults to rendered editable view and toggles between 渲染 and .md", () => {
  const { exportsObj, fakeReact } = loadClientModule();
  const slotRegs = [];
  const mockCtx = {
    slots: {
      inject(_name, fn) { return fn(); },
      register(meta, component) {
        slotRegs.push({ meta, component });
        return () => {};
      },
    },
    sidebarRight: { openTab() {}, hide() {}, isExpanded: () => false, active: () => null },
    sidebarRightTabs: { register() { return () => {}; } },
    connection: { rpc: { call: async () => ({ ok: true, value: {} }) } },
    get(k) { return this[k]; },
    effect(fn) { return fn(); },
    inject(_deps, fn) { fn(mockCtx); },
  };
  exportsObj.apply(mockCtx);

  const bodySlot = slotRegs.find((r) => r.meta.name === "sidebar.right.pane.tab");
  const modeUpdates = [];
  let stateIndex = 0;
  const origUseState = fakeReact.useState;
  const origUseSync = fakeReact.useSyncExternalStore;
  fakeReact.useState = (init) => {
    const idx = stateIndex++;
    const val = typeof init === "function" ? init() : init;
    return [val, (next) => { if (idx === 0) modeUpdates.push(next); }];
  };
  fakeReact.useSyncExternalStore = () => ({
    status: "ready",
    preset: "writing",
    allowedPresets: ["writing"],
    visible: true,
    cwd: "/tmp/book",
    revision: 1,
    tree: { chapters: [{ relPath: "正文/第001章.md", title: "第001章" }], outlines: [], references: [], chapterDir: "正文" },
    pendingSync: { count: 0, batchId: 0, deliveredBatchId: 0, lastSyncedAt: null, files: [] },
    externalChanges: [],
    section: "chapters",
    selectedRelPath: "正文/第001章.md",
    fileLoading: false,
    diskContent: "# 第1章\n\n冷雨砸进后颈。",
    diskHash: "abc",
    draftContent: "# 第1章\n\n冷雨砸进后颈。",
    dirty: false,
    saving: false,
    conflict: null,
    aiNotice: null,
    error: null,
    lastSavedAt: null,
  });

  const tree = bodySlot.component({ sessionId: "s-render" });
  const renderedTree = tree.type(tree.props);
  fakeReact.useState = origUseState;
  fakeReact.useSyncExternalStore = origUseSync;

  const modeTabs = findElements(renderedTree, (n) => n.props?.className === "dws-seg-btn dws-mode-btn");
  assert.equal(modeTabs.length, 2, "must render 渲染 and .md mode buttons");
  assert.equal(modeTabs[0].children[0], "渲染");
  assert.equal(modeTabs[0].props["data-active"], true, "default view mode must be 渲染");
  assert.equal(modeTabs[1].children[0], ".md");
  assert.equal(modeTabs[1].props["data-active"], false);

  const textareas = findElements(renderedTree, (n) => n.type === "textarea");
  assert.equal(textareas.length, 0, "default view must not show raw .md textarea");

  const editorHosts = findElements(renderedTree, (n) => typeof n.type === "function" && n.type.name === "RenderedMarkdownEditor");
  assert.equal(editorHosts.length, 1, "default view must mount RenderedMarkdownEditor");
  const editorNode = editorHosts[0].type(editorHosts[0].props);
  assert.equal(editorNode.props.contentEditable, true, "rendered view must be directly editable");

  modeTabs[1].props.onClick();
  assert.equal(modeUpdates[0], "md", "clicking .md button switches to md mode");
});

test("Rendered Markdown parser, serializer, and untouched-block preservation round-trip cleanly", () => {
  const { exportsObj } = loadClientModule();
  const { parseMarkdownBlocks, blocksToHtml, applyMarkdownToDom, serializeDomElement } = exportsObj.__test__;
  const { MiniElement, MiniText } = makeMiniDom();

  const sampleDoc = [
    "# 生辰归零｜章节蓝图",
    "",
    "---",
    "",
    "## 一、核心规则",
    "",
    "【第一序列｜入局与初夜】",
    "- 第一卷｜入住登记（第 1–55 章）",
    "  主线：周向阳躲债入住**三〇四室**，发现*假窗*与`铜钥匙`。",
    "- 第二卷｜活纸嫁衣",
    "  - 序列一：查看[线索链接](https://example.com/a)",
    "  - 序列二：~~旧线索作废~~",
    "",
    "> 零点以后严禁开灯。",
    "> 听到敲门别应声。",
    "",
    "| 房号 | 住户 |",
    "| --- | --- |",
    "| 304 | 周向阳 |",
    "",
    "```txt",
    "1998-10-19",
    "```",
    "",
  ].join("\n");

  const root = new MiniElement("div");
  applyMarkdownToDom(root, sampleDoc);
  assert.equal(serializeDomElement(root), sampleDoc, "untouched rendered doc must round-trip identically");

  // Edit only one nested <li> inside the list, leaving all other blocks/items byte-identical
  const listEl = root.querySelector("ul");
  const secondTopLi = listEl.children[1];
  const nestedUl = secondTopLi.querySelector("ul");
  const seq2Li = nestedUl.children[1];
  seq2Li.childNodes = [new MiniText("序列二：已核实真账")];

  const afterListEdit = serializeDomElement(root);
  const expectedAfterListEdit = sampleDoc.replace("  - 序列二：~~旧线索作废~~", "  - 序列二：已核实真账");
  assert.equal(afterListEdit, expectedAfterListEdit, "editing one nested bullet must preserve untouched items and single-newline gaps");

  // Simulate new chapter template "# 第2章\n\n"
  const newChapRoot = new MiniElement("div");
  applyMarkdownToDom(newChapRoot, "# 第2章\n\n");
  assert.equal(serializeDomElement(newChapRoot), "# 第2章\n\n");
  newChapRoot.children[1].childNodes = [new MiniText("冷风从门缝钻进来。")];
  assert.equal(serializeDomElement(newChapRoot), "# 第2章\n\n冷风从门缝钻进来。");

  // Simulate Chromium <br> sentinel, nbsp, and Enter-cloned data-md-id / data-md-gap="1"
  const splitRoot = new MiniElement("div");
  applyMarkdownToDom(splitRoot, "## 标题\n第一句前半后半");
  const origPara = splitRoot.children[1];
  const clonedPara = new MiniElement("p");
  clonedPara.setAttribute("data-md-id", origPara.getAttribute("data-md-id"));
  clonedPara.setAttribute("data-md-gap", origPara.getAttribute("data-md-gap"));
  clonedPara.setAttribute("data-md-raw", origPara.getAttribute("data-md-raw"));
  clonedPara.setAttribute("data-md-clean", origPara.getAttribute("data-md-clean"));
  origPara.childNodes = [new MiniText("第一句前半\u00a0"), new MiniElement("br")];
  clonedPara.childNodes = [new MiniText("后半"), new MiniElement("br")];
  splitRoot.appendChild(clonedPara);
  assert.equal(serializeDomElement(splitRoot), "## 标题\n第一句前半 \n\n后半");

  // Verify HTML escaping in inline & blocks
  const { blocks } = parseMarkdownBlocks("3 < 5 且 **重要**");
  const escapedHtml = blocksToHtml(blocks);
  assert.ok(escapedHtml.includes("3 &lt; 5 且 <strong>重要</strong>"));
});

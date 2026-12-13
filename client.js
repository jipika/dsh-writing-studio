/**
 * dsh-writing-studio — Client half.
 *
 * 两个官方扩展点，零官方文件改动：
 *  1) 会话右上角工具栏 `conversation.session.header.utilities`（order -4）：
 *     仅在写作模式（agentPreset ∈ allowedPresets，默认 ['writing']）显示按钮。
 *     点击一键展开/聚焦或收起右侧栏「写作工作台」Tab。
 *  2) 官方右侧栏专属 Tab：`ctx.sidebarRightTabs.register` +
 *     `sidebar.right.pane.tab` + `sidebar.right.pane.tab.title`。
 *     支持正文 / 大纲 / 资料切换、自然章号排序、新建章节、实时字数统计、
 *     目录锚点快跳、默认渲染直改 / .md 源码切换、手动 ⌘S 保存（可选自动保存）、
 *     以及与 AI 的双向同步状态与冲突保护。
 */

window.__ModuleLoader__.load({
  id: 'dsh-writing-studio',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement

    const TAB_ID = 'dsh-writing-studio'
    const TAB_KIND = 'writing-studio'
    const RPC_CHANNEL = '/dsh-writing-studio'
    const STYLE_ID = 'dsh-writing-studio-style'
    const FONT_SIZE_KEY = 'dsh.writingStudio.fontSize'
    const AUTO_SAVE_KEY = 'dsh.writingStudio.autoSave'

    const POLL_ACTIVE_MS = 2000
    const POLL_IDLE_MS = 6000
    const AUTO_SAVE_DEBOUNCE_MS = 1000
    const FONT_SIZES = [14, 15.5, 17]

    const CSS = `
.dws-trigger-wrap {
  position: relative;
  margin-left: 4px;
  display: inline-flex;
  align-items: center;
}
.dws-trigger {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 28px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, #8e8e93);
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}
.dws-trigger:hover {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12));
}
.dws-trigger[data-active="true"] {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.16));
}
.dws-dot {
  position: absolute;
  top: 3px;
  right: 3px;
  width: 6px;
  height: 6px;
  border-radius: 6px;
  pointer-events: none;
}
.dws-dot-dirty { background: #f59e0b; }
.dws-dot-pending { background: #3b82f6; }
.dws-dot-ai { background: var(--dsw-static-green-500, #22c55e); }

.dws-tab-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.dws-tab-title-dot {
  width: 6px;
  height: 6px;
  border-radius: 6px;
  flex: none;
}

.dws-root {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  width: 100%;
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  box-sizing: border-box;
  overflow: hidden;
}
.dws-root * { box-sizing: border-box; }

.dws-topbar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.2));
  flex-wrap: wrap;
}
.dws-seg {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-module-platform, rgba(128,128,128,0.1));
  gap: 2px;
}
.dws-seg-btn {
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #8e8e93);
  font: inherit;
  font-size: 12px;
  line-height: 16px;
  padding: 4px 10px;
  border-radius: 6px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  transition: background-color 120ms ease, color 120ms ease;
}
.dws-seg-btn:hover {
  color: var(--dsw-alias-label-primary, inherit);
}
.dws-seg-btn[data-active="true"] {
  background: var(--dsw-alias-bg-layer-1, rgba(255,255,255,0.12));
  color: var(--dsw-alias-label-primary, inherit);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0,0,0,0.08);
}
.dws-seg-count {
  font-size: 11px;
  opacity: 0.65;
  font-weight: 400;
}
.dws-mode-seg {
  height: 26px;
  padding: 2px;
  border-radius: 7px;
}
.dws-mode-btn {
  height: 22px;
  padding: 0 8px;
  font-size: 11.5px;
  line-height: 22px;
  border-radius: 5px;
}

.dws-tools {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}
.dws-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  border: 0.5px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #8e8e93);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}
.dws-icon-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12));
  color: var(--dsw-alias-label-primary, inherit);
}
.dws-icon-btn[data-active="true"] {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.16));
  color: var(--dsw-alias-label-primary, inherit);
  border-color: var(--dsw-alias-border-l2, rgba(128,128,128,0.22));
}
.dws-icon-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.dws-save-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  border: 0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.25));
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #8e8e93);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 140ms ease;
}
.dws-save-btn[data-dirty="true"] {
  background: var(--dsw-alias-label-primary, #111);
  color: var(--dsw-alias-bg-layer-1, #fff);
  border-color: transparent;
}
.dws-save-btn:hover:not(:disabled) {
  opacity: 0.9;
}
.dws-save-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.dws-filebar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.18));
  background: var(--dsw-alias-bg-module-platform, rgba(128,128,128,0.04));
  min-height: 40px;
}
.dws-select {
  flex: 1;
  min-width: 120px;
  height: 26px;
  padding: 0 8px;
  border-radius: 7px;
  border: 0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.25));
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12.5px;
  outline: none;
  cursor: pointer;
}
.dws-pills {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}
.dws-pills::-webkit-scrollbar { display: none; }
.dws-pill {
  flex: none;
  border: 0.5px solid transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #8e8e93);
  font: inherit;
  font-size: 12px;
  padding: 3px 9px;
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.dws-pill:hover {
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.1));
}
.dws-pill[data-active="true"] {
  background: var(--dsw-alias-bg-layer-1, rgba(255,255,255,0.1));
  color: var(--dsw-alias-label-primary, inherit);
  border-color: var(--dsw-alias-border-l2, rgba(128,128,128,0.25));
  font-weight: 500;
}
.dws-pill-dot {
  width: 5px;
  height: 5px;
  border-radius: 5px;
}

.dws-new-bar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.2));
  background: var(--dsw-alias-bg-module-platform, rgba(128,128,128,0.06));
}
.dws-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 9px;
  border-radius: 7px;
  border: 0.5px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.35));
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12.5px;
  outline: none;
}
.dws-btn-sm {
  height: 26px;
  padding: 0 10px;
  border-radius: 6px;
  border: 0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.25));
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.dws-btn-sm:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12));
}
.dws-btn-sm-primary {
  background: var(--dsw-alias-label-primary, #111);
  color: var(--dsw-alias-bg-layer-1, #fff);
  border-color: transparent;
}

.dws-banner {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 12px;
  font-size: 12px;
  line-height: 17px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.2));
  flex-wrap: wrap;
}
.dws-banner-conflict {
  background: rgba(245, 158, 11, 0.12);
  color: var(--dsw-alias-label-primary, inherit);
}
.dws-banner-ai {
  background: rgba(34, 197, 94, 0.1);
  color: var(--dsw-alias-label-primary, inherit);
}
.dws-banner-error {
  background: rgba(239, 68, 68, 0.12);
  color: var(--dsw-alias-label-danger, #ef4444);
}
.dws-banner-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.dws-diff-box {
  flex: none;
  max-height: 220px;
  overflow: auto;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.22));
  background: var(--dsw-alias-bg-module-platform, rgba(128,128,128,0.06));
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.55;
}
.dws-diff-head {
  position: sticky;
  top: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 5px 12px;
  background: var(--dsw-alias-bg-layer-1, rgba(30,30,30,0.92));
  border-bottom: 0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.2));
  font-family: inherit;
  font-size: 11.5px;
  color: var(--dsw-alias-label-secondary, #8e8e93);
}
.dws-diff-lines {
  padding: 6px 0;
}
.dws-diff-line {
  padding: 0 12px;
  white-space: pre-wrap;
  word-break: break-word;
}
.dws-diff-add { background: rgba(34, 197, 94, 0.14); }
.dws-diff-del { background: rgba(239, 68, 68, 0.14); }
.dws-diff-hunk { color: #60a5fa; opacity: 0.9; padding-top: 3px; }

.dws-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  overflow: hidden;
  position: relative;
}
.dws-toc {
  flex: none;
  width: 210px;
  max-width: 42%;
  border-right: 0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.2));
  overflow-y: auto;
  padding: 8px 6px;
  background: var(--dsw-alias-bg-module-platform, rgba(128,128,128,0.03));
}
.dws-toc-title {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.03em;
  color: var(--dsw-alias-label-tertiary, #8e8e93);
  padding: 2px 8px 6px;
}
.dws-toc-item {
  display: block;
  width: 100%;
  text-align: left;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #8e8e93);
  font: inherit;
  font-size: 12px;
  line-height: 17px;
  padding: 4px 8px;
  border-radius: 6px;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dws-toc-item:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12));
  color: var(--dsw-alias-label-primary, inherit);
}

.dws-editor-wrap {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.dws-textarea {
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-height: 0;
  border: 0;
  outline: none;
  resize: none;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", sans-serif;
  line-height: 1.85;
  letter-spacing: 0.01em;
  padding: 20px clamp(16px, 5%, 48px) 48px;
  overflow-y: auto;
  tab-size: 2;
}
.dws-textarea::placeholder {
  color: var(--dsw-alias-label-tertiary, #8e8e93);
}

.dws-preview {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 20px clamp(16px, 5%, 48px) 56px;
  line-height: 1.9;
  cursor: text;
}
.dws-preview-inner,
.dws-rendered-editor {
  max-width: 740px;
  margin: 0 auto;
  min-height: 100%;
  outline: none;
  position: relative;
  word-break: break-word;
  overflow-wrap: break-word;
  caret-color: var(--dsw-alias-label-primary, currentColor);
}
.dws-rendered-editor[data-empty="true"]::before {
  content: attr(data-placeholder);
  position: absolute;
  top: 0;
  left: 0;
  color: var(--dsw-alias-label-tertiary, #8e8e93);
  pointer-events: none;
}
.dws-preview h1 { font-size: 1.45em; font-weight: 700; margin: 0.4em 0 0.8em; line-height: 1.35; }
.dws-preview h2 { font-size: 1.22em; font-weight: 600; margin: 1.2em 0 0.6em; line-height: 1.4; }
.dws-preview h3 { font-size: 1.08em; font-weight: 600; margin: 1em 0 0.45em; }
.dws-preview h4, .dws-preview h5, .dws-preview h6 { font-size: 1em; font-weight: 600; margin: 0.8em 0 0.4em; }
.dws-preview p,
.dws-rendered-editor > div { margin: 0 0 0.9em; white-space: pre-wrap; min-height: 1.3em; }
.dws-preview hr { border: 0; border-top: 0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.28)); margin: 1.2em 0; }
.dws-preview blockquote {
  margin: 0.8em 0;
  padding: 4px 12px;
  border-left: 3px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.4));
  color: var(--dsw-alias-label-secondary, #8e8e93);
  white-space: pre-wrap;
}
.dws-preview blockquote p { margin: 0.2em 0; }
.dws-preview ul, .dws-preview ol { margin: 0.4em 0 0.9em; padding-left: 22px; }
.dws-preview ul ul, .dws-preview ol ul, .dws-preview ul ol, .dws-preview ol ol { margin: 0.2em 0; }
.dws-preview li { margin: 0.25em 0; white-space: pre-wrap; }
.dws-preview pre {
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-module-platform, rgba(128,128,128,0.1));
  overflow-x: auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.88em;
  line-height: 1.55;
  margin: 0.6em 0 0.9em;
  white-space: pre;
}
.dws-preview code {
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--dsw-alias-bg-module-platform, rgba(128,128,128,0.12));
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.9em;
}
.dws-preview pre code { padding: 0; background: transparent; font-size: inherit; }
.dws-preview table {
  border-collapse: collapse;
  width: 100%;
  margin: 0.8em 0 1em;
  font-size: 0.92em;
}
.dws-preview th, .dws-preview td {
  border: 0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.3));
  padding: 6px 10px;
  text-align: left;
  vertical-align: top;
}
.dws-preview th {
  font-weight: 600;
  background: var(--dsw-alias-bg-module-platform, rgba(128,128,128,0.08));
}
.dws-preview a {
  color: var(--dsw-alias-brand-primary, #3b82f6);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.dws-preview del { opacity: 0.65; }

.dws-footer {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 12px;
  border-top: 0.5px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.18));
  font-size: 11.5px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary, #8e8e93);
  background: var(--dsw-alias-bg-layer-1, transparent);
}
.dws-footer-left, .dws-footer-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dws-footer-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 240px;
}
.dws-sync-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  padding: 2px 6px;
  border-radius: 5px;
  cursor: pointer;
}
.dws-sync-pill:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.12));
  color: var(--dsw-alias-label-primary, inherit);
}
.dws-sync-dot {
  width: 6px;
  height: 6px;
  border-radius: 6px;
  flex: none;
}

.dws-empty {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 28px 20px;
  text-align: center;
  color: var(--dsw-alias-label-tertiary, #8e8e93);
  font-size: 13px;
  line-height: 1.6;
}
`

    function installStyle() {
      if (typeof document === 'undefined' || !document.head) return
      let el = document.getElementById(STYLE_ID)
      if (!el) {
        el = document.createElement('style')
        el.id = STYLE_ID
        document.head.appendChild(el)
      }
      el.textContent = CSS
    }

    // ── Inline crisp 16px SVG icons (zero cross-package dependency risk) ───
    function IconBookPen({ size = 16 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true,
      },
        h('path', {
          d: 'M3 2.75A1.25 1.25 0 0 1 4.25 1.5h5.2c.69 0 1.3.28 1.75.73V13.2a2.4 2.4 0 0 0-1.75-.7H4.25A1.25 1.25 0 0 0 3 13.75V2.75Z',
          stroke: 'currentColor', strokeWidth: '1.25', strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M3 13.25c0-.69.56-1.25 1.25-1.25h6.95',
          stroke: 'currentColor', strokeWidth: '1.25', strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M9.8 11.4 13.6 7.6a1.05 1.05 0 0 1 1.48 1.48l-3.8 3.8-1.98.5.5-1.98Z',
          fill: 'var(--dsw-alias-bg-layer-1, #1e1e1e)',
          stroke: 'currentColor', strokeWidth: '1.15', strokeLinejoin: 'round',
        }),
      )
    }

    function IconChevronLeft({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M9.8 3.5 5.3 8l4.5 4.5', stroke: 'currentColor', strokeWidth: '1.4', strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function IconChevronRight({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M6.2 3.5 10.7 8l-4.5 4.5', stroke: 'currentColor', strokeWidth: '1.4', strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function IconToc({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M3 4h10M3 8h7M3 12h9', stroke: 'currentColor', strokeWidth: '1.35', strokeLinecap: 'round' }))
    }

    function IconRefresh({ size = 14 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M13 8a5 5 0 1 1-1.35-3.42M13 3.2v2.4h-2.4', stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function IconPlus({ size = 13 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M8 3.2v9.6M3.2 8h9.6', stroke: 'currentColor', strokeWidth: '1.4', strokeLinecap: 'round' }))
    }

    // ── Local stats helper (instant word count while typing) ──────────────
    function countLocalWords(text) {
      const s = String(text ?? '')
      const cjk = (s.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length
      const latin = (s.match(/[A-Za-z0-9]+(?:['’_-][A-Za-z0-9]+)*/g) || []).length
      const lines = s === '' ? 0 : s.replace(/\r\n/g, '\n').split('\n').length
      return { words: cjk + latin, lines }
    }

    function extractLocalHeadings(text) {
      const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n')
      const out = []
      let inFence = false
      for (let i = 0; i < lines.length; i += 1) {
        const trimmed = lines[i].trim()
        if (trimmed.startsWith('```')) { inFence = !inFence; continue }
        if (inFence || !trimmed) continue
        const m1 = trimmed.match(/^(#{1,4})\s+(.+?)\s*#*$/)
        if (m1) { out.push({ line: i + 1, level: m1[1].length, title: m1[2].trim() }); continue }
        const m2 = trimmed.match(/^【([^】]{2,48})】/)
        if (m2) { out.push({ line: i + 1, level: 3, title: m2[1].trim() }); continue }
        const m3 = trimmed.match(/^[-*]\s+(第[零〇一二两兩三四五六七八九十百千万\d]+[卷篇部][^\n]{0,40})/)
        if (m3) { out.push({ line: i + 1, level: 3, title: m3[1].replace(/（[^）]*$/, '').trim() }); continue }
        const m4 = trimmed.match(/^[-*]\s+(第\s*[零〇一二两兩三四五六七八九十百千万\d]+\s*章[：:\s][^（(\n]{1,36})/)
        if (m4) { out.push({ line: i + 1, level: 4, title: m4[1].trim() }) }
      }
      return out.slice(0, 300)
    }

    // ── Zero-dependency Markdown <-> Editable DOM engine ──────────────────
    const LIST_ITEM_RE = /^([ \t]*)([-*+]|\d+\.)\s+(.*)$/

    function escapeHtml(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
    }

    function measureIndent(ws) {
      let n = 0
      for (const ch of ws) n += ch === '\t' ? 2 : 1
      return n
    }

    function parseListBlock(rawLines, startIndex) {
      const firstMatch = rawLines[startIndex].match(LIST_ITEM_RE)
      const baseIndent = measureIndent(firstMatch[1])
      const ordered = /^\d+\./.test(firstMatch[2])
      const items = []
      let i = startIndex

      while (i < rawLines.length) {
        const line = rawLines[i]
        if (!line.trim()) break
        const m = line.match(LIST_ITEM_RE)
        if (!m) break
        const indent = measureIndent(m[1])
        const itemOrdered = /^\d+\./.test(m[2])
        if (indent !== baseIndent || itemOrdered !== ordered) break

        const itemStart = i
        const itemStartLine = i + 1
        const textLines = [m[3]]
        const children = []
        i += 1

        while (i < rawLines.length) {
          const sub = rawLines[i]
          const subTrimmed = sub.trim()
          if (!subTrimmed) break

          const subMatch = sub.match(LIST_ITEM_RE)
          if (subMatch) {
            const subIndent = measureIndent(subMatch[1])
            if (subIndent > baseIndent) {
              const nested = parseListBlock(rawLines, i)
              children.push(nested.list)
              i = nested.nextIndex
              continue
            }
            break
          }

          const subIndent = measureIndent(sub.match(/^([ \t]*)/)[1])
          if (subIndent > baseIndent && !/^(#{1,6}\s+|```|~~~|>)/.test(subTrimmed)) {
            textLines.push(subTrimmed)
            i += 1
            continue
          }
          break
        }

        items.push({
          lines: textLines,
          children,
          raw: rawLines.slice(itemStart, i).join('\n'),
          startLine: itemStartLine,
        })
      }

      return {
        list: { ordered, items },
        nextIndex: i,
      }
    }

    function parseMarkdownBlocks(md) {
      const normalized = String(md ?? '').replace(/\r\n/g, '\n')
      if (!normalized) return { blocks: [], trailingNewline: false }

      const trailingNewline = normalized.endsWith('\n')
      const trailingDouble = /\n\n+$/.test(normalized)
      const rawLines = normalized.split('\n')
      if (trailingNewline) rawLines.pop()

      const blocks = []
      let i = 0
      let pendingBlank = 0

      const nextGap = () => {
        if (blocks.length === 0) return 0
        return pendingBlank > 0 ? pendingBlank + 1 : 1
      }

      while (i < rawLines.length) {
        const line = rawLines[i]
        const trimmed = line.trim()
        if (!trimmed) {
          pendingBlank += 1
          i += 1
          continue
        }

        const gapBefore = nextGap()
        pendingBlank = 0
        const startLine = i + 1

        const fenceMatch = trimmed.match(/^(`{3,}|~{3,})(.*)$/)
        if (fenceMatch) {
          const fenceChar = fenceMatch[1][0]
          const fenceLen = fenceMatch[1].length
          const lang = fenceMatch[2].trim()
          const start = i
          const codeLines = []
          i += 1
          while (i < rawLines.length) {
            const closeMatch = rawLines[i].trim().match(/^(`{3,}|~{3,})\s*$/)
            if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
              i += 1
              break
            }
            codeLines.push(rawLines[i])
            i += 1
          }
          blocks.push({
            type: 'code',
            lang,
            code: codeLines.join('\n'),
            raw: rawLines.slice(start, i).join('\n'),
            startLine,
            gapBefore,
          })
          continue
        }

        if (/^(?:[-*_]\s*){3,}$/.test(trimmed) && !/^[-*+]\s+\S/.test(trimmed)) {
          blocks.push({ type: 'hr', raw: line, startLine, gapBefore })
          i += 1
          continue
        }

        const hMatch = trimmed.match(/^(#{1,6})\s+(.*?)\s*#*$/)
        if (hMatch) {
          blocks.push({
            type: 'heading',
            level: hMatch[1].length,
            text: hMatch[2].trim(),
            raw: line,
            startLine,
            gapBefore,
          })
          i += 1
          continue
        }

        if (/^>/.test(trimmed)) {
          const start = i
          const qLines = []
          while (i < rawLines.length && /^>/.test(rawLines[i].trim())) {
            qLines.push(rawLines[i].trim().replace(/^>\s?/, ''))
            i += 1
          }
          blocks.push({
            type: 'blockquote',
            text: qLines.join('\n'),
            raw: rawLines.slice(start, i).join('\n'),
            startLine,
            gapBefore,
          })
          continue
        }

        if (
          line.includes('|') &&
          i + 1 < rawLines.length &&
          /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(rawLines[i + 1])
        ) {
          const start = i
          const parseRow = (rowLine) => {
            let s = rowLine.trim()
            if (s.startsWith('|')) s = s.slice(1)
            if (s.endsWith('|')) s = s.slice(0, -1)
            return s.split('|').map((c) => c.trim())
          }
          const headers = parseRow(rawLines[i])
          i += 2
          const rows = []
          while (i < rawLines.length && rawLines[i].trim() !== '' && rawLines[i].includes('|')) {
            rows.push(parseRow(rawLines[i]))
            i += 1
          }
          blocks.push({
            type: 'table',
            headers,
            rows,
            raw: rawLines.slice(start, i).join('\n'),
            startLine,
            gapBefore,
          })
          continue
        }

        if (LIST_ITEM_RE.test(line)) {
          const { list, nextIndex } = parseListBlock(rawLines, i)
          blocks.push({
            type: 'list',
            ordered: list.ordered,
            items: list.items,
            raw: rawLines.slice(i, nextIndex).join('\n'),
            startLine,
            gapBefore,
          })
          i = nextIndex
          continue
        }

        const start = i
        const pLines = [line]
        i += 1
        while (i < rawLines.length) {
          const next = rawLines[i]
          const nextTrimmed = next.trim()
          if (!nextTrimmed) break
          if (
            /^(`{3,}|~{3,})/.test(nextTrimmed) ||
            /^(#{1,6})\s+/.test(nextTrimmed) ||
            /^>/.test(nextTrimmed) ||
            (/^(?:[-*_]\s*){3,}$/.test(nextTrimmed) && !/^[-*+]\s+\S/.test(nextTrimmed)) ||
            LIST_ITEM_RE.test(next)
          ) {
            break
          }
          pLines.push(next)
          i += 1
        }
        blocks.push({
          type: 'paragraph',
          text: pLines.join('\n'),
          raw: rawLines.slice(start, i).join('\n'),
          startLine,
          gapBefore,
        })
      }

      if (trailingDouble && blocks.length > 0) {
        blocks.push({
          type: 'paragraph',
          text: '',
          raw: '',
          startLine: rawLines.length + 1,
          gapBefore: 2,
        })
      }

      return { blocks, trailingNewline: trailingNewline && !trailingDouble }
    }

    function renderInlineHtml(text) {
      const s = String(text ?? '')
      const tokenRe = /(`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|\*\*[^*\n]+(?:\*(?!\*)[^*\n]*)*\*\*|~~[^~\n]+~~|(?<!\*)\*(?:[^*\s][^*\n]*?[^*\s]|[^*\s])\*(?!\*))/g
      let out = ''
      let last = 0
      let m
      while ((m = tokenRe.exec(s)) !== null) {
        if (m.index > last) out += escapeHtml(s.slice(last, m.index))
        const raw = m[0]
        if (raw.startsWith('`')) {
          out += `<code>${escapeHtml(raw.slice(1, -1))}</code>`
        } else if (raw.startsWith('[')) {
          const lm = raw.match(/^\[([^\]\n]+)\]\(([^)\s]+)\)$/)
          if (lm) {
            const href = escapeHtml(lm[2])
            out += `<a href="${href}" data-md-href="${href}">${renderInlineHtml(lm[1])}</a>`
          } else {
            out += escapeHtml(raw)
          }
        } else if (raw.startsWith('**')) {
          out += `<strong>${renderInlineHtml(raw.slice(2, -2))}</strong>`
        } else if (raw.startsWith('~~')) {
          out += `<del>${renderInlineHtml(raw.slice(2, -2))}</del>`
        } else if (raw.startsWith('*')) {
          out += `<em>${renderInlineHtml(raw.slice(1, -1))}</em>`
        } else {
          out += escapeHtml(raw)
        }
        last = m.index + raw.length
      }
      if (last < s.length) out += escapeHtml(s.slice(last))
      return out.replace(/\n/g, '<br>')
    }

    function renderListHtml(list, startLine) {
      const tag = list.ordered ? 'ol' : 'ul'
      const lineAttr = startLine ? ` data-line="${startLine}"` : ''
      const itemsHtml = list.items.map((item) => {
        const inline = item.lines.length > 0 ? renderInlineHtml(item.lines.join('\n')) : '<br>'
        const nested = (item.children || []).map((child) => renderListHtml(child, null)).join('')
        return `<li data-line="${item.startLine}">${inline}${nested}</li>`
      }).join('')
      return `<${tag}${lineAttr}>${itemsHtml}</${tag}>`
    }

    function blocksToHtml(blocks) {
      if (!blocks || blocks.length === 0) return '<p><br></p>'
      return blocks.map((b) => {
        if (b.type === 'heading') {
          const inner = b.text ? renderInlineHtml(b.text) : '<br>'
          return `<h${b.level} data-line="${b.startLine}">${inner}</h${b.level}>`
        }
        if (b.type === 'hr') {
          return `<hr data-line="${b.startLine}">`
        }
        if (b.type === 'blockquote') {
          const inner = b.text ? renderInlineHtml(b.text) : '<br>'
          return `<blockquote data-line="${b.startLine}">${inner}</blockquote>`
        }
        if (b.type === 'code') {
          return `<pre data-line="${b.startLine}" data-lang="${escapeHtml(b.lang)}"><code>${escapeHtml(b.code)}</code></pre>`
        }
        if (b.type === 'table') {
          const ths = b.headers.map((c) => `<th>${renderInlineHtml(c)}</th>`).join('')
          const trs = b.rows.map((r) => `<tr>${r.map((c) => `<td>${renderInlineHtml(c)}</td>`).join('')}</tr>`).join('')
          return `<table data-line="${b.startLine}"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`
        }
        if (b.type === 'list') {
          return renderListHtml(b, b.startLine)
        }
        const inner = b.text ? renderInlineHtml(b.text) : '<br>'
        return `<p data-line="${b.startLine}">${inner}</p>`
      }).join('')
    }

    function getElTag(node) {
      return node && node.nodeType === 1 ? String(node.tagName || '').toUpperCase() : ''
    }

    function getElData(el, key, attr) {
      if (!el) return undefined
      if (el.dataset && el.dataset[key] !== undefined) return el.dataset[key]
      return typeof el.getAttribute === 'function' ? el.getAttribute(attr) ?? undefined : undefined
    }

    function setElData(el, key, attr, val) {
      if (!el) return
      if (el.dataset) el.dataset[key] = String(val)
      else if (typeof el.setAttribute === 'function') el.setAttribute(attr, String(val))
    }

    function clearElBaseline(el) {
      if (!el) return
      if (el.dataset) {
        delete el.dataset.mdRaw
        delete el.dataset.mdClean
        delete el.dataset.mdGap
        delete el.dataset.mdId
        delete el.dataset.mdIndex
      } else if (typeof el.removeAttribute === 'function') {
        el.removeAttribute('data-md-raw')
        el.removeAttribute('data-md-clean')
        el.removeAttribute('data-md-gap')
        el.removeAttribute('data-md-id')
        el.removeAttribute('data-md-index')
      }
    }

    function wrapMarkerPreservingSpaces(text, marker) {
      if (!text) return ''
      const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/)
      if (!m || !m[2]) return text
      return `${m[1]}${marker}${m[2]}${marker}${m[3]}`
    }

    function serializeInlineNode(node) {
      if (!node) return ''
      if (node.nodeType === 3) {
        return String(node.nodeValue ?? '').replace(/\u00a0/g, ' ').replace(/\u200b/g, '')
      }
      if (node.nodeType !== 1) return ''
      const tag = getElTag(node)
      if (tag === 'BR') return '\n'
      if (tag === 'STRONG' || tag === 'B') return wrapMarkerPreservingSpaces(serializeInlineChildren(node), '**')
      if (tag === 'EM' || tag === 'I') return wrapMarkerPreservingSpaces(serializeInlineChildren(node), '*')
      if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') return wrapMarkerPreservingSpaces(serializeInlineChildren(node), '~~')
      if (tag === 'CODE') {
        const raw = extractInlinePlainText(node)
        if (!raw) return ''
        const tick = raw.includes('`') ? '``' : '`'
        return `${tick}${raw}${tick}`
      }
      if (tag === 'A') {
        const href = getElData(node, 'mdHref', 'data-md-href') || node.getAttribute?.('href') || ''
        const label = serializeInlineChildren(node)
        return href ? `[${label}](${href})` : label
      }
      return serializeInlineChildren(node)
    }

    function extractInlinePlainText(node) {
      if (!node) return ''
      if (node.nodeType === 3) return String(node.nodeValue ?? '').replace(/\u00a0/g, ' ').replace(/\u200b/g, '')
      if (node.nodeType !== 1) return ''
      if (getElTag(node) === 'BR') return '\n'
      const kids = node.childNodes || []
      let out = ''
      for (let i = 0; i < kids.length; i += 1) out += extractInlinePlainText(kids[i])
      return out
    }

    function serializeInlineChildren(el, skipTags) {
      const kids = el.childNodes || []
      const relevant = []
      for (let i = 0; i < kids.length; i += 1) {
        const c = kids[i]
        if (skipTags && c.nodeType === 1 && skipTags.has(getElTag(c))) continue
        relevant.push(c)
      }
      let res = ''
      for (let i = 0; i < relevant.length; i += 1) {
        res += serializeInlineNode(relevant[i])
      }
      const last = relevant.length > 0 ? relevant[relevant.length - 1] : null
      if (last && getElTag(last) === 'BR' && res.endsWith('\n')) {
        res = res.slice(0, -1)
      }
      return res
    }

    function serializePreText(el) {
      const target = (() => {
        const kids = el.childNodes || []
        for (let i = 0; i < kids.length; i += 1) {
          if (getElTag(kids[i]) === 'CODE') return kids[i]
        }
        return el
      })()
      let raw = extractInlinePlainText(target)
      const kids = target.childNodes || []
      const last = kids.length > 0 ? kids[kids.length - 1] : null
      if (last && getElTag(last) === 'BR' && raw.endsWith('\n')) {
        raw = raw.slice(0, -1)
      }
      return raw
    }

    function serializeListItemFresh(li, depth, indexInList, ordered, seenIds) {
      const indent = '  '.repeat(depth)
      const marker = ordered ? `${indexInList + 1}. ` : '- '
      const contIndent = '  '.repeat(depth + 1)
      const skip = new Set(['UL', 'OL'])
      const inlineText = serializeInlineChildren(li, skip)
      const textLines = inlineText.split('\n')
      let out = `${indent}${marker}${textLines[0] ?? ''}`
      for (let i = 1; i < textLines.length; i += 1) {
        out += `\n${contIndent}${textLines[i]}`
      }
      const kids = li.childNodes || []
      for (let i = 0; i < kids.length; i += 1) {
        const tag = getElTag(kids[i])
        if (tag === 'UL' || tag === 'OL') {
          const nested = serializeListElement(kids[i], depth + 1, seenIds ?? null)
          if (nested) out += `\n${nested}`
        }
      }
      return out
    }

    function serializeListElement(listEl, depth, seenIds) {
      const ordered = getElTag(listEl) === 'OL'
      const kids = listEl.childNodes || []
      const lines = []
      let idx = 0
      for (let i = 0; i < kids.length; i += 1) {
        const child = kids[i]
        if (getElTag(child) !== 'LI') continue
        const fresh = serializeListItemFresh(child, depth, idx, ordered, seenIds)
        const raw = getElData(child, 'mdRaw', 'data-md-raw')
        const clean = getElData(child, 'mdClean', 'data-md-clean')
        const origIdx = getElData(child, 'mdIndex', 'data-md-index')
        const liId = getElData(child, 'mdId', 'data-md-id')
        const idFresh = !seenIds || !liId || !seenIds.has(liId)
        if (seenIds && liId) seenIds.add(liId)
        const indexMatches = !ordered || origIdx === String(idx)
        if (idFresh && raw !== undefined && clean !== undefined && fresh === clean && indexMatches) {
          lines.push(raw)
        } else {
          lines.push(fresh)
        }
        idx += 1
      }
      return lines.join('\n')
    }

    function serializeBlockquoteFresh(el) {
      const kids = el.childNodes || []
      const hasBlocks = Array.from(kids).some((c) => {
        const t = getElTag(c)
        return t === 'P' || t === 'DIV'
      })
      let rawText
      if (hasBlocks) {
        const segs = []
        for (let i = 0; i < kids.length; i += 1) {
          const t = getElTag(kids[i])
          if (t === 'P' || t === 'DIV') segs.push(serializeInlineChildren(kids[i]))
          else if (kids[i].nodeType === 3) {
            const v = serializeInlineNode(kids[i])
            if (v) segs.push(v)
          }
        }
        rawText = segs.join('\n')
      } else {
        rawText = serializeInlineChildren(el)
      }
      return rawText.split('\n').map((l) => (l === '' ? '>' : `> ${l}`)).join('\n')
    }

    function serializeTableFresh(el) {
      const rows = []
      const collectRows = (container) => {
        const kids = container.childNodes || []
        for (let i = 0; i < kids.length; i += 1) {
          const tag = getElTag(kids[i])
          if (tag === 'TR') rows.push(kids[i])
          else if (tag === 'THEAD' || tag === 'TBODY') collectRows(kids[i])
        }
      }
      collectRows(el)
      if (rows.length === 0) return ''
      const rowCells = rows.map((tr) => {
        const cells = []
        const kids = tr.childNodes || []
        for (let i = 0; i < kids.length; i += 1) {
          const t = getElTag(kids[i])
          if (t === 'TH' || t === 'TD') {
            cells.push(serializeInlineChildren(kids[i]).replace(/\|/g, '\\|').replace(/\n/g, ' ').trim())
          }
        }
        return cells
      })
      const header = rowCells[0] || []
      if (header.length === 0) return ''
      const sep = header.map(() => '---')
      const out = [
        `| ${header.join(' | ')} |`,
        `| ${sep.join(' | ')} |`,
      ]
      for (let i = 1; i < rowCells.length; i += 1) {
        const r = rowCells[i]
        while (r.length < header.length) r.push('')
        out.push(`| ${r.slice(0, header.length).join(' | ')} |`)
      }
      return out.join('\n')
    }

    function serializeBlockFresh(el, seenIds) {
      const tag = getElTag(el)
      if (/^H[1-6]$/.test(tag)) {
        const level = Number(tag[1])
        return `${'#'.repeat(level)} ${serializeInlineChildren(el)}`
      }
      if (tag === 'HR') return '---'
      if (tag === 'BLOCKQUOTE') return serializeBlockquoteFresh(el)
      if (tag === 'PRE') {
        const lang = getElData(el, 'lang', 'data-lang') || ''
        const code = serializePreText(el)
        const fence = code.includes('```') ? '~~~~' : '```'
        return `${fence}${lang}\n${code}\n${fence}`
      }
      if (tag === 'TABLE') return serializeTableFresh(el)
      if (tag === 'UL' || tag === 'OL') return serializeListElement(el, 0, seenIds)
      return serializeInlineChildren(el)
    }

    const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR', 'BLOCKQUOTE', 'PRE', 'UL', 'OL', 'TABLE'])

    function collectTopLevelNodes(container, out) {
      const kids = container.childNodes || []
      let inlineBuf = []
      const flushInline = () => {
        if (inlineBuf.length === 0) return
        let txt = ''
        for (const n of inlineBuf) txt += serializeInlineNode(n)
        const last = inlineBuf[inlineBuf.length - 1]
        if (getElTag(last) === 'BR' && txt.endsWith('\n')) txt = txt.slice(0, -1)
        inlineBuf = []
        if (txt !== '') out.push({ kind: 'inline', text: txt })
      }
      for (let i = 0; i < kids.length; i += 1) {
        const node = kids[i]
        const tag = getElTag(node)
        if (tag === 'DIV') {
          const hasInnerBlocks = Array.from(node.childNodes || []).some((c) => BLOCK_TAGS.has(getElTag(c)))
          if (hasInnerBlocks) {
            flushInline()
            collectTopLevelNodes(node, out)
          } else {
            flushInline()
            out.push({ kind: 'element', el: node })
          }
          continue
        }
        if (BLOCK_TAGS.has(tag)) {
          flushInline()
          out.push({ kind: 'element', el: node })
        } else {
          inlineBuf.push(node)
        }
      }
      flushInline()
    }

    function serializeDomElement(rootEl) {
      const items = []
      collectTopLevelNodes(rootEl, items)
      if (items.length === 0) return ''

      const seenIds = new Set()
      const parts = []
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i]
        if (item.kind === 'inline') {
          parts.push({ text: item.text, gap: 2 })
          continue
        }
        const el = item.el
        const id = getElData(el, 'mdId', 'data-md-id')
        const isUniqueId = !id || !seenIds.has(id)
        if (id) seenIds.add(id)

        const raw = getElData(el, 'mdRaw', 'data-md-raw')
        const clean = getElData(el, 'mdClean', 'data-md-clean')
        const gapRaw = getElData(el, 'mdGap', 'data-md-gap')
        const tag = getElTag(el)

        let text
        if (tag === 'UL' || tag === 'OL') {
          const freshWithPreservedChildren = serializeBlockFresh(el, seenIds)
          if (isUniqueId && raw !== undefined && clean !== undefined && freshWithPreservedChildren === clean) {
            text = raw
          } else {
            text = freshWithPreservedChildren
          }
        } else {
          const fresh = serializeBlockFresh(el, seenIds)
          if (isUniqueId && raw !== undefined && clean !== undefined && fresh === clean) {
            text = raw
          } else {
            text = fresh
          }
        }
        const gap = isUniqueId && gapRaw ? Math.max(1, Number(gapRaw) || 2) : 2
        parts.push({ text, gap })
      }

      if (parts.length === 1 && parts[0].text === '') {
        return ''
      }

      let out = parts[0].text
      for (let i = 1; i < parts.length; i += 1) {
        out += '\n'.repeat(parts[i].gap) + parts[i].text
      }
      const trailingNl = getElData(rootEl, 'mdTrailingNl', 'data-md-trailing-nl') === '1'
      if (trailingNl && out !== '' && !out.endsWith('\n')) {
        out += '\n'
      }
      return out
    }

    let mdBlockSeq = 0
    function stampListBaselines(listData, listEl, depth) {
      const ordered = listData.ordered
      const liEls = Array.from(listEl.childNodes || []).filter((c) => getElTag(c) === 'LI')
      for (let i = 0; i < listData.items.length && i < liEls.length; i += 1) {
        const item = listData.items[i]
        const li = liEls[i]
        setElData(li, 'mdRaw', 'data-md-raw', item.raw)
        setElData(li, 'mdIndex', 'data-md-index', String(i))
        setElData(li, 'mdId', 'data-md-id', `li-${++mdBlockSeq}`)
        const nestedEls = Array.from(li.childNodes || []).filter((c) => {
          const t = getElTag(c)
          return t === 'UL' || t === 'OL'
        })
        for (let j = 0; j < (item.children || []).length && j < nestedEls.length; j += 1) {
          stampListBaselines(item.children[j], nestedEls[j], depth + 1)
        }
        setElData(li, 'mdClean', 'data-md-clean', serializeListItemFresh(li, depth, i, ordered))
      }
    }

    function applyMarkdownToDom(editorEl, md) {
      const { blocks, trailingNewline } = parseMarkdownBlocks(md)
      editorEl.innerHTML = blocksToHtml(blocks)
      setElData(editorEl, 'mdTrailingNl', 'data-md-trailing-nl', trailingNewline ? '1' : '0')
      setElData(editorEl, 'empty', 'data-empty', blocks.length === 0 ? 'true' : 'false')
      const children = Array.from(editorEl.children || [])
      for (let i = 0; i < blocks.length && i < children.length; i += 1) {
        const b = blocks[i]
        const el = children[i]
        if (b.gapBefore > 0) setElData(el, 'mdGap', 'data-md-gap', String(b.gapBefore))
        setElData(el, 'mdRaw', 'data-md-raw', b.raw)
        setElData(el, 'mdId', 'data-md-id', `b-${++mdBlockSeq}`)
        if (b.type === 'list') {
          stampListBaselines(b, el, 0)
          setElData(el, 'mdClean', 'data-md-clean', serializeListElement(el, 0, null))
        } else {
          setElData(el, 'mdClean', 'data-md-clean', serializeBlockFresh(el, null))
        }
      }
    }

    function isDomEmpty(el) {
      if (!el) return true
      if (el.querySelector && el.querySelector('hr,pre,ul,ol,table')) return false
      return String(el.textContent ?? '').replace(/\u200b/g, '').length === 0
    }

    function focusRenderedEditorAtEnd(el) {
      if (!el) return
      el.focus()
      try {
        const sel = window.getSelection()
        if (!sel) return
        const range = document.createRange()
        range.selectNodeContents(el)
        range.collapse(false)
        sel.removeAllRanges()
        sel.addRange(range)
      } catch {
        // ignore selection failures in minimal environments
      }
    }

    function findDirectBlockOf(root, node) {
      let cur = node && node.nodeType === 1 ? node : node?.parentElement
      while (cur && cur !== root) {
        if (cur.parentElement === root) return cur
        cur = cur.parentElement
      }
      return null
    }

    function RenderedMarkdownEditor({ fileKey, value, editorRef, scrollRef, actionsRef, onChange }) {
      const lastSerializedRef = React.useRef(null)
      const lastFileKeyRef = React.useRef(null)
      const composingRef = React.useRef(false)

      const syncFromDom = () => {
        const el = editorRef.current
        if (!el) return null
        setElData(el, 'empty', 'data-empty', isDomEmpty(el) ? 'true' : 'false')
        const nextMd = serializeDomElement(el)
        lastSerializedRef.current = nextMd
        onChange(nextMd)
        return nextMd
      }

      if (actionsRef) {
        actionsRef.current = {
          flush: () => {
            if (composingRef.current) return null
            return syncFromDom()
          },
          focusEnd: () => focusRenderedEditorAtEnd(editorRef.current),
        }
      }

      React.useEffect(() => {
        const el = editorRef.current
        if (!el) return
        const fileChanged = fileKey !== lastFileKeyRef.current
        if (!fileChanged && value === lastSerializedRef.current) return
        lastFileKeyRef.current = fileKey
        lastSerializedRef.current = value
        applyMarkdownToDom(el, value)
        if (fileChanged && scrollRef?.current) {
          scrollRef.current.scrollTop = 0
        }
      }, [fileKey, value, editorRef, scrollRef])

      function tryBlockShortcut(el) {
        const sel = window.getSelection()
        if (!sel || !sel.isCollapsed || sel.rangeCount === 0) return false
        const range = sel.getRangeAt(0)
        const block = findDirectBlockOf(el, range.startContainer)
        if (!block) return false
        const tag = getElTag(block)
        if (tag !== 'P' && tag !== 'DIV') return false

        const preRange = document.createRange()
        preRange.setStart(block, 0)
        preRange.setEnd(range.startContainer, range.startOffset)
        const prefix = preRange.toString().replace(/\u00a0/g, ' ')

        let action = null
        let arg = null
        const hm = prefix.match(/^(#{1,4}) $/)
        if (hm) { action = 'formatBlock'; arg = `h${hm[1].length}` }
        else if (prefix === '- ' || prefix === '* ') { action = 'insertUnorderedList' }
        else if (prefix === '1. ') { action = 'insertOrderedList' }
        else if (prefix === '> ') { action = 'formatBlock'; arg = 'blockquote' }
        if (!action) return false

        sel.removeAllRanges()
        sel.addRange(preRange)
        document.execCommand('delete')
        if (action === 'formatBlock') document.execCommand('formatBlock', false, arg)
        else document.execCommand(action)
        clearElBaseline(findDirectBlockOf(el, sel.anchorNode))
        return true
      }

      function onInput(e) {
        const el = editorRef.current
        if (!el) return
        setElData(el, 'empty', 'data-empty', isDomEmpty(el) ? 'true' : 'false')
        if (composingRef.current || e.nativeEvent?.isComposing) return
        if (e.nativeEvent?.inputType === 'insertText' && e.nativeEvent?.data === ' ') {
          if (tryBlockShortcut(el)) {
            syncFromDom()
            return
          }
        }
        syncFromDom()
      }

      function onKeyDown(e) {
        if (composingRef.current || e.nativeEvent?.isComposing) return
        const el = editorRef.current
        if (!el) return

        if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
          const k = e.key.toLowerCase()
          if (k === 'b') {
            e.preventDefault()
            document.execCommand('bold')
            syncFromDom()
            return
          }
          if (k === 'i') {
            e.preventDefault()
            document.execCommand('italic')
            syncFromDom()
            return
          }
        }

        if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) {
          const sel = window.getSelection()
          const anchor = sel?.anchorNode
          const li = anchor && (anchor.nodeType === 1 ? anchor : anchor.parentElement)?.closest?.('li')
          if (li && el.contains(li)) {
            e.preventDefault()
            document.execCommand(e.shiftKey ? 'outdent' : 'indent')
            syncFromDom()
          } else if (!e.shiftKey) {
            e.preventDefault()
            document.execCommand('insertText', false, '  ')
            syncFromDom()
          }
          return
        }

        if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
          const sel = window.getSelection()
          if (!sel || !sel.isCollapsed || sel.rangeCount === 0) return
          const range = sel.getRangeAt(0)
          const block = findDirectBlockOf(el, range.startContainer)
          if (!block) return
          const tag = getElTag(block)
          if ((tag === 'P' || tag === 'DIV') && /^(?:---|\*\*\*|___)$/.test((block.textContent || '').trim())) {
            e.preventDefault()
            const r = document.createRange()
            r.selectNodeContents(block)
            sel.removeAllRanges()
            sel.addRange(r)
            document.execCommand('insertHTML', false, '<hr><p><br></p>')
            syncFromDom()
            return
          }
          if (/^H[1-6]$/.test(tag)) {
            const postRange = document.createRange()
            postRange.setStart(range.endContainer, range.endOffset)
            postRange.setEnd(block, block.childNodes.length)
            if (postRange.toString().length === 0) {
              e.preventDefault()
              document.execCommand('insertParagraph')
              document.execCommand('formatBlock', false, 'p')
              syncFromDom()
            }
          }
          return
        }

        if (e.key === 'Backspace' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
          const sel = window.getSelection()
          if (!sel || !sel.isCollapsed || sel.rangeCount === 0) return
          const range = sel.getRangeAt(0)
          const block = findDirectBlockOf(el, range.startContainer)
          if (!block) return
          const tag = getElTag(block)
          if (/^H[1-6]$/.test(tag) || tag === 'BLOCKQUOTE') {
            const preRange = document.createRange()
            preRange.setStart(block, 0)
            preRange.setEnd(range.startContainer, range.startOffset)
            if (preRange.toString().length === 0) {
              e.preventDefault()
              document.execCommand('formatBlock', false, 'p')
              clearElBaseline(findDirectBlockOf(el, sel.anchorNode))
              syncFromDom()
            }
          }
        }
      }

      function onPaste(e) {
        const text = e.clipboardData?.getData('text/plain')
        if (typeof text !== 'string') return
        e.preventDefault()
        if (!text) return
        const el = editorRef.current
        const sel = window.getSelection()
        const anchor = sel?.anchorNode
        const inPre = anchor && (anchor.nodeType === 1 ? anchor : anchor.parentElement)?.closest?.('pre')
        if (inPre || !text.includes('\n')) {
          document.execCommand('insertText', false, text)
          syncFromDom()
          return
        }
        const { blocks } = parseMarkdownBlocks(text)
        if (blocks.length > 0) {
          document.execCommand('insertHTML', false, blocksToHtml(blocks))
          syncFromDom()
        } else {
          document.execCommand('insertText', false, text)
          syncFromDom()
        }
      }

      function onClick(e) {
        const anchor = e.target?.closest?.('a')
        if (anchor) {
          e.preventDefault()
          if (e.metaKey || e.ctrlKey) {
            const href = anchor.getAttribute('data-md-href') || anchor.getAttribute('href')
            if (href && /^https?:\/\//i.test(href)) {
              window.open(href, '_blank', 'noopener,noreferrer')
            }
          }
        }
      }

      return h('div', {
        ref: editorRef,
        className: 'dws-rendered-editor',
        contentEditable: true,
        suppressContentEditableWarning: true,
        spellCheck: false,
        role: 'textbox',
        'aria-multiline': true,
        'aria-label': '渲染模式直接编辑区',
        'data-placeholder': '直接在这里写作或修改，支持 # 标题、- 列表、⌘B 加粗、⌘S 保存…',
        onInput,
        onKeyDown,
        onPaste,
        onClick,
        onCompositionStart: () => { composingRef.current = true },
        onCompositionEnd: () => {
          composingRef.current = false
          syncFromDom()
        },
      })
    }

    function DiffViewer({ title, patch, onClose }) {
      const lines = String(patch ?? '').split('\n')
      return h('div', { className: 'dws-diff-box' },
        h('div', { className: 'dws-diff-head' },
          h('span', null, title),
          h('button', { type: 'button', className: 'dws-btn-sm', onClick: onClose }, '收起'),
        ),
        h('div', { className: 'dws-diff-lines' },
          lines.map((line, idx) => {
            let cls = 'dws-diff-line'
            if (line.startsWith('@@')) cls += ' dws-diff-hunk'
            else if (line.startsWith('+')) cls += ' dws-diff-add'
            else if (line.startsWith('-')) cls += ' dws-diff-del'
            return h('div', { key: idx, className: cls }, line || ' ')
          }),
        ),
      )
    }

    // ── Per-session shared reactive store (stable snapshots for useSyncExternalStore) ──
    const EMPTY_TREE = Object.freeze({ chapters: Object.freeze([]), outlines: Object.freeze([]), references: Object.freeze([]), chapterDir: '正文' })
    const EMPTY_PENDING = Object.freeze({ count: 0, batchId: 0, deliveredBatchId: 0, lastSyncedAt: null, files: Object.freeze([]) })
    const IDLE_SNAPSHOT = Object.freeze({
      status: 'idle',
      preset: null,
      allowedPresets: Object.freeze(['writing']),
      visible: false,
      cwd: null,
      revision: 0,
      tree: EMPTY_TREE,
      pendingSync: EMPTY_PENDING,
      externalChanges: Object.freeze([]),
      section: 'chapters',
      selectedRelPath: null,
      fileLoading: false,
      diskContent: '',
      diskHash: null,
      draftContent: '',
      dirty: false,
      saving: false,
      conflict: null,
      aiNotice: null,
      error: null,
      lastSavedAt: null,
    })

    function readPref(key, fallback) {
      try {
        const raw = window.localStorage.getItem(key)
        return raw === null ? fallback : JSON.parse(raw)
      } catch {
        return fallback
      }
    }
    function writePref(key, val) {
      try { window.localStorage.setItem(key, JSON.stringify(val)) } catch { /* ignore */ }
    }

    const sessionStores = new Map()
    let connectionRef = null

    async function callRpc(method, payload, signal) {
      if (!connectionRef?.rpc?.call) {
        throw new Error('RPC 连接暂不可用')
      }
      const res = await connectionRef.rpc.call(RPC_CHANNEL, method, payload, signal)
      if (!res || !res.ok) {
        throw new Error(res?.error?.message ?? '请求失败')
      }
      return res.value
    }

    function pickDefaultFile(tree, section, currentRelPath) {
      const list = tree?.[section] ?? []
      if (currentRelPath && list.some((f) => f.relPath === currentRelPath)) {
        return currentRelPath
      }
      if (section === 'chapters' && list.length > 0) {
        // Default to the latest chapter for active writing!
        return list[list.length - 1].relPath
      }
      return list[0]?.relPath ?? null
    }

    function storeOf(sessionId) {
      let store = sessionStores.get(sessionId)
      if (store) return store

      let snap = IDLE_SNAPSHOT
      const listeners = new Set()
      let panelRefCount = 0
      let timer = null
      let inFlightPoll = null
      let inFlightRead = null

      function emit(patch) {
        snap = Object.freeze({ ...snap, ...patch })
        for (const fn of listeners) fn()
      }

      function schedulePoll() {
        if (timer) { clearInterval(timer); timer = null }
        if (listeners.size === 0) return
        // Do not poll in non-writing modes when the studio panel is closed.
        if (panelRefCount === 0 && snap.status === 'ready' && snap.visible === false) return
        const interval = panelRefCount > 0 ? POLL_ACTIVE_MS : POLL_IDLE_MS
        timer = setInterval(() => { void poll() }, interval)
      }

      async function openFile(relPath, { silent = false } = {}) {
        if (!relPath) {
          emit({ selectedRelPath: null, diskContent: '', diskHash: null, draftContent: '', dirty: false, conflict: null, aiNotice: null, fileLoading: false })
          return
        }
        inFlightRead?.abort()
        const controller = new AbortController()
        inFlightRead = controller
        if (!silent) {
          emit({ selectedRelPath: relPath, fileLoading: true, error: null, conflict: null })
        }
        try {
          const file = await callRpc('read', { sessionId, relPath }, controller.signal)
          if (controller.signal.aborted) return
          if (snap.selectedRelPath && snap.selectedRelPath !== relPath && silent) return
          emit({
            selectedRelPath: file.relPath,
            fileLoading: false,
            diskContent: file.content,
            diskHash: file.hash,
            draftContent: file.content,
            dirty: false,
            conflict: null,
            aiNotice: file.externalChange ? file.externalChange : null,
            revision: Math.max(snap.revision, file.revision ?? 0),
            error: null,
          })
        } catch (err) {
          if (controller.signal.aborted) return
          emit({ fileLoading: false, error: String(err?.message ?? err) })
        } finally {
          if (inFlightRead === controller) inFlightRead = null
        }
      }

      async function handleCurrentFileExternalUpdate(relPath, externalChange) {
        if (!relPath) return
        try {
          const file = await callRpc('read', { sessionId, relPath })
          if (snap.selectedRelPath !== relPath) return
          if (file.hash === snap.diskHash) return

          if (!snap.dirty) {
            // No unsaved local edits -> hot-reload immediately with a gentle AI notice.
            emit({
              diskContent: file.content,
              diskHash: file.hash,
              draftContent: file.content,
              dirty: false,
              conflict: null,
              aiNotice: file.externalChange ?? externalChange ?? { relPath, source: 'ai', at: Date.now(), diff: null },
              error: null,
            })
          } else {
            // User has unsaved edits -> never overwrite! Surface explicit conflict bar.
            emit({
              conflict: {
                relPath: file.relPath,
                diskContent: file.content,
                diskHash: file.hash,
                diff: file.externalChange?.diff ?? null,
              },
            })
          }
        } catch {
          // Ignore transient read errors during poll; next poll will retry.
        }
      }

      async function bootstrap() {
        try {
          const data = await callRpc('bootstrap', { sessionId })
          const tree = data.tree ?? EMPTY_TREE
          let section = snap.section
          if ((tree[section]?.length ?? 0) === 0) {
            if ((tree.chapters?.length ?? 0) > 0) section = 'chapters'
            else if ((tree.outlines?.length ?? 0) > 0) section = 'outlines'
            else if ((tree.references?.length ?? 0) > 0) section = 'references'
          }
          const nextFile = pickDefaultFile(tree, section, snap.selectedRelPath)
          emit({
            status: 'ready',
            preset: data.preset,
            allowedPresets: data.allowedPresets ?? ['writing'],
            visible: data.visible === true,
            cwd: data.cwd,
            revision: data.revision ?? 0,
            tree,
            pendingSync: data.pendingSync ?? EMPTY_PENDING,
            externalChanges: data.externalChanges ?? [],
            section,
            error: null,
          })
          schedulePoll()
          if (panelRefCount > 0 && nextFile && (nextFile !== snap.selectedRelPath || snap.diskHash === null)) {
            void openFile(nextFile)
          }
        } catch (err) {
          emit({ status: 'error', error: String(err?.message ?? err) })
        }
      }

      async function poll() {
        if (inFlightPoll || listeners.size === 0 || document.visibilityState === 'hidden') return
        const controller = new AbortController()
        inFlightPoll = controller
        try {
          const data = await callRpc('poll', { sessionId, sinceRevision: snap.revision }, controller.signal)
          if (controller.signal.aborted) return

          const pendingChanged =
            data.pendingSync?.batchId !== snap.pendingSync?.batchId ||
            data.pendingSync?.count !== snap.pendingSync?.count ||
            data.pendingSync?.deliveredBatchId !== snap.pendingSync?.deliveredBatchId ||
            data.pendingSync?.lastSyncedAt !== snap.pendingSync?.lastSyncedAt
          const presetChanged = data.preset !== snap.preset || data.visible !== snap.visible
          const extChanged = (data.externalChanges?.length ?? 0) !== (snap.externalChanges?.length ?? 0)

          if (!data.changed) {
            if (pendingChanged || presetChanged || extChanged) {
              emit({
                preset: data.preset,
                allowedPresets: data.allowedPresets ?? snap.allowedPresets,
                visible: data.visible === true,
                pendingSync: data.pendingSync ?? snap.pendingSync,
                externalChanges: data.externalChanges ?? snap.externalChanges,
              })
            }
            return
          }

          const tree = data.tree ?? snap.tree
          const currentRel = snap.selectedRelPath
          const extList = data.externalChanges ?? []
          const extForCurrent = currentRel ? extList.find((c) => c.relPath === currentRel) ?? null : null

          emit({
            status: 'ready',
            preset: data.preset,
            allowedPresets: data.allowedPresets ?? snap.allowedPresets,
            visible: data.visible === true,
            cwd: data.cwd ?? snap.cwd,
            revision: data.revision ?? snap.revision,
            tree,
            pendingSync: data.pendingSync ?? snap.pendingSync,
            externalChanges: extList,
          })

          if (panelRefCount > 0) {
            if (currentRel) {
              const stillExists = [...(tree.chapters ?? []), ...(tree.outlines ?? []), ...(tree.references ?? [])]
                .some((f) => f.relPath === currentRel)
              if (stillExists) {
                const entry = [...(tree.chapters ?? []), ...(tree.outlines ?? []), ...(tree.references ?? [])]
                  .find((f) => f.relPath === currentRel)
                if (extForCurrent || (entry && snap.diskHash !== null)) {
                  void handleCurrentFileExternalUpdate(currentRel, extForCurrent)
                }
              } else {
                const fallback = pickDefaultFile(tree, snap.section, null)
                void openFile(fallback)
              }
            } else {
              const first = pickDefaultFile(tree, snap.section, null)
              if (first) void openFile(first)
            }
          }
        } catch {
          // Transient poll failures are silent; explicit actions surface errors.
        } finally {
          if (inFlightPoll === controller) inFlightPoll = null
        }
      }

      function setSection(section) {
        if (section === snap.section) return
        if (snap.dirty && !window.confirm('当前文件有未保存的改动，切换将丢弃未保存草稿，继续吗？')) {
          return
        }
        const nextFile = pickDefaultFile(snap.tree, section, null)
        emit({ section, conflict: null, aiNotice: null })
        void openFile(nextFile)
      }

      function selectFile(relPath) {
        if (!relPath || relPath === snap.selectedRelPath) return
        if (snap.dirty && !window.confirm('当前文件有未保存的改动，切换将丢弃未保存草稿，继续吗？')) {
          return
        }
        void openFile(relPath)
      }

      function setDraft(nextText) {
        const isDirty = nextText !== snap.diskContent
        emit({ draftContent: nextText, dirty: isDirty, error: null })
      }

      async function save({ force = false } = {}) {
        if (!snap.selectedRelPath || snap.saving) return false
        emit({ saving: true, error: null })
        try {
          const res = await callRpc('save', {
            sessionId,
            relPath: snap.selectedRelPath,
            content: snap.draftContent,
            baseHash: snap.diskHash,
            force,
          })
          if (res.conflict) {
            emit({
              saving: false,
              conflict: {
                relPath: res.relPath,
                diskContent: res.diskContent,
                diskHash: res.diskHash,
                diff: res.diff ?? null,
              },
            })
            return false
          }
          emit({
            saving: false,
            diskContent: snap.draftContent,
            diskHash: res.hash,
            dirty: false,
            conflict: null,
            aiNotice: null,
            revision: Math.max(snap.revision, res.revision ?? 0),
            pendingSync: res.pendingSync ?? snap.pendingSync,
            lastSavedAt: Date.now(),
            error: null,
          })
          return true
        } catch (err) {
          emit({ saving: false, error: String(err?.message ?? err) })
          return false
        }
      }

      function acceptAiVersion() {
        if (!snap.conflict) return
        const c = snap.conflict
        emit({
          diskContent: c.diskContent,
          diskHash: c.diskHash,
          draftContent: c.diskContent,
          dirty: false,
          conflict: null,
          aiNotice: null,
        })
        void ackExternal(c.relPath)
      }

      async function ackExternal(relPath) {
        try {
          const res = await callRpc('ackExternal', { sessionId, relPath })
          emit({
            aiNotice: null,
            revision: Math.max(snap.revision, res.revision ?? 0),
            externalChanges: res.externalChanges ?? [],
          })
        } catch {
          emit({ aiNotice: null })
        }
      }

      async function createChapter(title) {
        try {
          const res = await callRpc('createChapter', { sessionId, title })
          emit({
            section: 'chapters',
            tree: res.tree ?? snap.tree,
            selectedRelPath: res.file.relPath,
            diskContent: res.file.content,
            diskHash: res.file.hash,
            draftContent: res.file.content,
            dirty: false,
            conflict: null,
            aiNotice: null,
            revision: Math.max(snap.revision, res.revision ?? 0),
            pendingSync: res.pendingSync ?? snap.pendingSync,
            error: null,
          })
          return true
        } catch (err) {
          emit({ error: String(err?.message ?? err) })
          return false
        }
      }

      const onVisibility = () => {
        if (document.visibilityState === 'visible') void poll()
      }

      store = {
        getSnapshot: () => snap,
        subscribe(listener) {
          listeners.add(listener)
          if (listeners.size === 1) {
            void bootstrap()
            schedulePoll()
            document.addEventListener('visibilitychange', onVisibility)
          }
          return () => {
            listeners.delete(listener)
            if (listeners.size === 0) {
              if (timer) { clearInterval(timer); timer = null }
              document.removeEventListener('visibilitychange', onVisibility)
              inFlightPoll?.abort()
              inFlightRead?.abort()
              if (sessionStores.get(sessionId) === store) {
                // Keep unsaved draft in memory only while mounted; clean up when no subscribers remain and clean
                if (!snap.dirty) sessionStores.delete(sessionId)
              }
            }
          }
        },
        attachPanel() {
          panelRefCount += 1
          schedulePoll()
          if (snap.status === 'idle') {
            void bootstrap()
          } else if (snap.selectedRelPath === null) {
            const next = pickDefaultFile(snap.tree, snap.section, null)
            if (next) void openFile(next)
          } else if (snap.diskHash === null) {
            void openFile(snap.selectedRelPath)
          } else {
            void poll()
          }
          return () => {
            panelRefCount = Math.max(0, panelRefCount - 1)
            schedulePoll()
          }
        },
        refresh: () => bootstrap(),
        setSection,
        selectFile,
        setDraft,
        save,
        acceptAiVersion,
        ackExternal,
        createChapter,
      }

      sessionStores.set(sessionId, store)
      return store
    }

    const NULL_STORE = {
      getSnapshot: () => IDLE_SNAPSHOT,
      subscribe: () => () => {},
    }

    function useStudioStore(sessionId) {
      const store = React.useMemo(() => (sessionId ? storeOf(sessionId) : NULL_STORE), [sessionId])
      const snap = React.useSyncExternalStore(store.subscribe, store.getSnapshot)
      return [snap, store]
    }

    // ── Header Utility Button (visible only in writing mode) ──────────────
    function HeaderAction({ ctx, sessionId, useSession, useProjection }) {
      const openState = useSession ? useSession((s) => s.openState) : 'open'
      const visibleSession = openState === 'open'
      const livePreset = typeof useProjection === 'function' ? useProjection('agentPreset') : undefined
      const [snap, store] = useStudioStore(visibleSession ? sessionId : null)

      React.useEffect(() => {
        if (!visibleSession || !sessionId || livePreset === undefined) return
        if (snap.status === 'ready' && livePreset !== snap.preset) {
          void store.refresh()
        }
      }, [visibleSession, sessionId, livePreset, snap.status, snap.preset, store])

      const allowed = snap.allowedPresets ?? ['writing']
      const effectivePreset = livePreset !== undefined ? livePreset : snap.preset
      const shouldShow = visibleSession && (
        (typeof effectivePreset === 'string' && allowed.includes(effectivePreset)) ||
        (livePreset === undefined && snap.visible === true)
      )

      if (!shouldShow) return null

      const hasAiUpdate = (snap.externalChanges?.length ?? 0) > 0
      const hasPending = (snap.pendingSync?.count ?? 0) > 0
      const dotClass = snap.dirty
        ? 'dws-dot dws-dot-dirty'
        : hasAiUpdate
          ? 'dws-dot dws-dot-ai'
          : hasPending
            ? 'dws-dot dws-dot-pending'
            : null

      const titleText = snap.dirty
        ? '写作工作台（有未保存改动）'
        : hasAiUpdate
          ? '写作工作台（AI 刚更新了文稿）'
          : hasPending
            ? `写作工作台（${snap.pendingSync.count} 处改动待 AI 感知）`
            : '写作工作台（查看与编辑正文 / 大纲）'

      function togglePanel() {
        const sr = ctx.get('sidebarRight')
        if (!sr) return
        try {
          const active = typeof sr.active === 'function' ? sr.active() : undefined
          const expanded = typeof sr.isExpanded === 'function' ? sr.isExpanded() : false
          if (expanded && active && active.kind === TAB_KIND) {
            if (typeof sr.hide === 'function' && active.id) sr.hide(active.id)
            else if (typeof sr.toggleExpanded === 'function') sr.toggleExpanded()
            return
          }
          if (typeof sr.openTab === 'function') {
            sr.openTab(TAB_KIND)
          }
        } catch {
          // ignore if session store is not yet adopted
        }
      }

      return h('div', { className: 'dws-trigger-wrap' },
        h('button', {
          type: 'button',
          className: 'dws-trigger',
          title: titleText,
          'aria-label': titleText,
          onClick: togglePanel,
        },
          h(IconBookPen, { size: 16 }),
          dotClass && h('span', { className: dotClass, 'aria-hidden': true }),
        ),
      )
    }

    // ── Right Sidebar Tab Title ───────────────────────────────────────────
    function StudioTabTitle({ sessionId, useTabInfo }) {
      const info = typeof useTabInfo === 'function' ? useTabInfo() : null
      const [snap] = useStudioStore(sessionId)
      const dotColor = snap.dirty
        ? '#f59e0b'
        : (snap.externalChanges?.length ?? 0) > 0
          ? 'var(--dsw-static-green-500, #22c55e)'
          : (snap.pendingSync?.count ?? 0) > 0
            ? '#3b82f6'
            : null
      return h('span', { className: 'dws-tab-title' },
        h(IconBookPen, { size: 14 }),
        h('span', null, info?.tab?.title || '写作工作台'),
        dotColor && h('span', { className: 'dws-tab-title-dot', style: { background: dotColor }, 'aria-hidden': true }),
      )
    }

    // ── Right Sidebar Tab Body ────────────────────────────────────────────
    function StudioTabBody({ sessionId, useTabInfo }) {
      const tabInfo = typeof useTabInfo === 'function' ? useTabInfo() : null
      const [snap, store] = useStudioStore(sessionId)
      const [mode, setMode] = React.useState('rendered') // 'rendered' | 'md'
      const [tocOpen, setTocOpen] = React.useState(false)
      const [diffView, setDiffView] = React.useState(null) // null | 'ai' | 'pending' | 'conflict'
      const [fontSize, setFontSize] = React.useState(() => {
        const saved = readPref(FONT_SIZE_KEY, 15.5)
        return FONT_SIZES.includes(saved) ? saved : 15.5
      })
      const [autoSave, setAutoSave] = React.useState(() => readPref(AUTO_SAVE_KEY, false) === true)
      const [creating, setCreating] = React.useState(false)
      const [newChapterTitle, setNewChapterTitle] = React.useState('')
      const [createBusy, setCreateBusy] = React.useState(false)

      const textareaRef = React.useRef(null)
      const previewRef = React.useRef(null)
      const renderedEditorRef = React.useRef(null)
      const renderedActionsRef = React.useRef(null)
      const newInputRef = React.useRef(null)

      React.useEffect(() => store.attachPanel(), [store])

      // Bind native right-sidebar refresh command to our refresh.
      React.useEffect(() => {
        const bind = tabInfo?.tab?.actions?.bindCommands
        if (typeof bind !== 'function') return
        return bind({ refresh: () => { void store.refresh() } })
      }, [tabInfo, store])

      // Optional auto-save (defaults OFF per user preference).
      React.useEffect(() => {
        if (!autoSave || !snap.dirty || snap.saving || snap.conflict) return
        const id = setTimeout(() => { void store.save() }, AUTO_SAVE_DEBOUNCE_MS)
        return () => clearTimeout(id)
      }, [autoSave, snap.dirty, snap.draftContent, snap.saving, snap.conflict, store])

      React.useEffect(() => {
        if (creating) newInputRef.current?.focus()
      }, [creating])

      // Close stale diff drawers when underlying data clears.
      React.useEffect(() => {
        if (diffView === 'conflict' && !snap.conflict) setDiffView(null)
        if (diffView === 'ai' && !snap.aiNotice) setDiffView(null)
        if (diffView === 'pending' && (snap.pendingSync?.count ?? 0) === 0) setDiffView(null)
      }, [diffView, snap.conflict, snap.aiNotice, snap.pendingSync])

      const list = snap.tree?.[snap.section] ?? []
      const currentIndex = list.findIndex((f) => f.relPath === snap.selectedRelPath)
      const liveStats = React.useMemo(() => countLocalWords(snap.draftContent), [snap.draftContent])
      const liveHeadings = React.useMemo(() => extractLocalHeadings(snap.draftContent), [snap.draftContent])

      const cycleFontSize = () => {
        const idx = FONT_SIZES.indexOf(fontSize)
        const next = FONT_SIZES[(idx + 1) % FONT_SIZES.length]
        setFontSize(next)
        writePref(FONT_SIZE_KEY, next)
      }

      const toggleAutoSave = () => {
        const next = !autoSave
        setAutoSave(next)
        writePref(AUTO_SAVE_KEY, next)
      }

      function jumpToLine(lineNo) {
        if (mode === 'md' && textareaRef.current) {
          const ta = textareaRef.current
          const lines = snap.draftContent.replace(/\r\n/g, '\n').split('\n')
          let offset = 0
          for (let i = 0; i < Math.min(lineNo - 1, lines.length); i += 1) {
            offset += lines[i].length + 1
          }
          ta.focus()
          ta.setSelectionRange(offset, offset + (lines[lineNo - 1]?.length ?? 0))
          const ratio = lines.length > 1 ? (lineNo - 1) / lines.length : 0
          ta.scrollTop = Math.max(0, ta.scrollHeight * ratio - ta.clientHeight * 0.22)
        } else if (mode === 'rendered' && previewRef.current) {
          let target = previewRef.current.querySelector(`[data-line="${lineNo}"]`)
          if (!target && renderedEditorRef.current) {
            const heading = liveHeadings.find((item) => item.line === lineNo)
            if (heading) {
              const candidates = renderedEditorRef.current.querySelectorAll('h1,h2,h3,h4,h5,h6,li,p')
              for (const node of candidates) {
                if ((node.textContent || '').trim().includes(heading.title)) {
                  target = node
                  break
                }
              }
            }
          }
          if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
      }

      function onRootKeyDown(e) {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
          e.preventDefault()
          e.stopPropagation()
          if (mode === 'rendered') renderedActionsRef.current?.flush?.()
          const latest = typeof store.getSnapshot === 'function' ? store.getSnapshot() : snap
          if (latest.dirty && !latest.saving) {
            void store.save()
          }
        }
      }

      function onEditorKeyDown(e) {
        if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault()
          const ta = e.currentTarget
          const start = ta.selectionStart
          const end = ta.selectionEnd
          const next = snap.draftContent.slice(0, start) + '  ' + snap.draftContent.slice(end)
          store.setDraft(next)
          requestAnimationFrame(() => {
            ta.selectionStart = ta.selectionEnd = start + 2
          })
        }
      }

      async function submitCreateChapter(e) {
        e.preventDefault()
        if (createBusy) return
        setCreateBusy(true)
        const ok = await store.createChapter(newChapterTitle.trim())
        setCreateBusy(false)
        if (ok) {
          setNewChapterTitle('')
          setCreating(false)
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
              if (mode === 'md') textareaRef.current?.focus()
              else renderedActionsRef.current?.focusEnd?.()
            })
          }
        }
      }

      const pendingForCurrent = (snap.pendingSync?.files ?? []).find((f) => f.relPath === snap.selectedRelPath) ?? null
      const pendingPatchText = React.useMemo(() => {
        const files = snap.pendingSync?.files ?? []
        if (files.length === 0) return ''
        return files.map((f) => `--- ${f.relPath} (+${f.addedLines}/-${f.removedLines})\n${f.patch || '(内容变化)'}`).join('\n\n')
      }, [snap.pendingSync])

      const externalRelSet = React.useMemo(() => {
        return new Set((snap.externalChanges ?? []).map((c) => c.relPath))
      }, [snap.externalChanges])

      const pendingRelSet = React.useMemo(() => {
        return new Set((snap.pendingSync?.files ?? []).map((f) => f.relPath))
      }, [snap.pendingSync])

      const syncStatusNode = (() => {
        if (snap.saving) {
          return h('span', { className: 'dws-sync-pill' },
            h('span', { className: 'dws-sync-dot', style: { background: '#f59e0b' } }),
            '保存中…')
        }
        if (snap.dirty) {
          return h('button', {
            type: 'button', className: 'dws-sync-pill',
            title: '按 ⌘S 保存落盘，保存后 AI 会在下一轮静默感知你的修改',
            onClick: () => { void store.save() },
          },
            h('span', { className: 'dws-sync-dot', style: { background: '#f59e0b' } }),
            '未保存 · ⌘S 同步')
        }
        if ((snap.pendingSync?.count ?? 0) > 0) {
          return h('button', {
            type: 'button', className: 'dws-sync-pill',
            title: '点击查看将在下轮静默同步给 AI 的改动',
            onClick: () => setDiffView((v) => (v === 'pending' ? null : 'pending')),
          },
            h('span', { className: 'dws-sync-dot', style: { background: '#3b82f6' } }),
            `已保存 · 待 AI 下轮感知 (${snap.pendingSync.count})`)
        }
        return h('span', { className: 'dws-sync-pill', style: { cursor: 'default' } },
          h('span', { className: 'dws-sync-dot', style: { background: 'var(--dsw-static-green-500, #22c55e)' } }),
          '已与 AI 同步')
      })()

      return h('div', { className: 'dws-root', onKeyDown: onRootKeyDown },
        // 1. Top bar: category switcher + editor actions
        h('div', { className: 'dws-topbar' },
          h('div', { className: 'dws-seg', role: 'tablist', 'aria-label': '写作分区' },
            [
              { id: 'chapters', label: '正文', count: snap.tree?.chapters?.length ?? 0 },
              { id: 'outlines', label: '大纲', count: snap.tree?.outlines?.length ?? 0 },
              { id: 'references', label: '资料', count: snap.tree?.references?.length ?? 0 },
            ].map((tab) => h('button', {
              key: tab.id,
              type: 'button',
              role: 'tab',
              'aria-selected': snap.section === tab.id,
              'data-active': snap.section === tab.id,
              className: 'dws-seg-btn',
              onClick: () => store.setSection(tab.id),
            }, tab.label, tab.count > 0 && h('span', { className: 'dws-seg-count' }, String(tab.count)))),
          ),
          h('div', { className: 'dws-tools' },
            h('button', {
              type: 'button',
              className: 'dws-icon-btn',
              'data-active': tocOpen,
              title: '显示/隐藏目录跳转',
              onClick: () => setTocOpen((v) => !v),
            }, h(IconToc, { size: 14 }), '目录'),
            h('div', { className: 'dws-seg dws-mode-seg', role: 'tablist', 'aria-label': '视图模式' },
              [
                { id: 'rendered', label: '渲染', title: '所见即所得渲染视图（可直接点击修改，默认）' },
                { id: 'md', label: '.md', title: 'Markdown 源码视图' },
              ].map((item) => h('button', {
                key: item.id,
                type: 'button',
                role: 'tab',
                'aria-selected': mode === item.id,
                'data-active': mode === item.id,
                className: 'dws-seg-btn dws-mode-btn',
                title: item.title,
                onClick: () => setMode(item.id),
              }, item.label)),
            ),
            h('button', {
              type: 'button',
              className: 'dws-icon-btn',
              title: `切换字号（当前 ${fontSize}px）`,
              onClick: cycleFontSize,
            }, 'A'),
            h('button', {
              type: 'button',
              className: 'dws-icon-btn',
              'data-active': autoSave,
              title: autoSave ? '自动保存已开启（停顿 1 秒落盘）' : '当前为手动保存（⌘S 落盘后再通知 AI）',
              onClick: toggleAutoSave,
            }, autoSave ? '自动存:开' : '手动存'),
            h('button', {
              type: 'button',
              className: 'dws-icon-btn',
              title: '重新扫描工作区文件',
              onClick: () => { void store.refresh() },
            }, h(IconRefresh, { size: 13 })),
            h('button', {
              type: 'button',
              className: 'dws-save-btn',
              'data-dirty': snap.dirty,
              disabled: !snap.dirty || snap.saving || !snap.selectedRelPath,
              title: '保存并标记给 AI 静默同步 (⌘S)',
              onClick: () => { void store.save() },
            }, snap.saving ? '保存中' : snap.dirty ? '保存 ⌘S' : '已保存'),
          ),
        ),

        // 2. File selector bar
        h('div', { className: 'dws-filebar' },
          snap.section === 'chapters'
            ? h(React.Fragment, null,
                h('button', {
                  type: 'button', className: 'dws-icon-btn', title: '上一章',
                  disabled: currentIndex <= 0,
                  onClick: () => { if (currentIndex > 0) store.selectFile(list[currentIndex - 1].relPath) },
                }, h(IconChevronLeft, { size: 14 })),
                h('select', {
                  className: 'dws-select',
                  value: snap.selectedRelPath ?? '',
                  disabled: list.length === 0,
                  'aria-label': '选择章节',
                  onChange: (e) => store.selectFile(e.target.value),
                },
                  list.length === 0
                    ? h('option', { value: '' }, '暂无章节')
                    : list.map((f) => {
                        const mark = externalRelSet.has(f.relPath) ? ' ● [AI更新]' : pendingRelSet.has(f.relPath) ? ' · [待同步]' : ''
                        return h('option', { key: f.relPath, value: f.relPath }, `${f.title}${mark}`)
                      }),
                ),
                h('button', {
                  type: 'button', className: 'dws-icon-btn', title: '下一章',
                  disabled: currentIndex < 0 || currentIndex >= list.length - 1,
                  onClick: () => { if (currentIndex >= 0 && currentIndex < list.length - 1) store.selectFile(list[currentIndex + 1].relPath) },
                }, h(IconChevronRight, { size: 14 })),
                h('button', {
                  type: 'button', className: 'dws-icon-btn',
                  'data-active': creating,
                  title: '在正文目录新建章节',
                  onClick: () => setCreating((v) => !v),
                }, h(IconPlus, { size: 13 }), '新章'),
              )
            : h('div', { className: 'dws-pills' },
                list.length === 0
                  ? h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary, #8e8e93)' } },
                      snap.section === 'outlines' ? '当前目录暂无大纲文件（如 章节蓝图.md / 大纲.md）' : '当前目录暂无资料文档')
                  : list.map((f) => {
                      const dot = externalRelSet.has(f.relPath)
                        ? 'var(--dsw-static-green-500, #22c55e)'
                        : pendingRelSet.has(f.relPath)
                          ? '#3b82f6'
                          : null
                      return h('button', {
                        key: f.relPath,
                        type: 'button',
                        className: 'dws-pill',
                        'data-active': snap.selectedRelPath === f.relPath,
                        title: f.relPath,
                        onClick: () => store.selectFile(f.relPath),
                      }, f.title, dot && h('span', { className: 'dws-pill-dot', style: { background: dot } }))
                    }),
              ),
        ),

        // 2b. Inline new chapter form
        creating && h('form', { className: 'dws-new-bar', onSubmit: submitCreateChapter },
          h('input', {
            ref: newInputRef,
            type: 'text',
            className: 'dws-input',
            placeholder: '输入章名（如：通风栅后的呼吸；留空自动按下一章编号）',
            value: newChapterTitle,
            onChange: (e) => setNewChapterTitle(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Escape') setCreating(false) },
          }),
          h('button', { type: 'submit', className: 'dws-btn-sm dws-btn-sm-primary', disabled: createBusy }, createBusy ? '创建中…' : '创建'),
          h('button', { type: 'button', className: 'dws-btn-sm', onClick: () => setCreating(false) }, '取消'),
        ),

        // 3. Banners: error / conflict / AI update notice
        snap.error && h('div', { className: 'dws-banner dws-banner-error', role: 'alert' },
          h('span', null, snap.error),
          h('button', { type: 'button', className: 'dws-btn-sm', onClick: () => { void store.refresh() } }, '重试'),
        ),

        snap.conflict && h('div', { className: 'dws-banner dws-banner-conflict', role: 'alert' },
          h('span', null, 'AI 或外部在你编辑期间更新了此文件，已保留你的草稿未覆盖。'),
          h('div', { className: 'dws-banner-actions' },
            snap.conflict.diff?.patch && h('button', {
              type: 'button', className: 'dws-btn-sm',
              onClick: () => setDiffView((v) => (v === 'conflict' ? null : 'conflict')),
            }, diffView === 'conflict' ? '收起差异' : '查看差异'),
            h('button', {
              type: 'button', className: 'dws-btn-sm',
              onClick: () => store.acceptAiVersion(),
            }, '采用 AI 版'),
            h('button', {
              type: 'button', className: 'dws-btn-sm dws-btn-sm-primary',
              onClick: () => { void store.save({ force: true }) },
            }, '覆盖为我的'),
          ),
        ),

        !snap.conflict && snap.aiNotice && h('div', { className: 'dws-banner dws-banner-ai', role: 'status' },
          h('span', null, snap.aiNotice.source === 'ai' ? 'AI 刚刚更新了当前文件，内容已自动刷新。' : '磁盘文件刚在外部更新，内容已自动刷新。'),
          h('div', { className: 'dws-banner-actions' },
            snap.aiNotice.diff?.patch && h('button', {
              type: 'button', className: 'dws-btn-sm',
              onClick: () => setDiffView((v) => (v === 'ai' ? null : 'ai')),
            }, diffView === 'ai' ? '收起变动' : '查看变动'),
            h('button', {
              type: 'button', className: 'dws-btn-sm',
              onClick: () => { setDiffView(null); void store.ackExternal(snap.selectedRelPath) },
            }, '知道了'),
          ),
        ),

        // 4. Optional Diff Drawer
        diffView === 'conflict' && snap.conflict?.diff?.patch && h(DiffViewer, {
          title: '差异对比（- 磁盘/AI 最新版 ｜ + 你当前的未保存草稿）',
          patch: snap.conflict.diff.patch,
          onClose: () => setDiffView(null),
        }),
        diffView === 'ai' && snap.aiNotice?.diff?.patch && h(DiffViewer, {
          title: `AI 更新变动（+${snap.aiNotice.diff.addedLines}/-${snap.aiNotice.diff.removedLines} 行）`,
          patch: snap.aiNotice.diff.patch,
          onClose: () => setDiffView(null),
        }),
        diffView === 'pending' && pendingPatchText && h(DiffViewer, {
          title: '待 AI 下一轮静默感知的修改记录（不会主动触发 AI 回复）',
          patch: pendingPatchText,
          onClose: () => setDiffView(null),
        }),

        // 5. Main writing workspace (optional TOC + editor / preview)
        h('div', { className: 'dws-body' },
          tocOpen && snap.selectedRelPath && h('aside', { className: 'dws-toc', 'aria-label': '文稿目录' },
            h('div', { className: 'dws-toc-title' }, `目录 (${liveHeadings.length})`),
            liveHeadings.length === 0
              ? h('div', { style: { fontSize: '12px', padding: '6px 8px', color: 'var(--dsw-alias-label-tertiary, #8e8e93)' } }, '未检测到标题或章节条目')
              : liveHeadings.map((item, idx) => h('button', {
                  key: `${item.line}-${idx}`,
                  type: 'button',
                  className: 'dws-toc-item',
                  style: { paddingLeft: `${8 + Math.max(0, item.level - 1) * 10}px` },
                  title: `第 ${item.line} 行：${item.title}`,
                  onClick: () => jumpToLine(item.line),
                }, item.title)),
          ),

          !snap.cwd
            ? h('div', { className: 'dws-empty' },
                h('div', null, '当前会话还没绑定本地工作区目录。'),
                h('div', { style: { fontSize: '12px', opacity: 0.75 } }, '在小说目录打开写作会话后，这里会自动识别正文、章节蓝图和人物设定。'))
            : !snap.selectedRelPath
              ? h('div', { className: 'dws-empty' },
                  h('div', null, snap.section === 'chapters' ? '当前目录还没有正文章节' : '这个分区里还没有文件'),
                  snap.section === 'chapters' && h('button', {
                    type: 'button',
                    className: 'dws-btn-sm dws-btn-sm-primary',
                    onClick: () => setCreating(true),
                  }, '新建第一章'))
              : snap.fileLoading
                ? h('div', { className: 'dws-empty' }, '正在读取文稿…')
                : h('div', { className: 'dws-editor-wrap' },
                    mode === 'md'
                      ? h('textarea', {
                          ref: textareaRef,
                          className: 'dws-textarea',
                          style: { fontSize: `${fontSize}px` },
                          value: snap.draftContent,
                          spellCheck: false,
                          placeholder: '直接在这里写或改 Markdown 源码，按 ⌘S 保存并静默同步给 AI…',
                          onChange: (e) => store.setDraft(e.target.value),
                          onKeyDown: onEditorKeyDown,
                        })
                      : h('div', {
                          ref: previewRef,
                          className: 'dws-preview',
                          style: { fontSize: `${fontSize}px` },
                          onMouseDown: (e) => {
                            if (e.target === previewRef.current && renderedEditorRef.current) {
                              e.preventDefault()
                              focusRenderedEditorAtEnd(renderedEditorRef.current)
                            }
                          },
                        }, h(RenderedMarkdownEditor, {
                          fileKey: snap.selectedRelPath,
                          value: snap.draftContent,
                          editorRef: renderedEditorRef,
                          scrollRef: previewRef,
                          actionsRef: renderedActionsRef,
                          onChange: (nextText) => store.setDraft(nextText),
                        })),
                  ),
        ),

        // 6. Footer status strip
        h('div', { className: 'dws-footer' },
          h('div', { className: 'dws-footer-left' },
            h('span', null, `${liveStats.words.toLocaleString()} 字`),
            h('span', null, `${liveStats.lines} 行`),
            snap.selectedRelPath && h('span', { className: 'dws-footer-path', title: snap.selectedRelPath }, snap.selectedRelPath),
            pendingForCurrent && h('span', { style: { color: '#60a5fa' } }, `+${pendingForCurrent.addedLines}/-${pendingForCurrent.removedLines}`),
          ),
          h('div', { className: 'dws-footer-right' }, syncStatusNode),
        ),
      )
    }

    function apply(ctx) {
      connectionRef = ctx.get('connection')
      installStyle()

      // 1. Top-right utility button (renders only when current session is in writing mode).
      ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
        name: 'conversation.session.header.utilities',
        id: 'writing-studio',
        order: -4,
      }, function WritingStudioHeaderButton(props) {
        return h(HeaderAction, { ...props, ctx, key: props.sessionId })
      }))

      // 2. Official right-sidebar tab registration (nested inject keeps plugin healthy if rightbar is absent).
      ctx.inject(['slots', 'sidebarRight', 'sidebarRightTabs'], (srCtx) => {
        srCtx.effect(() => srCtx.sidebarRightTabs.register({
          id: TAB_ID,
          kind: TAB_KIND,
          priority: 'extension',
          keepMounted: true,
          title: () => '写作工作台',
        }), 'dsh-writing-studio: tab type')

        srCtx.effect(() => srCtx.slots.inject('sidebar.right.pane.tab', () => srCtx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: TAB_ID,
        }, function WritingStudioTab(props) {
          return h(StudioTabBody, { ...props, key: props.sessionId })
        })), 'dsh-writing-studio: tab body')

        srCtx.effect(() => srCtx.slots.inject('sidebar.right.pane.tab.title', () => srCtx.slots.register({
          name: 'sidebar.right.pane.tab.title',
          key: TAB_ID,
        }, function WritingStudioTitle(props) {
          return h(StudioTabTitle, { ...props, key: props.sessionId })
        })), 'dsh-writing-studio: tab title')
      })
    }

    exports.apply = apply
    exports.inject = ['slots', 'connection']
    exports.__test__ = {
      parseMarkdownBlocks,
      blocksToHtml,
      serializeDomElement,
      applyMarkdownToDom,
      renderInlineHtml,
    }
    return module.exports
  },
})

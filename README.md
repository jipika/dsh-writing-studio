# dsh-writing-studio

DeepSeek Harness 写作模式专属右侧工作台插件。

## 功能
- **按模式显示右上角入口**：在会话右上角工具栏（`conversation.session.header.utilities`）仅在开启写作模式（`writing`，可在配置 `presets` 中扩展）时显示快捷按钮。
- **官方右侧栏专属工作台**：点击右上角按钮在右侧栏打开/聚焦或收起「写作工作台」Tab，原生支持分屏并排对照、拖宽、全屏和浮窗。
- **正文 / 大纲 / 资料三栏管理**：
  - 自动识别 `正文/`、`chapters/`、`正文.md` 等章节文件，支持阿拉伯数字和中文数字自然章号排序与新建章节；
  - 自动识别 `章节蓝图.md`、`大纲.md`、`细纲.md` 等大纲文件，支持目录锚点快跳；
  - 顺手归整同目录的 `创作总控.md`、`人物设定.md`、`动态实体知识库.md` 等资料文档；
  - 内置实时中文字数统计、默认「渲染」视图直接编辑与 `.md` 源码视图切换、字号调节、手动 `⌘S` 保存（附带默认关闭的可选自动保存）。
- **与 AI 双向静默同步**：
  - **AI 改了 → 面板更新**：通过工作区 `fs.watch` + 会话 `tool/result` 双通道感知 AI 写盘；无未保存改动时自动热更新并展示变动 diff，有未保存草稿时弹冲突条保护用户文字。
  - **你改了 → AI 静默感知**：每次保存计算相对 AI 基线的净行级 diff，在下一轮通过 DSH 原生 `ctx.systemPrompt.context` 注入 `<system-reminder>`，**不触发 AI 主动回复，也不发送可见聊天消息**；AI 消费完成并在该轮结束后自动清队列。

## 回滚
在 `~/.dsh/profiles/desktop/package.json` 中删除 `dependencies["dsh-writing-studio"]` 与 `dsh.profile.bundles` 里的 `"dsh-writing-studio"`，然后重启 DeepSeek Harness 即可。

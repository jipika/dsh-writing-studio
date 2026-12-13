import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  countWritingStats,
  createChapterFile,
  extractChapterNumber,
  extractHeadings,
  parseChineseNumeral,
  readWritingFile,
  resolveConfinedPath,
  scanWritingWorkspace,
  writeWritingFile,
} from "../workspace.js";

test("parseChineseNumeral & extractChapterNumber handle Chinese and Arabic chapters", () => {
  assert.equal(parseChineseNumeral("一"), 1);
  assert.equal(parseChineseNumeral("十"), 10);
  assert.equal(parseChineseNumeral("十二"), 12);
  assert.equal(parseChineseNumeral("二十三"), 23);
  assert.equal(parseChineseNumeral("一百零五"), 105);

  assert.equal(extractChapterNumber("第001章_雨夜讨债.md"), 1);
  assert.equal(extractChapterNumber("第12章_终局.md"), 12);
  assert.equal(extractChapterNumber("第十二章_起风.md"), 12);
  assert.equal(extractChapterNumber("003_test.md"), 3);
  assert.equal(extractChapterNumber("序章.md"), null);
});

test("scanWritingWorkspace classifies chapters, outlines, references and sorts naturally", () => {
  const dir = mkdtempSync(join(tmpdir(), "dws-ws-"));
  try {
    mkdirSync(join(dir, "正文"));
    mkdirSync(join(dir, ".trinity"));
    mkdirSync(join(dir, "旧版_backup"));

    writeFileSync(join(dir, "正文", "第010章_大结局.md"), "# 第10章\n正文内容");
    writeFileSync(join(dir, "正文", "第002章_暗影.md"), "# 第2章\n正文内容");
    writeFileSync(join(dir, "正文", "第001章_开端.md"), "# 第1章\n正文内容");
    writeFileSync(join(dir, "正文", "第十二章_尾声.md"), "# 第12章\n正文内容");
    writeFileSync(join(dir, "正文", ".gitkeep"), "");
    writeFileSync(join(dir, "章节蓝图.md"), "# 蓝图\n## 第一卷\n- 第 1 章：开端");
    writeFileSync(join(dir, "创作总控.md"), "# 总控");
    writeFileSync(join(dir, "人物设定.md"), "# 人物");
    writeFileSync(join(dir, "动态实体知识库.md"), "# 知识库");
    writeFileSync(join(dir, ".trinity", "流程.json"), "{}");
    writeFileSync(join(dir, "旧版_backup", "第001章.md"), "old");

    const tree = scanWritingWorkspace(dir);
    assert.deepEqual(
      tree.chapters.map((c) => c.chapterNum),
      [1, 2, 10, 12],
    );
    assert.deepEqual(
      tree.outlines.map((o) => o.relPath),
      ["章节蓝图.md"],
    );
    assert.deepEqual(
      tree.references.map((r) => r.relPath),
      ["创作总控.md", "人物设定.md", "动态实体知识库.md"],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("resolveConfinedPath blocks traversal, hidden files, and symlink escape", () => {
  const dir = mkdtempSync(join(tmpdir(), "dws-sec-"));
  const outside = mkdtempSync(join(tmpdir(), "dws-out-"));
  try {
    const secretFile = join(outside, "secret.md");
    writeFileSync(secretFile, "top secret");
    symlinkSync(secretFile, join(dir, "escape.md"));
    mkdirSync(join(dir, ".trinity"));
    writeFileSync(join(dir, ".trinity", "设置.json"), "{}");
    writeFileSync(join(dir, "ok.md"), "hello");

    assert.throws(() => resolveConfinedPath(dir, "../secret.md"));
    assert.throws(() => resolveConfinedPath(dir, ".trinity/设置.json"));
    assert.throws(() => resolveConfinedPath(dir, "escape.md"));

    const ok = resolveConfinedPath(dir, "ok.md");
    assert.equal(ok.relPath, "ok.md");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("createChapterFile, writeWritingFile, countWritingStats, and extractHeadings work together", () => {
  const dir = mkdtempSync(join(tmpdir(), "dws-io-"));
  try {
    mkdirSync(join(dir, "正文"));
    writeFileSync(join(dir, "正文", "第001章_初夜.md"), "# 第1章 初夜\n\n冷雨落下来。");

    const created = createChapterFile(dir, { title: "通风栅后的呼吸" });
    assert.equal(created.relPath, "正文/第002章_通风栅后的呼吸.md");
    assert.match(created.content, /^# 第2章 通风栅后的呼吸/);

    // Duplicate chapter creation is rejected
    assert.throws(() => createChapterFile(dir, { title: "第002章_通风栅后的呼吸" }));

    const updated = writeWritingFile(dir, created.relPath, "# 第2章 通风栅后的呼吸\n\n## 场景一\n【第一序列｜初夜】\n- 第 2 章：屏息装睡\n雨夜很冷，AI 协作测试 123。");
    const reread = readWritingFile(dir, created.relPath);
    assert.equal(reread.hash, updated.hash);
    assert.equal(reread.headings.length, 4);
    assert.deepEqual(reread.headings.map((h) => h.line), [1, 3, 4, 5]);

    const stats = countWritingStats("你好世界 test 123");
    assert.equal(stats.words, 6);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

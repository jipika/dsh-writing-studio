/**
 * Workspace discovery, safe path confinement, natural chapter sorting,
 * outline heading extraction, and safe file I/O for dsh-writing-studio.
 */

import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

export const MAX_FILE_BYTES = 4 * 1024 * 1024;
const ALLOWED_EXTS = new Set([".md", ".markdown", ".txt"]);
const IGNORED_DIRS = new Set([
  ".git",
  ".trinity",
  ".codex",
  ".zcode",
  ".workbuddy",
  ".video_agent",
  ".metadata",
  ".speckit",
  "node_modules",
  "dist",
  "build",
  "历史资料",
  "废稿",
  "弃案",
  "旧版",
  "正文旧版",
  "素材",
  "素材库",
  "comfyui-autosave",
  "comfyui-local",
  "loras-preview",
]);

const CHAPTER_DIR_NAMES = new Set(["正文", "chapters", "chapter", "章节", "正文章节"]);
const OUTLINE_DIR_NAMES = new Set(["大纲", "细纲", "outlines", "outline", "追踪"]);
const OUTLINE_FILE_RE = /(章节蓝图|大纲|细纲|卷纲|章纲|分卷|outline|blueprint|plot)/i;
const CHAPTER_ROOT_FILE_RE = /^(正文|正文_长版|chapter|chapters)\.(md|txt)$/i;
const REFERENCE_PRIORITY = [
  "创作总控",
  "作品总表",
  "人物设定",
  "角色设定",
  "动态实体知识库",
  "设定",
  "世界观",
  "事实台账",
  "文风卡",
  "项目说明",
];

export function hashText(content) {
  return createHash("sha256").update(String(content ?? ""), "utf8").digest("hex").slice(0, 16);
}

export function normalizeRelPath(relPath) {
  return String(relPath ?? "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/+/g, "/");
}

/**
 * Parse a Chinese numeral string (e.g. "十二", "一百零三", "两千零五") into an integer.
 */
export function parseChineseNumeral(raw) {
  if (!raw) return null;
  const digitMap = {
    零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4,
    五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
  };
  const unitMap = { 十: 10, 百: 100, 千: 1000, 万: 10000 };

  let total = 0;
  let section = 0;
  let number = 0;
  let seenAny = false;

  for (const ch of raw) {
    if (ch in digitMap) {
      number = digitMap[ch];
      seenAny = true;
    } else if (ch in unitMap) {
      seenAny = true;
      const unit = unitMap[ch];
      if (unit === 10000) {
        section = (section + number) * unit;
        total += section;
        section = 0;
        number = 0;
      } else {
        const factor = number === 0 && unit === 10 ? 1 : number;
        section += factor * unit;
        number = 0;
      }
    } else {
      return null;
    }
  }
  return seenAny ? total + section + number : null;
}

/**
 * Extract a sortable chapter number from a filename.
 */
export function extractChapterNumber(filename) {
  const stem = basename(filename, extname(filename));
  const arabicMatch = stem.match(/第\s*(\d+)\s*[章话回节卷]/i)
    ?? stem.match(/^(?:ch(?:apter)?[\s_-]*)?(\d+)(?:[\s_.-]|$)/i);
  if (arabicMatch) {
    return Number.parseInt(arabicMatch[1], 10);
  }
  const zhMatch = stem.match(/第\s*([零〇一二两兩三四五六七八九十百千万]+)\s*[章话回节卷]/);
  if (zhMatch) {
    return parseChineseNumeral(zhMatch[1]);
  }
  return null;
}

export function compareChapterFiles(a, b) {
  const numA = extractChapterNumber(a.name);
  const numB = extractChapterNumber(b.name);
  if (numA !== null && numB !== null && numA !== numB) {
    return numA - numB;
  }
  if (numA !== null && numB === null) return -1;
  if (numA === null && numB !== null) return 1;
  return a.name.localeCompare(b.name, "zh-CN", { numeric: true });
}

export function formatChapterLabel(filename) {
  return basename(filename, extname(filename));
}

/**
 * Count Chinese/prose word statistics for writing feedback.
 */
export function countWritingStats(content) {
  const text = String(content ?? "");
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized === "" ? 0 : normalized.split("\n").length;
  const nonWhitespace = normalized.replace(/\s+/g, "").length;
  // Count CJK characters plus contiguous ASCII words/numbers (standard web-novel word count).
  const cjkCount = (normalized.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  const latinWords = (normalized.match(/[A-Za-z0-9]+(?:['’_-][A-Za-z0-9]+)*/g) || []).length;
  const punctCount = (normalized.match(/[，。！？；：、“”‘’（）《》【】—…·,.!?;:'"()\[\]-]/g) || []).length;
  return {
    chars: normalized.length,
    nonWhitespace,
    words: cjkCount + latinWords,
    cjkCount,
    nonWhitespaceWithPunct: cjkCount + latinWords + punctCount,
    lines,
  };
}

/**
 * Extract navigable headings and chapter blueprint bullets from markdown text.
 */
export function extractHeadings(content) {
  const text = String(content ?? "").replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  const headings = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (trimmed.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !trimmed) continue;

    const mdHeading = trimmed.match(/^(#{1,4})\s+(.+?)\s*#*$/);
    if (mdHeading) {
      headings.push({
        line: i + 1,
        level: mdHeading[1].length,
        title: mdHeading[2].trim(),
      });
      continue;
    }

    const seqBracket = trimmed.match(/^【([^】]{2,48})】/);
    if (seqBracket) {
      headings.push({
        line: i + 1,
        level: 3,
        title: seqBracket[1].trim(),
      });
      continue;
    }

    const volBullet = trimmed.match(/^[-*]\s+(第[零〇一二两兩三四五六七八九十百千万\d]+[卷篇部][^\n]{0,40})/);
    if (volBullet) {
      headings.push({
        line: i + 1,
        level: 3,
        title: volBullet[1].replace(/（[^）]*$/, "").trim(),
      });
      continue;
    }

    const chBullet = trimmed.match(/^[-*]\s+(第\s*[零〇一二两兩三四五六七八九十百千万\d]+\s*章[：:\s][^（(\n]{1,36})/);
    if (chBullet) {
      headings.push({
        line: i + 1,
        level: 4,
        title: chBullet[1].trim(),
      });
    }
  }

  return headings.slice(0, 300);
}

/**
 * Resolve a workspace-relative path safely inside `cwd`, rejecting traversal
 * and symlink escape.
 */
export function resolveConfinedPath(cwd, relPath, { allowMissing = false } = {}) {
  if (!cwd || typeof cwd !== "string" || !isAbsolute(cwd)) {
    throw new Error("无效的工作区路径");
  }
  const cleanRel = normalizeRelPath(relPath);
  if (!cleanRel) throw new Error("文件路径不能为空");
  if (cleanRel.includes("\0")) throw new Error("非法文件路径");

  const realRoot = realpathSync(cwd);
  const abs = resolve(realRoot, cleanRel);
  const rel = relative(realRoot, abs);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error("路径超出当前工作区范围");
  }

  const segments = rel.split(sep);
  if (segments.some((seg) => seg.startsWith("."))) {
    throw new Error("不允许访问隐藏目录或隐藏文件");
  }

  let checkPath = abs;
  if (!allowMissing) {
    checkPath = realpathSync(abs);
  } else {
    // Walk up until an existing ancestor is found, ensure it is inside realRoot.
    let probe = abs;
    while (probe !== realRoot) {
      try {
        checkPath = realpathSync(probe);
        break;
      } catch {
        const parent = dirname(probe);
        if (parent === probe) break;
        probe = parent;
      }
    }
  }
  const confinedRel = relative(realRoot, checkPath);
  if (confinedRel.startsWith("..") || isAbsolute(confinedRel)) {
    throw new Error("目标路径指向工作区外部");
  }

  return {
    root: realRoot,
    abs,
    relPath: rel.split(sep).join("/"),
  };
}

function isAllowedTextFile(name) {
  if (!name || name.startsWith(".")) return false;
  return ALLOWED_EXTS.has(extname(name).toLowerCase());
}

function shouldSkipDir(name) {
  if (!name || name.startsWith(".")) return true;
  if (IGNORED_DIRS.has(name)) return true;
  if (name.startsWith("旧版") || name.startsWith("备份")) return true;
  return false;
}

function toFileEntry(root, absPath, category) {
  try {
    const st = statSync(absPath);
    if (!st.isFile() || st.size > MAX_FILE_BYTES) return null;
    const relPath = relative(root, absPath).split(sep).join("/");
    const name = basename(absPath);
    const chapterNum = category === "chapter" ? extractChapterNumber(name) : null;
    return {
      relPath,
      name,
      title: formatChapterLabel(name),
      category,
      chapterNum,
      size: st.size,
      mtimeMs: st.mtimeMs,
    };
  } catch {
    return null;
  }
}

function referenceRank(name) {
  const stem = basename(name, extname(name));
  const idx = REFERENCE_PRIORITY.findIndex((prefix) => stem.startsWith(prefix));
  return idx === -1 ? REFERENCE_PRIORITY.length : idx;
}

function scanSubdirFiles(root, dirAbs, category, maxDepth = 2) {
  const results = [];
  function walk(current, depth) {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".")) continue;
      const full = join(current, ent.name);
      if (ent.isDirectory()) {
        if (depth < maxDepth && !shouldSkipDir(ent.name)) {
          walk(full, depth + 1);
        }
      } else if (ent.isFile() && isAllowedTextFile(ent.name)) {
        const item = toFileEntry(root, full, category);
        if (item) results.push(item);
      }
    }
  }
  walk(dirAbs, 0);
  return results;
}

/**
 * Scan a novel workspace and group writing files into chapters, outlines, and references.
 */
export function scanWritingWorkspace(cwd) {
  if (!cwd || typeof cwd !== "string" || !isAbsolute(cwd)) {
    return {
      chapters: [],
      outlines: [],
      references: [],
      chapterDir: "正文",
      watchDirs: [],
    };
  }

  let realRoot;
  try {
    realRoot = realpathSync(cwd);
  } catch {
    return {
      chapters: [],
      outlines: [],
      references: [],
      chapterDir: "正文",
      watchDirs: [],
    };
  }

  const chapters = [];
  const outlines = [];
  const references = [];
  const watchDirs = new Set([realRoot]);
  let detectedChapterDir = null;

  let topEntries;
  try {
    topEntries = readdirSync(realRoot, { withFileTypes: true });
  } catch {
    return {
      chapters: [],
      outlines: [],
      references: [],
      chapterDir: "正文",
      watchDirs: [realRoot],
    };
  }

  for (const ent of topEntries) {
    if (ent.name.startsWith(".")) continue;
    const full = join(realRoot, ent.name);

    if (ent.isDirectory()) {
      const lower = ent.name.toLowerCase();
      if (CHAPTER_DIR_NAMES.has(ent.name) || CHAPTER_DIR_NAMES.has(lower)) {
        if (!detectedChapterDir) detectedChapterDir = ent.name;
        watchDirs.add(full);
        chapters.push(...scanSubdirFiles(realRoot, full, "chapter", 2));
      } else if (OUTLINE_DIR_NAMES.has(ent.name) || OUTLINE_DIR_NAMES.has(lower)) {
        watchDirs.add(full);
        outlines.push(...scanSubdirFiles(realRoot, full, "outline", 2));
      }
      continue;
    }

    if (!ent.isFile() || !isAllowedTextFile(ent.name)) continue;

    if (CHAPTER_ROOT_FILE_RE.test(ent.name)) {
      const item = toFileEntry(realRoot, full, "chapter");
      if (item) chapters.push(item);
    } else if (OUTLINE_FILE_RE.test(ent.name)) {
      const item = toFileEntry(realRoot, full, "outline");
      if (item) outlines.push(item);
    } else {
      const item = toFileEntry(realRoot, full, "reference");
      if (item) references.push(item);
    }
  }

  chapters.sort(compareChapterFiles);
  outlines.sort((a, b) => {
    const aBlueprint = a.name.includes("章节蓝图") ? 0 : a.name.includes("大纲") ? 1 : 2;
    const bBlueprint = b.name.includes("章节蓝图") ? 0 : b.name.includes("大纲") ? 1 : 2;
    if (aBlueprint !== bBlueprint) return aBlueprint - bBlueprint;
    return a.relPath.localeCompare(b.relPath, "zh-CN", { numeric: true });
  });
  references.sort((a, b) => {
    const ra = referenceRank(a.name);
    const rb = referenceRank(b.name);
    if (ra !== rb) return ra - rb;
    return a.relPath.localeCompare(b.relPath, "zh-CN", { numeric: true });
  });

  return {
    chapters,
    outlines,
    references,
    chapterDir: detectedChapterDir ?? "正文",
    watchDirs: [...watchDirs],
  };
}

/**
 * Read a confined text file with metadata, writing stats, and navigable headings.
 */
export function readWritingFile(cwd, relPath) {
  const target = resolveConfinedPath(cwd, relPath, { allowMissing: false });
  const st = statSync(target.abs);
  if (!st.isFile()) throw new Error("目标不是文件");
  if (st.size > MAX_FILE_BYTES) {
    throw new Error(`文件超过 ${(MAX_FILE_BYTES / (1024 * 1024)).toFixed(0)}MB 上限，暂不支持在此编辑`);
  }
  const content = readFileSync(target.abs, "utf8");
  return {
    relPath: target.relPath,
    absPath: target.abs,
    name: basename(target.abs),
    title: formatChapterLabel(target.abs),
    content,
    hash: hashText(content),
    mtimeMs: st.mtimeMs,
    size: st.size,
    stats: countWritingStats(content),
    headings: extractHeadings(content),
  };
}

/**
 * Atomically write text content to a confined workspace file.
 */
export function writeWritingFile(cwd, relPath, content) {
  if (typeof content !== "string") {
    throw new Error("文件内容必须是字符串");
  }
  const bytes = Buffer.byteLength(content, "utf8");
  if (bytes > MAX_FILE_BYTES) {
    throw new Error(`内容超过 ${(MAX_FILE_BYTES / (1024 * 1024)).toFixed(0)}MB 上限`);
  }
  const target = resolveConfinedPath(cwd, relPath, { allowMissing: true });
  mkdirSync(dirname(target.abs), { recursive: true });
  const tmpPath = `${target.abs}.dsh-ws-${process.pid}-${Date.now()}.tmp`;
  writeFileSync(tmpPath, content, "utf8");
  renameSync(tmpPath, target.abs);

  const st = statSync(target.abs);
  return {
    relPath: target.relPath,
    absPath: target.abs,
    name: basename(target.abs),
    title: formatChapterLabel(target.abs),
    content,
    hash: hashText(content),
    mtimeMs: st.mtimeMs,
    size: st.size,
    stats: countWritingStats(content),
    headings: extractHeadings(content),
  };
}

function sanitizeFilenamePart(raw) {
  return String(raw ?? "")
    .trim()
    .replace(/[\\/:*?"<>|\0]+/g, "_")
    .replace(/\s+/g, " ")
    .slice(0, 80);
}

/**
 * Create a new chapter file inside the workspace's chapter directory.
 */
export function createChapterFile(cwd, { title, dir, initialContent } = {}) {
  const tree = scanWritingWorkspace(cwd);
  const targetDir = sanitizeFilenamePart(dir || tree.chapterDir || "正文") || "正文";

  const maxChapter = tree.chapters.reduce((max, item) => {
    return item.chapterNum !== null && item.chapterNum > max ? item.chapterNum : max;
  }, 0);
  const nextNum = maxChapter + 1;
  const padded = String(nextNum).padStart(3, "0");

  const cleanTitle = sanitizeFilenamePart(title);
  let fileName;
  if (!cleanTitle) {
    fileName = `第${padded}章.md`;
  } else if (/^第\s*[\d零〇一二两兩三四五六七八九十百千万]+\s*[章话回节]/.test(cleanTitle)) {
    fileName = cleanTitle.endsWith(".md") || cleanTitle.endsWith(".txt")
      ? cleanTitle
      : `${cleanTitle}.md`;
  } else {
    const stem = cleanTitle.replace(/\.(md|txt)$/i, "");
    fileName = `第${padded}章_${stem}.md`;
  }

  const relPath = normalizeRelPath(`${targetDir}/${fileName}`);
  const target = resolveConfinedPath(cwd, relPath, { allowMissing: true });
  try {
    statSync(target.abs);
    throw new Error(`文件已存在：${relPath}`);
  } catch (err) {
    if (err && err.code !== "ENOENT") throw err;
  }

  const heading = cleanTitle
    ? (/^第/.test(cleanTitle) ? cleanTitle.replace(/\.(md|txt)$/i, "") : `第${nextNum}章 ${cleanTitle.replace(/\.(md|txt)$/i, "")}`)
    : `第${nextNum}章`;
  const body = typeof initialContent === "string" ? initialContent : `# ${heading}\n\n`;
  return writeWritingFile(cwd, relPath, body);
}

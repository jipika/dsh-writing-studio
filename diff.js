/**
 * Lightweight line-based unified diff utility for dsh-writing-studio.
 *
 * Zero external dependencies. Handles common prose edits cleanly with
 * prefix/suffix trimming and bounded LCS so large chapter or outline files
 * stay fast and never blow up memory.
 */

const MAX_LCS_CELLS = 160_000;
const DEFAULT_CONTEXT_LINES = 2;
const DEFAULT_MAX_PATCH_CHARS = 3600;

function splitLines(text) {
  if (!text) return [];
  const normalized = String(text).replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

/**
 * Compute edit ops ({ type: 'equal' | 'del' | 'add', line, oldLine, newLine })
 * between two line arrays.
 */
function computeLineOps(oldLines, newLines) {
  let prefix = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  const maxSuffix = minLen - prefix;
  while (
    suffix < maxSuffix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const ops = [];
  for (let i = 0; i < prefix; i += 1) {
    ops.push({ type: "equal", line: oldLines[i], oldLine: i + 1, newLine: i + 1 });
  }

  const midOld = oldLines.slice(prefix, oldLines.length - suffix);
  const midNew = newLines.slice(prefix, newLines.length - suffix);

  if (midOld.length === 0) {
    for (let j = 0; j < midNew.length; j += 1) {
      ops.push({ type: "add", line: midNew[j], oldLine: null, newLine: prefix + j + 1 });
    }
  } else if (midNew.length === 0) {
    for (let i = 0; i < midOld.length; i += 1) {
      ops.push({ type: "del", line: midOld[i], oldLine: prefix + i + 1, newLine: null });
    }
  } else if (midOld.length * midNew.length <= MAX_LCS_CELLS) {
    const m = midOld.length;
    const n = midNew.length;
    const stride = n + 1;
    const dp = new Uint32Array((m + 1) * stride);

    for (let i = m - 1; i >= 0; i -= 1) {
      const row = i * stride;
      const nextRow = (i + 1) * stride;
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midOld[i] === midNew[j]) {
          dp[row + j] = dp[nextRow + j + 1] + 1;
        } else {
          const down = dp[nextRow + j];
          const right = dp[row + j + 1];
          dp[row + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        ops.push({
          type: "equal",
          line: midOld[i],
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
        });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        ops.push({ type: "del", line: midOld[i], oldLine: prefix + i + 1, newLine: null });
        i += 1;
      } else {
        ops.push({ type: "add", line: midNew[j], oldLine: null, newLine: prefix + j + 1 });
        j += 1;
      }
    }
    while (i < m) {
      ops.push({ type: "del", line: midOld[i], oldLine: prefix + i + 1, newLine: null });
      i += 1;
    }
    while (j < n) {
      ops.push({ type: "add", line: midNew[j], oldLine: null, newLine: prefix + j + 1 });
      j += 1;
    }
  } else {
    // Huge rewrite fallback: represent middle span cleanly as del + add block.
    for (let i = 0; i < midOld.length; i += 1) {
      ops.push({ type: "del", line: midOld[i], oldLine: prefix + i + 1, newLine: null });
    }
    for (let j = 0; j < midNew.length; j += 1) {
      ops.push({ type: "add", line: midNew[j], oldLine: null, newLine: prefix + j + 1 });
    }
  }

  const oldTailStart = oldLines.length - suffix;
  const newTailStart = newLines.length - suffix;
  for (let k = 0; k < suffix; k += 1) {
    ops.push({
      type: "equal",
      line: oldLines[oldTailStart + k],
      oldLine: oldTailStart + k + 1,
      newLine: newTailStart + k + 1,
    });
  }

  return ops;
}

function buildHunks(ops, contextLines) {
  const changeIndices = [];
  for (let idx = 0; idx < ops.length; idx += 1) {
    if (ops[idx].type !== "equal") changeIndices.push(idx);
  }
  if (changeIndices.length === 0) return [];

  const ranges = [];
  for (const idx of changeIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    if (ranges.length === 0 || start > ranges[ranges.length - 1].end + 1) {
      ranges.push({ start, end });
    } else {
      ranges[ranges.length - 1].end = end;
    }
  }

  return ranges.map(({ start, end }) => {
    const slice = ops.slice(start, end + 1);
    let oldStart = 0;
    let newStart = 0;
    let oldCount = 0;
    let newCount = 0;

    for (const op of slice) {
      if (op.type === "equal" || op.type === "del") {
        if (oldStart === 0) oldStart = op.oldLine;
        oldCount += 1;
      }
      if (op.type === "equal" || op.type === "add") {
        if (newStart === 0) newStart = op.newLine;
        newCount += 1;
      }
    }

    if (oldStart === 0) {
      // Pure insertion at line 1 or after previous equal line
      const prev = start > 0 ? ops[start - 1] : null;
      oldStart = prev?.oldLine ?? 0;
    }
    if (newStart === 0) {
      const prev = start > 0 ? ops[start - 1] : null;
      newStart = prev?.newLine ?? 0;
    }

    const lines = slice.map((op) => {
      const prefix = op.type === "add" ? "+" : op.type === "del" ? "-" : " ";
      return `${prefix}${op.line}`;
    });

    return {
      header: `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`,
      oldStart,
      oldCount,
      newStart,
      newCount,
      lines,
    };
  });
}

/**
 * Compute a compact unified diff and change summary between two strings.
 */
export function computeDiff(before, after, options = {}) {
  const contextLines = Number.isInteger(options.contextLines)
    ? Math.max(0, options.contextLines)
    : DEFAULT_CONTEXT_LINES;
  const maxChars = Number.isInteger(options.maxChars)
    ? Math.max(200, options.maxChars)
    : DEFAULT_MAX_PATCH_CHARS;

  const a = String(before ?? "");
  const b = String(after ?? "");
  if (a === b) {
    return {
      changed: false,
      addedLines: 0,
      removedLines: 0,
      hunkCount: 0,
      patch: "",
      truncated: false,
      hunks: [],
    };
  }

  const oldLines = splitLines(a);
  const newLines = splitLines(b);
  const ops = computeLineOps(oldLines, newLines);

  let addedLines = 0;
  let removedLines = 0;
  for (const op of ops) {
    if (op.type === "add") addedLines += 1;
    else if (op.type === "del") removedLines += 1;
  }

  const hunks = buildHunks(ops, contextLines);
  const renderedBlocks = hunks.map((h) => [h.header, ...h.lines].join("\n"));
  let patch = renderedBlocks.join("\n");
  let truncated = false;

  if (patch.length > maxChars) {
    truncated = true;
    const headLen = Math.floor(maxChars * 0.78);
    const tailLen = Math.max(0, maxChars - headLen - 48);
    const head = patch.slice(0, headLen).trimEnd();
    const tail = tailLen > 60 ? patch.slice(patch.length - tailLen).trimStart() : "";
    patch = tail
      ? `${head}\n... (中间改动较长已省略，完整内容以磁盘最新文件为准) ...\n${tail}`
      : `${head}\n... (后续改动较长已省略，完整内容以磁盘最新文件为准)`;
  }

  return {
    changed: addedLines > 0 || removedLines > 0 || a !== b,
    addedLines,
    removedLines,
    hunkCount: hunks.length,
    patch,
    truncated,
    hunks: hunks.slice(0, 24),
  };
}

"use strict";

function findBlock(content, start, end) {
  const markers = [];
  for (const match of content.matchAll(/^[^\r\n]+/gm)) {
    const line = match[0].trim();
    if (line === start || line === end) {
      const from = match.index + (match.index === 0 && content.startsWith("\uFEFF") ? 1 : 0);
      markers.push({ line, from, to: match.index + match[0].length });
    }
  }
  if (markers.length === 0) return null;
  if (markers.length !== 2 || markers[0].line !== start || markers[1].line !== end) {
    throw new Error(`托管区标记不完整、重复或顺序错误: ${start} / ${end}`);
  }
  return { from: markers[0].from, to: markers[1].to };
}

function removeManagedBlock(content, start, end) {
  const block = findBlock(content, start, end);
  if (!block) return content;
  const before = content.slice(0, block.from);
  const after = content.slice(block.to);
  if (!before.trim()) return before + after.replace(/^(?:\r?\n){1,2}/, "");
  if (!after.trim()) return before.replace(/(\r?\n)\r?\n$/, "$1") + after.replace(/^\r?\n/, "");
  // 连续托管区之间各有一个分隔空行，移除中间区块时只保留一份。
  if (/\r?\n\r?\n$/.test(before) && /^\r?\n\r?\n/.test(after)) return before + after.replace(/^\r?\n\r?\n/, "");
  return before + after.replace(/^\r?\n/, "");
}

function updateManagedBlock(content, start, end, body, position = "append") {
  const block = findBlock(content, start, end);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const wrapped = [start, body.trim().replace(/\r?\n/g, eol), end].join(eol);
  findBlock(wrapped, start, end);
  if (block) {
    // String.replace 的替换串会解释 $&、$$ 等字符，可能改变密码或脚本内容。
    return content.slice(0, block.from) + wrapped + content.slice(block.to);
  }
  const bom = content.startsWith("\uFEFF") ? "\uFEFF" : "";
  if (!content.trim()) return bom + wrapped + eol;
  if (position === "prepend") return bom + wrapped + eol + eol + content.slice(bom.length);
  return content + (content.endsWith("\n") ? "" : eol) + eol + wrapped + eol;
}

module.exports = { findBlock, removeManagedBlock, updateManagedBlock };

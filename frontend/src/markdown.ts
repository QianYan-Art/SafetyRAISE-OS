const MARKDOWN_TABLE_SEPARATOR = /\|\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|/;
const COLLAPSED_TABLE_ROW = /\|\s*\|(?=\s*(?:\*\*|`|[0-9A-Za-z\u4e00-\u9fa5]))/g;
const SPACED_STRONG_LABEL = /\*\*\s*([^\n*]+?[：:])\s+\*\*(?=\S)/g;
const TIGHT_STRONG_LABEL = /\*\*([^\n*]+?[：:])\*\*(?=\S)/g;

export function normalizeMarkdownForDisplay(source: string): string {
  // 围栏内的示例和行内代码按原文保留。只修复正文，避免把表格中的换行拆成新行。
  if (!source) return "";
  const wrapped = /^`{3}(?:markdown|md)[ \t]*\r?\n([\s\S]*?)\r?\n`{3}$/i.exec(source.trim());
  const markdown = wrapped && !/^`{3}/m.test(wrapped[1]) ? wrapped[1] : source;
  const literals: string[] = [];
  let token = "MD_LITERAL_";
  while (source.includes(token)) token += "_";
  // 在 Markdown 解析之前保护公式的反斜线、下划线和竖线。保留原始定界符，不推断数学含义。
  const protectedSource = markdown.replace(/^( {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\2[ \t]*\r?$|(`+)[^`\n]+?\3|^ {0,3}(?:\$\$[^`]*?\$\$|\\\[[^`]*?\\\])[ \t]*\r?$|\\\([^`\n]*?\\\)|(?<![\\$])\$(?![\s$])[^\n$`]+?(?<![\\\s])\$(?!\$)/gm,
    (value: string, indent, _fence, inline, offset: number) => {
      if (indent !== undefined || inline) return token + literals.push(value) + ";";
      const math = value.trim();
      const block = math.startsWith("$$") || math.startsWith("\\[");
      const line = markdown.slice(markdown.lastIndexOf("\n", offset) + 1, offset);
      const text = line.includes("|") ? math.replace(/(?<!\\)\|/g, "\\|") : math;
      return token + literals.push(block ? "```math\n" + math + "\n```" : "`" + text + "`") + ";";
    });
  let content = protectedSource
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .trim();
  if (!content) {
    return "";
  }

  content = content
    .replace(SPACED_STRONG_LABEL, "**$1** ")
    .replace(TIGHT_STRONG_LABEL, "**$1** ");

  // 修复模型输出的 ATX 标题缺空格（`#标题` → `# 标题`）。CommonMark 要求 `#` 后必须有空格
  // 才识别为标题，否则会被当成普通文本、`#` 字面漏出。跳过围栏代码块，避免误伤 shell 注释等。
  let inFence = false;
  content = content
    .split("\n")
    .map((line) => {
      if (/^\s{0,3}(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) {
        return line;
      }
      return line.replace(/^(\s{0,3})(#{1,6})(?=[^#\s])/, "$1$2 ");
    })
    .join("\n");

  const repairedLines = content.split("\n").flatMap((rawLine) => {
    if (rawLine.split("|").length >= 7 && MARKDOWN_TABLE_SEPARATOR.test(rawLine)) {
      return rawLine
        .replace(/(\|\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|)\s*(?=\|)/, "$1\n")
        .replace(COLLAPSED_TABLE_ROW, "|\n| ")
        .split("\n");
    }
    return [rawLine];
  });

  content = repairedLines.join("\n");
  const lines = content.split("\n");
  const padded: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();
    const nextLine = lines[index + 1]?.trim() ?? "";
    const isTableHeader = trimmed.startsWith("|") && nextLine.startsWith("|") && MARKDOWN_TABLE_SEPARATOR.test(nextLine);
    const isTableLine = trimmed.startsWith("|");

    if (isTableHeader && padded.length > 0 && padded[padded.length - 1].trim()) {
      padded.push("");
    }

    padded.push(line);

    if (!isTableLine && !trimmed.includes("|") && index > 0 && lines[index - 1].trim().startsWith("|") && trimmed) {
      padded.splice(padded.length - 1, 0, "");
    }
  }
  return padded.join("\n").trim().replace(new RegExp(token + "(\\d+);", "g"),
    (_, index) => literals[Number(index) - 1]);
}

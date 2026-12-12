import re
from collections.abc import Callable, Iterator


_REASONING_TAG_PATTERN = re.compile(
    r"<(?P<tag>think|reasoning|analysis)\b[^>]*>.*?</(?P=tag)>\s*",
    re.DOTALL | re.IGNORECASE,
)
_UNCLOSED_REASONING_TAG_PATTERN = re.compile(
    r"<(?:think|reasoning|analysis)\b[^>]*>.*$",
    re.DOTALL | re.IGNORECASE,
)
_REASONING_FENCE_PATTERN = re.compile(
    r"```(?:thinking|reasoning|analysis|thoughts?)\b[^\n]*\n?(.*?)```",
    re.DOTALL | re.IGNORECASE,
)
_UNCLOSED_REASONING_FENCE_PATTERN = re.compile(
    r"```(?:thinking|reasoning|analysis|thoughts?)\b[^\n]*\n?.*$",
    re.DOTALL | re.IGNORECASE,
)
_FENCE_OPEN = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
_INLINE_CODE = re.compile(r"(`+)[^`\n]+?\1")
_HEADING_PATTERN = re.compile(r"^(#{1,6})\s+(.+?)\s*$", re.MULTILINE)
_HTML_BREAK_PATTERN = re.compile(r"(?i)<br\s*/?>")
_TABLE_SEPARATOR_ROW_PATTERN = re.compile(r"\|\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|")
_COLLAPSED_TABLE_ROW_PATTERN = re.compile(
    r"(?<=\|)\s*\|\s*(?=(?:\*\*|`|[0-9A-Za-z\u4e00-\u9fa5]))"
)
_THEMATIC_BREAK_PATTERN = re.compile(r"^(?:-{3,}|\*{3,}|_{3,})\s*$")
_ORDERED_LIST_PATTERN = re.compile(r"^\d+[.)]\s+")
_UNORDERED_LIST_PATTERN = re.compile(r"^[-*+]\s+")
_STANDALONE_BOLD_HEADING_PATTERN = re.compile(
    r"^\*\*(?P<title>.+?)\*\*\s*[：:]\s*$"
)
_SPACED_STRONG_LABEL_PATTERN = re.compile(r"\*\*\s*([^\n*]+?[：:])\s+\*\*(?=\S)")
_TIGHT_STRONG_LABEL_PATTERN = re.compile(r"\*\*([^\n*]+?[：:])\*\*(?=\S)")


def sanitize_model_text(text: str) -> str:
    content = (text or "").replace("\ufeff", "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not content:
        return ""

    content = _REASONING_TAG_PATTERN.sub("", content)
    content = _UNCLOSED_REASONING_TAG_PATTERN.sub("", content)
    content = _REASONING_FENCE_PATTERN.sub("", content)
    content = _UNCLOSED_REASONING_FENCE_PATTERN.sub("", content)
    return content.strip()


def sanitize_markdown_output(text: str) -> str:
    content = sanitize_model_text(text)
    if not content:
        return ""

    # 仅拆整篇外壳，不能把正文内的 Markdown 示例当成最终报告。
    blocks = list(_fenced_blocks(content))
    if len(blocks) == 1:
        start, end, language, closed = blocks[0]
        if closed and start == 0 and end == len(content) and language in {"", "md", "markdown"}:
            content = content.partition("\n")[2].rpartition("\n")[0].strip()
    if not content:
        return ""

    masked, restore = _protect_literals(content)
    normalized = _repair_markdown_structure(masked)
    if not re.search(r"^#\s+.+$", normalized, re.MULTILINE):
        normalized = f"# 交通事故分析报告\n\n{normalized}"
    return restore(normalized.strip())


def _fenced_blocks(content: str) -> Iterator[tuple[int, int, str, bool]]:
    """按原文偏移返回代码块，闭合标记必须与起始标记同类且不短于它。"""
    marker = ""
    offset = 0
    for line in content.splitlines(keepends=True):
        if not marker:
            match = _FENCE_OPEN.match(line)
            if match:
                marker = match[1]
                language = match[2].strip().lower()
                start = offset
        else:
            closing = line.strip()
            if len(closing) >= len(marker) and not closing.strip(marker[0]):
                yield start, offset + len(line.rstrip("\n")), language, True
                marker = ""
        offset += len(line)
    if marker:
        yield start, len(content), language, False


def _protect_literals(content: str) -> tuple[str, Callable[[str], str]]:
    # 结构整理与章节拆分都跳过代码。批量替换避免逐段扫描长报告。
    token = "REPORTLITERAL"
    while token in content:
        token += "X"
    literals: list[str] = []

    def keep(value: str) -> str:
        literals.append(value)
        return f"{token}{len(literals)};"

    parts = []
    offset = 0
    for start, end, _, _ in _fenced_blocks(content):
        parts.append(_INLINE_CODE.sub(lambda m: keep(m[0]), content[offset:start]))
        parts.append("\n\n" + keep(content[start:end]) + "\n\n")
        offset = end
    parts.append(_INLINE_CODE.sub(lambda m: keep(m[0]), content[offset:]))

    def restore(value: str) -> str:
        return re.sub(token + r"(\d+);", lambda m: literals[int(m[1]) - 1], value)

    return "".join(parts), restore


def split_markdown_sections(markdown: str) -> list[dict[str, str]]:
    content = (markdown or "").strip()
    if not content:
        return []

    content, restore = _protect_literals(content)
    matches = list(_HEADING_PATTERN.finditer(content))
    if not matches:
        return [{"title": "正文", "content": restore(content.strip())}]

    sections: list[dict[str, str]] = []
    for index, match in enumerate(matches):
        start = match.end()
        end = matches[index + 1].start() if index + 1 < len(matches) else len(content)
        title = match.group(2).strip()
        body = _strip_section_separators(content[start:end].strip())
        section_content = body if body else match.group(0).strip()
        sections.append({"title": restore(title), "content": restore(section_content)})
    return sections


def _repair_markdown_structure(content: str) -> str:
    normalized = "\n".join(
        line if "|" in line else _HTML_BREAK_PATTERN.sub("\n", line)
        for line in content.split("\n")
    )
    normalized = normalized.replace("\u00a0", " ")
    normalized = _normalize_strong_labels(normalized)
    normalized = _promote_standalone_headings(normalized)
    normalized = _repair_collapsed_table_rows(normalized)
    normalized = _normalize_markdown_blocks(normalized)
    return normalized.strip()


def _normalize_strong_labels(content: str) -> str:
    normalized = _SPACED_STRONG_LABEL_PATTERN.sub(r"**\1** ", content)
    normalized = _TIGHT_STRONG_LABEL_PATTERN.sub(r"**\1** ", normalized)
    return normalized


def _repair_collapsed_table_rows(content: str) -> str:
    repaired_lines: list[str] = []
    for raw_line in content.split("\n"):
        line = raw_line
        if raw_line.count("|") >= 6 and _TABLE_SEPARATOR_ROW_PATTERN.search(raw_line):
            line = _TABLE_SEPARATOR_ROW_PATTERN.sub(
                lambda match: f"{match.group(0)}\n",
                raw_line,
                1,
            )
            line = _COLLAPSED_TABLE_ROW_PATTERN.sub("|\n| ", line)
        repaired_lines.extend(line.splitlines())
    return "\n".join(repaired_lines)


def _promote_standalone_headings(content: str) -> str:
    promoted_lines: list[str] = []
    for raw_line in content.split("\n"):
        stripped = raw_line.strip()
        match = _STANDALONE_BOLD_HEADING_PATTERN.fullmatch(stripped)
        if match:
            title = (match.group("title") or "").strip()
            if title:
                promoted_lines.append(f"## {title}")
                continue
        promoted_lines.append(raw_line.rstrip())
    return "\n".join(promoted_lines)


def _normalize_markdown_blocks(content: str) -> str:
    lines = content.split("\n")
    blocks: list[str] = []
    paragraph_lines: list[str] = []
    index = 0

    def flush_paragraph() -> None:
        nonlocal paragraph_lines
        if not paragraph_lines:
            return
        blocks.append("\n".join(paragraph_lines).strip())
        paragraph_lines = []

    while index < len(lines):
        raw_line = lines[index].rstrip()
        stripped = raw_line.strip()

        if not stripped:
            flush_paragraph()
            index += 1
            continue

        if _is_heading_like_line(stripped) or _THEMATIC_BREAK_PATTERN.fullmatch(stripped):
            flush_paragraph()
            blocks.append(stripped)
            index += 1
            continue

        # GFM 允许表格省略首尾竖线，单元格内的句号不应触发段落分隔。
        next_line = lines[index + 1].strip() if index + 1 < len(lines) else ""
        table_header = "|" in stripped and "|" in next_line and all(
            re.fullmatch(r":?-+:?", cell.strip()) for cell in next_line.strip("|").split("|")
        )
        if stripped.startswith("|") or table_header:
            flush_paragraph()
            table_lines = [stripped]
            index += 1
            while index < len(lines):
                candidate = lines[index].rstrip()
                candidate_stripped = candidate.strip()
                if not candidate_stripped.startswith("|") and not (table_header and "|" in candidate_stripped):
                    break
                table_lines.append(candidate_stripped)
                index += 1
            blocks.append("\n".join(table_lines).strip())
            continue

        if _is_list_line(stripped):
            flush_paragraph()
            list_lines = [raw_line]
            index += 1
            while index < len(lines):
                candidate = lines[index].rstrip()
                candidate_stripped = candidate.strip()
                if not candidate_stripped:
                    break
                if _is_list_line(candidate_stripped) or candidate.startswith("  ") or candidate.startswith("\t"):
                    list_lines.append(candidate)
                    index += 1
                    continue
                break
            blocks.append("\n".join(list_lines).strip())
            continue

        if stripped.startswith(">"):
            flush_paragraph()
            quote_lines = [stripped]
            index += 1
            while index < len(lines):
                candidate = lines[index].rstrip()
                candidate_stripped = candidate.strip()
                if not candidate_stripped.startswith(">"):
                    break
                quote_lines.append(candidate_stripped)
                index += 1
            blocks.append("\n".join(quote_lines).strip())
            continue

        paragraph_lines.append(stripped)
        if (
            _line_ends_paragraph(stripped)
            or not next_line
            or _starts_new_block(next_line)
        ):
            flush_paragraph()
        index += 1

    flush_paragraph()
    return "\n\n".join(block for block in blocks if block.strip())


def _is_heading_like_line(line: str) -> bool:
    return bool(_HEADING_PATTERN.match(line))


def _is_list_line(line: str) -> bool:
    return bool(_UNORDERED_LIST_PATTERN.match(line) or _ORDERED_LIST_PATTERN.match(line))


def _starts_new_block(line: str) -> bool:
    return bool(
        _is_heading_like_line(line)
        or _THEMATIC_BREAK_PATTERN.fullmatch(line)
        or line.startswith("|")
        or line.startswith(">")
        or _is_list_line(line)
    )


def _line_ends_paragraph(line: str) -> bool:
    stripped = line.rstrip()
    if not stripped:
        return True
    if stripped.endswith(("。", "！", "？", "；", "：", ".", "!", "?", ";", ":", "”", "\"", "」", "]", "）", ")")):
        return True
    if stripped.endswith("**"):
        return True
    return False


def _strip_section_separators(content: str) -> str:
    if not content:
        return ""
    lines = content.split("\n")
    while lines and _THEMATIC_BREAK_PATTERN.fullmatch(lines[0].strip()):
        lines.pop(0)
    while lines and _THEMATIC_BREAK_PATTERN.fullmatch(lines[-1].strip()):
        lines.pop()
    return "\n".join(lines).strip()


def extract_message_text(content: object) -> str:
    """兼容纯文本和 OpenAI 分段内容，跳过非文字片段。"""
    if isinstance(content, str):
        return content.strip()
    if not isinstance(content, list):
        return ""
    return "\n".join(
        item["text"].strip() for item in content
        if isinstance(item, dict) and isinstance(item.get("text"), str) and item["text"].strip()
    )

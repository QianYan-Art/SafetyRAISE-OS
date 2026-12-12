"""离线索引和在线检索共用的 Python 分词，构建索引时由调用方排序。"""

import re


_STOP_WORDS = frozenset({
    "需要关注",
    "信息不足",
    "待核实",
    "page",
    "latest",
    "报告",
    "指出",
    "导致",
    "发生",
    "需要",
    "核对",
    "分析",
    "请求",
    "检索",
    "知识库",
})


def tokenize_text(text: str) -> set[str]:
    normalized = re.sub(r"\s+", " ", text).strip().lower()
    segments = re.findall(r"[\u4e00-\u9fff]{2,}|[a-z0-9_.:/-]{2,}", normalized)
    tokens: set[str] = set()
    for segment in segments:
        if segment in _STOP_WORDS:
            continue
        if all("\u4e00" <= char <= "\u9fff" for char in segment):
            tokens.add(segment)
            if len(segment) > 4:
                for size in (4, 3, 2):
                    for index in range(len(segment) - size + 1):
                        token = segment[index : index + size]
                        if token not in _STOP_WORDS:
                            tokens.add(token)
        elif not segment.isdigit():
            tokens.add(segment)
    return tokens

from app.core.model_output import sanitize_markdown_output, split_markdown_sections


def test_report_preserves_warnings_and_examples_without_leaking_reasoning():
    sample = "```markdown\n# 示例\n**速度：**原文<br>第二行\n```"
    raw = f"<think>内部草稿</think>待核实\n# 正式报告\n{sample}\n## 结论\n保留此段"
    report = sanitize_markdown_output(raw)
    assert "内部草稿" not in report
    assert "待核实" in report and sample in report and "保留此段" in report
    sections = split_markdown_sections(report)
    assert [section["title"] for section in sections] == ["正式报告", "结论"]
    assert sample in sections[0]["content"]


def test_large_table_keeps_empty_cells_breaks_and_inline_code():
    rows = [f"|{i}||甲<br>乙|`<br>`|" for i in range(3000)]
    raw = "\n".join(["# 记录", "|编号|地点|说明|示例|", "|---|---|---|---|", *rows])
    report = sanitize_markdown_output(f"```md\n{raw}\n```")
    assert report.splitlines()[-len(rows):] == rows
    assert sanitize_markdown_output(report) == report
    compact = "编号 | 说明\n--- | ---\n1 | 待核实。\n2 | 甲<br>乙"
    assert compact in sanitize_markdown_output(compact)

from pathlib import Path
import re


def test_original_report_template_keeps_business_inputs_without_length_targets():
    """仅验证提示词静态契约，不代表真实模型质量通过。"""
    root = Path(__file__).resolve().parents[2]
    text = (root / "config" / "report_prompt.md").read_text(encoding="utf-8")
    for placeholder in (
        "{在这里粘贴指导意见JSON}",
        "{在这里粘贴结构化事故信息JSON}",
        "{在这里粘贴事故信息关键锚点摘要}",
    ):
        assert placeholder in text
    assert "不设目标字数、最低篇幅或最低段落数" in text
    assert "写长" not in text
    assert "6000-9000" not in text
    assert re.search(r"(?:至少|不少于)\s*\d+\s*个(?:自然段|分段)", text) is None
    assert "引用法律必须实际阅读条文原文" in text


def test_vision_repair_keeps_materials_and_literal_slot_in_filename():
    from types import SimpleNamespace
    from unittest.mock import Mock
    from app.services.input_generation_service import InputGenerationService, FRAME_MANIFEST_PLACEHOLDER

    config = Path(__file__).resolve().parents[2] / "config"
    provider = Mock()
    provider.generate.return_value = '{"事故标题":"核对"}'
    service = InputGenerationService(SimpleNamespace(
        input_generation_prompt_file=config / "input_generation_prompt.md",
        input_generation_template_file=config / "input_accident_template.json",
    ), provider)
    materials = service._render_generation_prompt({}, [], {"文件名": FRAME_MANIFEST_PLACEHOLDER})
    assert f'"文件名": "{FRAME_MANIFEST_PLACEHOLDER}"' in materials
    result, _ = service._parse_vision_json("无效", "遵循规则", materials, [Path("a.jpg")], ["现场"])
    assert result["事故标题"] == "核对"
    retry = provider.generate.call_args.kwargs
    assert materials in retry["user_prompt"] and materials not in retry["system_prompt"]
    assert retry["image_captions"] == ["现场"] and retry["image_paths"] == [Path("a.jpg")]


def test_supplement_topics_do_not_send_personal_details_to_search():
    from app.report_harness.business_workflow import BusinessWorkflow

    workflow = BusinessWorkflow("expert", "report")
    query = workflow.initial_query({"事故标题": "碰撞"}, [{"text": "张某在人行横道附近让行"}])
    assert "人行横道" in query and "让行" in query and "张某" not in query

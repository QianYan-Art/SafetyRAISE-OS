import { createPortal } from "react-dom";
import { forwardRef, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from "react";
import { ReportMarkdown } from "./ReportMarkdown";
import { Check, Download, FileText, Pencil, Play, RotateCw, Square, Trash2, X } from "lucide-react";
import {
  authorizeReportRun, cancelReportRun, createReportRun, downloadReportRunExport,
  executeReportRunStream, fetchAuthorizationPreview, fetchReportEvidence,
  fetchReportRun, fetchReportRunCandidate, fetchReportRunEvents, fetchReportRunMaterials, formatApiErrorMessage, listReportRuns,
  resumeReportRunStream, saveReportEvidence,
} from "./api";
import {
  buildAuthorizationPayload, createEmptyEvidenceRecord, createEvidenceId,
  parseAccidentData, RUN_TERMINAL_STATES,
} from "./reportRun";
import { ReportFeedback, type FeedbackState } from "./ReportFeedback";
import { ReportReferences } from "./ReportReferences";
import { EXPORT_NOTICES } from "./feedbackOptions";
import type { ReportProgressSummary } from "./ReportProgressCard";
import { formatDuration, summarizeReportProgress } from "./reportProgress";
import type {
  ReportEvidenceResponse, ReportExportFormat, ReportExportKind, ReportRunCandidate, ReportRunEvent, ReportRunMaterials, ReportRunView,
} from "./types";
import "./integratedReport.css";

const EXPORT_FORMATS: ReadonlyArray<{ format: ReportExportFormat; label: string }> = [
  { format: "docx", label: "Word" }, { format: "pdf", label: "PDF" }, { format: "md", label: "MD" },
];

/** 下载方式以后端导出策略为准；旧后端没有 export_kind 时，只有正式资格可下载。 */
function exportKindOf(run: ReportRunView): ReportExportKind | null {
  if (run.export_kind !== undefined) return run.export_kind;
  return run.state === "published" && run.formal_export_eligible ? "formal" : null;
}

/** 专家指导为嵌套对象，逐层展开为标题与条目，不改写模型原文。 */
function GuidanceTree({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === "") return null;
  if (Array.isArray(value)) {
    return <ul>{value.map((item, index) => <li key={index}><GuidanceTree value={item} /></li>)}</ul>;
  }
  if (typeof value === "object") {
    return <dl>{Object.entries(value as Record<string, unknown>).map(([key, item]) => <div key={key} className="report-guidance-entry">
      <dt>{key}</dt>
      <dd><GuidanceTree value={item} /></dd>
    </div>)}</dl>;
  }
  return <>{String(value)}</>;
}

/** 历史列表没有逐份读取审查问题，按终止原因给出与状态行一致的称呼。 */
function historyLabel(item: ReportRunView): string {
  if (item.terminal_reason === "budget_exhausted") return labels.budget_exhausted;
  if (item.state === "needs_review" && item.terminal_reason === "invalid_review_or_candidate") return "未通过独立审查";
  return labels[item.state] ?? item.state;
}

export interface IntegratedReportHandle {
  generate: (json: string) => Promise<void>;
  cancel: () => Promise<void>;
  checkEvidence: () => boolean;
  confirmFeedbackLeave: () => boolean;
  hasUnsavedChanges: () => boolean;
  isTransitionBlocked: () => boolean;
}

type ReportTab = "report" | "guidance" | "references" | "evidence";

const labels: Record<string, string> = {
  queued: "等待生成", preparing: "分析事故并检索依据", generating: "撰写报告",
  checking: "核查事实与法律依据", revising: "修改并复查报告", published: "报告已完成",
  needs_review: "报告仍有待解决的问题", suspended: "生成已暂停",
  cancelled: "已停止", failed: "生成失败", budget_exhausted: "本次额度已用完",
};

export const IntegratedReport = forwardRef<IntegratedReportHandle, {
  sessionId: string;
  onPersistDraft: (sessionId: string, json: string) => Promise<void>;
  onBusyChange: (busy: boolean) => void;
  onActiveChange?: (active: boolean) => void;
  onCancellingChange?: (cancelling: boolean) => void;
  onStatusChange?: (label: string) => void;
  onProgressChange?: (progress: ReportProgressSummary | null) => void;
  errorHost?: HTMLDivElement | null;
  evidenceHost?: HTMLDivElement | null;
  hasDraft?: boolean;
  onPrepare?: () => void;
  onShowActivity?: () => void;
  activityOpen?: boolean;
  onRunsLoaded?: (hasRuns: boolean) => void;
}>(function IntegratedReport({ sessionId, onPersistDraft, onBusyChange, onActiveChange, onCancellingChange, onStatusChange, onProgressChange, onRunsLoaded, errorHost, evidenceHost, hasDraft = true, onPrepare, onShowActivity, activityOpen }, ref) {
  const fieldId = useId();
  const [feedbackState, setFeedbackState] = useState<FeedbackState>("clean");
  function confirmFeedbackLeave() {
    if (feedbackState === "saving") {
      window.alert("质量反馈正在保存，请稍后再试。");
      return false;
    }
    return feedbackState === "clean" || window.confirm("质量反馈尚未保存，确定放弃修改并继续吗？");
  }
  const [run, setRun] = useState<ReportRunView | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const cancellationPending = useRef(false);
  const [history, setHistory] = useState<ReportRunView[]>([]);
  const [candidate, setCandidate] = useState<ReportRunCandidate | null>(null);
  const [evidence, setEvidence] = useState<ReportEvidenceResponse | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState("");
  const [locator, setLocator] = useState("");
  const [text, setText] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [retryUnknown, setRetryUnknown] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const alive = useRef(true);
  const running = useRef(false);
  const currentId = useRef<string | null>(null);
  const versions = useRef(new Map<string, number>());
  const readSequence = useRef(0);
  const stream = useRef<AbortController | null>(null);
  const [events, setEvents] = useState<ReportRunEvent[]>([]);
  const eventRun = useRef<string | null>(null);
  const eventSeq = useRef(0);
  const eventRead = useRef<{ id: string; until: number } | null>(null);
  const materialsRef = useRef<{ runId: string; value: ReportRunMaterials } | null>(null);
  const candidateKeyRef = useRef("");
  const runReads = useRef(0);
  const [now, setNow] = useState(() => Date.now());
  const [tab, setTab] = useState<ReportTab>("report");
  const [materials, setMaterials] = useState<{ runId: string; value: ReportRunMaterials } | null>(null);
  const active = Boolean(run && !RUN_TERMINAL_STATES.has(run.state) && run.state !== "suspended");
  const openIssues = candidate?.review_result?.issues?.filter((item) => item.status !== "resolved") ?? [];
  const statusLabel = cancelling ? "正在停止"
    : run?.terminal_reason === "budget_exhausted" ? labels.budget_exhausted
    // 问题均已闭合、只因审查结构未完成而停止时，不再称“仍有待解决的问题”。
    : run?.state === "needs_review" && openIssues.length === 0 ? "未通过独立审查"
    : labels[run?.state ?? ""] ?? "处理中";

  useEffect(() => { onBusyChange(loading || loadFailed || busy || active); }, [loading, loadFailed, busy, active, onBusyChange]);
  useEffect(() => {
    onActiveChange?.(active);
    return () => onActiveChange?.(false);
  }, [active, onActiveChange]);
  useEffect(() => {
    onCancellingChange?.(cancelling);
    return () => onCancellingChange?.(false);
  }, [cancelling, onCancellingChange]);
  useEffect(() => { setRetryUnknown(false); }, [run?.run_id, run?.state_version]);
  useEffect(() => { onStatusChange?.(statusLabel); }, [statusLabel, onStatusChange]);
  const runId = run?.run_id ?? null;
  const steps = useMemo(
    () => summarizeReportProgress(runId && eventRun.current === runId ? events : [], active),
    [events, active, runId],
  );
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  const reportNumber = history.length - history.findIndex(item => item.run_id === runId);
  const runState = run?.state;
  useEffect(() => {
    onProgressChange?.(runId && runState ? {
      id: runId, number: reportNumber, state: runState, steps, active, status: statusLabel,
    } : null);
  }, [runId, runState, reportNumber, steps, active, statusLabel, onProgressChange]);
  useEffect(() => () => onProgressChange?.(null), [onProgressChange]);

  function updateRun(value: ReportRunView) {
    if (!alive.current || (versions.current.get(value.run_id) ?? -1) > value.state_version) return false;
    versions.current.set(value.run_id, value.state_version);
    setRun(value);
    currentId.current = value.run_id;
    setHistory((rows) => rows.some((item) => item.run_id === value.run_id)
      ? rows.map((item) => item.run_id === value.run_id ? value : item) : [value, ...rows]);
    return true;
  }

  // 进度事件按序号增量读取；切换运行时清空，刷新页面后也能从头还原整个过程。
  async function loadEvents({run_id: id, last_event_seq: until}: ReportRunView) {
    if (eventRead.current?.id === id) {
      eventRead.current.until = Math.max(eventRead.current.until, until);
      return;
    }
    const read = {id, until};
    eventRead.current = read;
    if (eventRun.current !== id) {
      eventRun.current = id;
      eventSeq.current = 0;
      setEvents([]);
    }
    const batch: ReportRunEvent[] = [];
    let afterSeq = eventSeq.current;
    try {
      // 以本次运行的事件快照为终点，避免长报告被固定页数截断。
      do {
        const result = await fetchReportRunEvents(id, {afterSeq, limit:500});
        if (!alive.current || currentId.current !== id || eventRead.current !== read) return;
        const previous = afterSeq;
        for (const event of result.events) {
          if (event.seq <= afterSeq || event.run_id !== id) continue;
          batch.push(event);
          afterSeq = event.seq;
        }
        if (afterSeq === previous || result.events.length < 500) break;
      } while (afterSeq < read.until);
    } catch (err) {
      if (alive.current && eventRead.current === read && currentId.current === id) {
        setError(formatApiErrorMessage(err, "处理记录未完整读取，可重新打开档案。"));
      }
    } finally {
      if (eventRead.current === read) {
        eventRead.current = null;
        if (alive.current && currentId.current === id && batch.length) {
          eventSeq.current = afterSeq;
          setEvents(rows => [...rows, ...batch]);
        }
      }
    }
  }

  // 专家指导与初始检索片段在准备阶段后不再变化，取到指导意见后不再重复读取。
  async function loadMaterials(id: string) {
    if (materialsRef.current?.runId === id && materialsRef.current.value.guidance) return;
    try {
      const value = await fetchReportRunMaterials(id);
      if (!alive.current || currentId.current !== id) return;
      materialsRef.current = { runId: id, value };
      setMaterials(materialsRef.current);
    } catch {
      // 中间产物只是辅助展示，读取失败不影响报告状态与正文。
    }
  }

  async function loadRun(id: string) {
    runReads.current += 1;
    try { await readRun(id); } finally { runReads.current -= 1; }
  }

  async function readRun(id: string) {
    const sequence = ++readSequence.current;
    const value = await fetchReportRun(id);
    if (!alive.current || currentId.current !== id || readSequence.current !== sequence) return;
    if (!updateRun(value)) return;
    const candidateKey = `${id}:${value.candidate_version}:${value.state}`;
    const readCandidate = async () => {
      if (value.candidate_version <= 0 || candidateKeyRef.current === candidateKey) return;
      const content = await fetchReportRunCandidate(id);
      if (alive.current && currentId.current === id && readSequence.current === sequence) {
        candidateKeyRef.current = candidateKey;
        setCandidate(content);
      }
    };
    // 详情之外的读取互不依赖，并行进行，首屏不必等整段事件读完才显示正文。
    await Promise.all([loadEvents(value), loadMaterials(id), readCandidate()]);
  }

  useEffect(() => {
    alive.current = true;
    let valid = true;
    setLoading(true);
    setLoadFailed(false);
    setError("");
    // 后端按创建时间倒序返回，只有取齐历史才能确定从最早一份开始的编号。
    async function readHistory() {
      const first = await listReportRuns(sessionId);
      const runs = [...first.runs];
      const seen = new Set<string>();
      let cursor = first.next_cursor;
      while (valid && cursor) {
        if (seen.has(cursor)) throw new Error("报告历史分页异常，请重新读取。");
        seen.add(cursor);
        const page = await listReportRuns(sessionId, { cursor, limit: 100 });
        runs.push(...page.runs);
        cursor = page.next_cursor;
      }
      return { runs };
    }
    void Promise.all([readHistory(), fetchReportEvidence(sessionId)])
      .then(async ([rows, materials]) => {
        if (!valid) return;
        setHistory(rows.runs);
        onRunsLoaded?.(rows.runs.length > 0);
        setEvidence(materials);
        if (rows.runs[0]) {
          updateRun(rows.runs[0]);
          await loadRun(rows.runs[0].run_id);
        }
      }).catch((err) => {
        if (valid) {
          setLoadFailed(true);
          setError(formatApiErrorMessage(err, "读取报告记录失败。"));
        }
      }).finally(() => { if (valid) setLoading(false); });
    return () => {
      valid = false;
      alive.current = false;
      stream.current?.abort();
      onBusyChange(false);
    };
  }, [sessionId, reloadVersion]);

  useEffect(() => {
    if (!run || (!busy && (RUN_TERMINAL_STATES.has(run.state) || run.state === "suspended"))) return;
    const id = run.run_id;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      // 上一轮读取尚未结束（如首屏读取较慢）时跳过本次，避免新序号作废进行中的结果。
      try { if (runReads.current === 0) await loadRun(id); }
      catch (err) {
        if (!cancelled) setError(formatApiErrorMessage(err, "读取进度失败，可重新打开此会话。"));
      }
      if (!cancelled) timer = setTimeout(() => void poll(), 2000);
    }
    timer = setTimeout(() => void poll(), 2000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [run?.run_id, run?.state, busy]);

  async function execute(value: ReportRunView, resume = false) {
    const acknowledged = value.can_resume_protocol ? false : retryUnknown;
    setRetryUnknown(false);
    const controller = new AbortController();
    stream.current = controller;
    const handlers = { onEvent: () => undefined };
    try {
      if (resume) {
        await resumeReportRunStream(value.run_id, value.state_version, acknowledged, handlers, controller.signal);
      } else {
        await executeReportRunStream(value.run_id, value.state_version, handlers, controller.signal);
      }
    } finally {
      if (alive.current && currentId.current === value.run_id) await loadRun(value.run_id);
      if (stream.current === controller) stream.current = null;
    }
  }

  async function action(operation: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    onBusyChange(true);
    setError("");
    try { await operation(); }
    catch (err) {
      if (alive.current && !(err instanceof DOMException && err.name === "AbortError")) {
        setError(formatApiErrorMessage(err, "本次操作未完成，已有报告和记录已保留。"));
      }
    } finally {
      running.current = false;
      if (alive.current) { setBusy(false); onBusyChange(false); }
    }
  }

  async function cancel() {
    const id = currentId.current;
    if (!id || cancellationPending.current) return;
    cancellationPending.current = true;
    setCancelling(true);
    setError("");
    try {
      await cancelReportRun(id);
      stream.current?.abort();
      await loadRun(id);
    } catch (err) {
      if (alive.current) setError(formatApiErrorMessage(err, "停止失败，正在保留当前执行状态。"));
    } finally {
      cancellationPending.current = false;
      if (alive.current) setCancelling(false);
    }
  }

  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const unsavedEvidence = Boolean(editingId || source.trim() || locator.trim() || text.trim() || confirmed);
  useImperativeHandle(ref, () => ({
    confirmFeedbackLeave,
    hasUnsavedChanges: () => unsavedEvidence || feedbackState !== "clean",
    checkEvidence: () => {
      if (!unsavedEvidence) return false;
      setEvidenceOpen(true);
      requestAnimationFrame(() => evidenceHost?.scrollIntoView({block: "start"}));
      return true;
    },
    isTransitionBlocked: () => running.current || cancellationPending.current || active,
    generate: (json) => action(async () => {
      if (unsavedEvidence) throw new Error("请先保存或取消编辑补充证据。");
      if (loading) throw new Error("正在读取此会话，请稍后重试。");
      if (loadFailed) throw new Error("报告记录未读取成功，请先重新读取。");
      if (active) throw new Error("当前报告仍在生成，请等待完成或先停止。");
      if (!confirmFeedbackLeave()) return;
      setTab("report");
      const data = parseAccidentData(json);
      await onPersistDraft(sessionId, json);
      if (!alive.current) return;
      const materials = await fetchReportEvidence(sessionId);
      if (!alive.current) return;
      setEvidence(materials);
      // 关联本档案最近一份报告；事实快照不变时后端沿用其专家指导意见。
      const parent = history[0]?.run_id;
      let value = await createReportRun({
        request_id: createEvidenceId(), session_id: sessionId,
        accident_data: data, evidence_revision: materials.revision,
        ...(parent ? { parent_run_id: parent } : {}),
      });
      if (!alive.current) return;
      updateRun(value);
      onRunsLoaded?.(true);
      setCandidate(null);
      const preview = await fetchAuthorizationPreview(value.run_id);
      if (!alive.current) return;
      if (!preview.available) throw new Error("报告服务的模型或知识库尚未就绪。");
      value = await authorizeReportRun(value.run_id, buildAuthorizationPayload(preview));
      if (!alive.current) return;
      updateRun(value);
      await execute(value);
    }),
    cancel,
  }));

  async function addEvidence() {
    await action(async () => {
      if (!source.trim() || !locator.trim() || !text.trim()) throw new Error("请填写材料来源、页码或位置和补充内容。");
      if (!evidence) throw new Error("补充材料尚未读取成功，请重新打开此会话。");
      const original = evidence.records.find((item) => item.evidence_id === editingId);
      if (editingId && !original) throw new Error("此材料已发生变化，请重新打开此会话。");
      const item = {
        ...(original ?? createEmptyEvidenceRecord()), source_label: source.trim(), text: text.trim(),
        source_locator: locator.trim(),
        verification_status: confirmed ? "human_confirmed" as const : "unverified" as const,
        verification_note: confirmed ? "由当前用户确认已核实。" : "",
      };
      const records = original
        ? evidence.records.map((record) => record.evidence_id === editingId ? item : record)
        : [...evidence.records, item];
      const saved = await saveReportEvidence(sessionId, evidence.revision, records);
      if (!alive.current) return;
      setEvidence(saved); resetEvidenceEditor();
    });
  }

  function resetEvidenceEditor() {
    setEditingId(null); setSource(""); setLocator(""); setText(""); setConfirmed(false);
  }

  async function removeEvidence(id: string) {
    await action(async () => {
      if (!evidence) return;
      const saved = await saveReportEvidence(sessionId, evidence.revision,
        evidence.records.filter((item) => item.evidence_id !== id));
      if (!alive.current) return;
      setEvidence(saved);
      if (editingId === id) resetEvidenceEditor();
    });
  }

  async function download(format: ReportExportFormat) {
    const kind = run ? exportKindOf(run) : null;
    if (!run || !kind || exporting) return;
    setExporting(true);
    setError("");
    try {
      // 下载方式由后端导出策略给出；非正式稿一律按工程模式导出并带标记。
      const result = await downloadReportRunExport(run.run_id, format, kind === "formal" ? "formal" : "engineering");
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement("a");
      link.href = url; link.download = result.fileName; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) { setError(formatApiErrorMessage(err, "下载失败。")); }
    finally { if (alive.current) setExporting(false); }
  }

  const currentMaterials = run && materials?.runId === run.run_id ? materials.value : null;
  const totalMs = steps.length ? ((active ? now : steps[steps.length - 1].endedAt ?? now) - steps[0].startedAt) : 0;
  const runningStep = active ? [...steps].reverse().find((step) => step.state === "running") : undefined;
  const currentStatus = !cancelling && runningStep ? runningStep.label : statusLabel;
  const statusMeta = steps.length ? `${active ? "已用时" : "共用时"} ${formatDuration(totalMs)}` : "";
  const sourceMarkdown = run?.report?.report_markdown?.trim() || candidate?.candidate_report.report_markdown || "";
  const exportKind = run && !active ? exportKindOf(run) : null;
  const referenceCount = currentMaterials?.references?.length ?? 0;
  const evidenceCount = evidence?.records.length ?? 0;
  const tabs: ReadonlyArray<{ id: ReportTab; label: string }> = [
    { id: "report", label: "报告正文" },
    { id: "guidance", label: "专家指导意见" },
    { id: "references", label: referenceCount ? `参考依据 ${referenceCount}` : "参考依据" },
    ...(evidenceHost === undefined ? [{ id: "evidence" as const, label: evidenceCount ? `补充材料 ${evidenceCount}` : "补充材料" }] : []),
  ];
  const tone = !run ? "idle" : active ? "running"
    : run.state === "published" ? "done" : run.state === "failed" ? "danger" : "warning";
  const canResume = Boolean(run && (run.state === "suspended" || run.state === "queued" || run.can_resume_protocol === true)
    && !busy && !cancelling);
  const unknownRequests = Number(run?.budget.unknown_requests ?? 0);
  const evidenceForm = !evidence || loadFailed
    ? <p className="report-tab-hint">{loading ? "正在读取补充材料…" : "请先重新读取报告记录。"}</p>
    : <div className="report-evidence-section">
        {unsavedEvidence && <p className="evidence-pending" role="status">补充证据尚未保存，请先保存或取消编辑。</p>}
        {error && !loadFailed && evidenceHost && <p role="alert" className="form-error">{error}</p>}
        <p className="report-tab-hint">这里填写笔录、现场记录等文字材料。保存后用于下一份报告，不会修改正在生成或已有的报告。图片和视频请在“整理资料”中添加。材料较长时，撰写和审查可按需分段读取原文。</p>
        {evidence?.records.map((item) => <article key={item.evidence_id} className="report-evidence-item">
          <div className="report-evidence-heading"><strong>{item.source_label}</strong>
            <span className={`evidence-verification ${item.verification_status}`}>
              {item.verification_status === "human_confirmed" ? "已人工核实"
                : item.verification_status === "disputed" ? "存在争议" : "未核实"}
            </span>
          </div>
          <small className="evidence-locator">{item.source_locator}</small>
          <p>{item.text}</p>
          <div className="report-evidence-actions">
          <button type="button" className="report-icon-button" aria-label="编辑" title="编辑材料" disabled={busy || active || unsavedEvidence} onClick={() => {
            setEditingId(item.evidence_id); setSource(item.source_label); setLocator(item.source_locator); setText(item.text);
            setConfirmed(item.verification_status === "human_confirmed");
          }}><Pencil size={16} aria-hidden="true" /></button>
          <button type="button" className="report-icon-button report-danger" aria-label="删除" title="删除材料" disabled={busy || active || unsavedEvidence} onClick={() => void removeEvidence(item.evidence_id)}><Trash2 size={16} aria-hidden="true" /></button>
          </div>
        </article>)}
        <div className="report-evidence-editor">
        <div className="report-evidence-fields">
        <label>材料来源<input value={source} onChange={(event) => setSource(event.target.value)} disabled={busy || active} /></label>
        <label>页码或位置<input value={locator} onChange={(event) => setLocator(event.target.value)} disabled={busy || active} /></label>
        </div>
        <label htmlFor={`${fieldId}-text`}>补充内容</label>
        <textarea id={`${fieldId}-text`} value={text} onChange={(event) => setText(event.target.value)} disabled={busy || active} rows={3} />
        <label className="report-checkbox"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} disabled={busy || active} />已人工核实</label>
        <div className="report-evidence-actions">
        <button type="button" onClick={() => void addEvidence()} disabled={loading || !evidence || busy || active || !source.trim() || !locator.trim() || !text.trim()}><Check size={16} aria-hidden="true" />保存补充材料</button>
        {unsavedEvidence && <button type="button" disabled={busy} onClick={resetEvidenceEditor}><X size={16} aria-hidden="true" />取消编辑</button>}
        </div>
        </div>
      </div>;
  const failure = loadFailed && <div className="report-load-failure" role="alert">
    <span>{error || "报告记录未读取成功，暂不能开始新的识别或生成。"}</span>
    <button className="btn-secondary" type="button" disabled={loading || busy}
      onClick={() => setReloadVersion(value => value + 1)}><RotateCw size={16} aria-hidden="true" />重新读取报告记录</button>
  </div>;
  return <section className="integrated-report" aria-label="事故分析报告" data-state={run?.state ?? "empty"}>
    {error && !loadFailed && <p role="alert" className="form-error">{error}</p>}
    {errorHost ? createPortal(failure, errorHost) : failure}
    {/* 头部只回答：这是哪份报告、现在到哪一步、能做什么；逐步过程集中在档案处理记录。 */}
    <header className="report-head">
      <div className="report-section-heading"><FileText size={18} aria-hidden="true" /><h3>事故分析报告</h3></div>
      {run && history.length > 1 && <select className="report-history-select" aria-label="历史报告" value={run.run_id} disabled={busy || active}
        onChange={(event) => {
          const id = event.target.value;
          const selected = history.find((item) => item.run_id === id);
          if (!selected || !confirmFeedbackLeave()) return;
          setTab("report");
          setRun(selected);
          currentId.current = id;
          setRetryUnknown(false);
          setCandidate(null);
          setError("");
          void loadRun(id).catch((err) => setError(formatApiErrorMessage(err, "读取历史报告失败。")));
        }}>
        {history.map((item, index) => <option key={item.run_id} value={item.run_id}>
          报告 {history.length - index} · {item.run_id === run.run_id ? statusLabel : historyLabel(item)}
        </option>)}
      </select>}
    </header>
    {!run && !loadFailed && <p className="report-empty" role="status">{loading ? "正在读取报告" : "尚未生成报告"}</p>}
    {run && <div className="report-statusline" data-tone={tone}>
      <span className="report-state-dot" aria-hidden="true" />
      <strong className="report-status" role="status">{currentStatus}</strong>
      {statusMeta && <span className="report-status-meta">{statusMeta}</span>}
      <span className="report-statusline-actions">
        {onShowActivity && <button type="button" className="report-process-link" onClick={onShowActivity}
          aria-controls="activity-panel" aria-expanded={activityOpen}>查看处理过程</button>}
        {!active && onPrepare && <button type="button" disabled={busy || loading} onClick={onPrepare}>
          {hasDraft ? "核对事实并准备新报告" : "整理资料"}
        </button>}
        {active && <button type="button" className="report-danger" disabled={cancelling} aria-busy={cancelling} onClick={() => void cancel()}><Square size={14} aria-hidden="true" />{cancelling ? "正在停止" : "停止生成"}</button>}
        {canResume && run && <button type="button" className="report-primary" disabled={busy || (!run.can_resume_protocol && unknownRequests > 0 && !retryUnknown)}
          onClick={() => void action(async () => {
            const preview = await fetchAuthorizationPreview(run.run_id);
            if (!alive.current) return;
            if (!preview.available) throw new Error("当前配置无法继续此报告，请重新生成。");
            const value = await authorizeReportRun(run.run_id, buildAuthorizationPayload(preview));
            if (!alive.current) return;
            updateRun(value);
            await execute(value, value.state === "suspended" || value.can_resume_protocol === true);
          })}><Play size={15} aria-hidden="true" />继续生成</button>}
      </span>
    </div>}
    {canResume && run && !run.can_resume_protocol && unknownRequests > 0 && <label className="report-checkbox report-retry-confirmation">
      <input type="checkbox" checked={retryUnknown} onChange={(event) => setRetryUnknown(event.target.checked)} />
      确认重试未收到结果的请求，可能重复计费
    </label>}
    {run?.terminal_reason === "budget_exhausted" && (
      <p className="report-limit-notice">本次运行达到预算或时长上限，报告未发布。</p>
    )}
    {run && exportKind && <div className="report-export" data-kind={exportKind}>
      {EXPORT_NOTICES[exportKind] && <p className="report-export-notice">{EXPORT_NOTICES[exportKind]}</p>}
      <div className="report-export-actions" role="group" aria-label="下载报告">
        {EXPORT_FORMATS.map(({ format, label }) =>
          <button key={format} type="button" aria-label={`下载${label}`} disabled={exporting} onClick={() => void download(format)}>
            <Download size={16} aria-hidden="true" />{label}
          </button>)}
      </div>
    </div>}
    <nav className="report-tabs" role="tablist" aria-label="报告内容">
      {tabs.map((item) => <button key={item.id} type="button" role="tab" id={`${fieldId}-tab-${item.id}`}
        aria-controls={`${fieldId}-panel`} aria-selected={tab === item.id} className="report-tab"
        onClick={() => setTab(item.id)}>{item.label}</button>)}
    </nav>
    <div className="report-tab-panel" role="tabpanel" id={`${fieldId}-panel`} aria-labelledby={`${fieldId}-tab-${tab}`}>
      {tab === "report" && <>
        {openIssues.length > 0 && <div className="report-issues">
          <strong>待解决问题 {openIssues.length}</strong>
          {openIssues.map((issue) => <p key={issue.issue_id}>{issue.explanation}</p>)}
        </div>}
        {sourceMarkdown ? <div className="markdown-report"><ReportMarkdown source={sourceMarkdown} /></div>
          : !loadFailed && <p className="report-empty">{active ? "报告撰写完成后显示在这里。" : run ? "这次运行没有生成报告正文。" : hasDraft ? "确认事故信息后即可生成报告。" : "请先上传材料，生成事故信息。"}</p>}
        {!run && !loading && !loadFailed && onPrepare && <button type="button" className="report-primary" onClick={onPrepare}>
          {hasDraft ? "核对事实" : "整理资料"}
        </button>}
      </>}
      {run && exportKind && <div hidden={tab !== "report"}>
        <ReportFeedback key={run.run_id} runId={run.run_id} onState={setFeedbackState} />
      </div>}
      {tab === "guidance" && (currentMaterials?.guidance
        ? <div className="report-guidance"><GuidanceTree value={currentMaterials.guidance} /></div>
        : <p className="report-empty">{active ? "专家分析完成后显示在这里。" : "这份报告没有专家指导意见。"}</p>)}
      {tab === "references" && <ReportReferences materials={currentMaterials} active={active} />}
      {evidenceHost === undefined && tab === "evidence" && evidenceForm}
      {evidenceHost && createPortal(<div className="evidence-disclosure">
        <button type="button" className="evidence-summary" aria-expanded={evidenceOpen}
          onClick={() => setEvidenceOpen(value => !value)}>
          <strong>补充文字证据（选填）</strong>
          <span>{unsavedEvidence ? "未保存" : evidenceOpen ? "收起" : evidenceCount ? `已保存 ${evidenceCount} 条` : "＋ 添加"}</span>
        </button>
        {evidenceOpen && evidenceForm}
      </div>, evidenceHost)}
    </div>
  </section>;
});

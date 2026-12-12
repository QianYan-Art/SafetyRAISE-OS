import { useEffect, useState } from "react";
import { Check, ChevronDown, CircleAlert, Clock3, FileText, ScanLine } from "lucide-react";
import { formatDuration, type ReportProgressStep } from "./reportProgress";
import type { ChatMessage } from "./types";
import "./activity.css";

export interface ReportProgressSummary {
  id: string;
  number: number;
  state: string;
  steps: ReportProgressStep[];
  active: boolean;
  status: string;
}

type Tone = "running" | "done" | "warning" | "error";
type Step = { key: string; label: string; state: string; duration?: string };

function ActivityEntry({ title, status, tone, duration, steps, detail, expanded }: {
  title: string; status: string; tone: Tone; duration?: string; steps: Step[]; detail?: string; expanded: boolean;
}) {
  const [open, setOpen] = useState(expanded);
  const Icon = title.startsWith("报告") ? FileText : ScanLine;
  const expandable = steps.length > 0 || Boolean(detail);
  const heading = <>
    <Icon size={17} aria-hidden />
    <strong>{title}</strong>
    <span className="activity-state">{status}</span>
    {expandable && <ChevronDown className="activity-chevron" size={16} aria-hidden />}
  </>;
  return <article className="activity-entry" data-tone={tone}>
    {expandable ? <button className="activity-heading" aria-expanded={open} onClick={() => setOpen(!open)}>{heading}</button>
      : <div className="activity-heading">{heading}</div>}
    {duration && <div className="activity-duration"><Clock3 size={13} aria-hidden />{duration}</div>}
    {open && expandable && <div className="activity-details">
      {detail && <p>{detail}</p>}
      {steps.length > 0 && <ol>
        {steps.map(step => <li key={step.key} data-state={step.state}>
          <span className="activity-marker" aria-hidden>
            {step.state === "done" ? <Check size={12} /> : step.state === "error" ? <CircleAlert size={14} /> : null}
          </span>
          <span>{step.label}</span>
          {step.duration && <span className="activity-time">{step.duration}</span>}
        </li>)}
      </ol>}
    </div>}
  </article>;
}

function ReportEntry({progress}: {progress: ReportProgressSummary}) {
  const {steps, active, status, state} = progress;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  const tone = active ? "running" : state === "published" ? "done" : state === "failed" ? "error" : "warning";
  const end = active ? now : steps[steps.length - 1]?.endedAt;
  const duration = steps.length && end != null && end > steps[0].startedAt
    ? (active ? "已用时 " : "共用时 ") + formatDuration(end - steps[0].startedAt) : undefined;
  const rows: Step[] = [];
  for (const [index, step] of steps.entries()) {
    const previous = steps[index - 1]?.phase;
    if ((previous === "write" && step.phase === "candidate") ||
        (previous === "review" && step.phase === "reviewed")) continue;
    const last = rows[rows.length - 1];
    if (last?.label === step.label && last.state === step.state && step.startedAt === step.endedAt) continue;
    const finish = step.endedAt ?? now;
    rows.push({...step, duration: finish > step.startedAt ? formatDuration(finish - step.startedAt) : undefined});
  }
  const current = rows[rows.length - 1];
  return <ActivityEntry title={`报告 ${progress.number}`} tone={tone}
    status={state === "published" ? "已完成" : active && current?.state === "running" && current.label === status ? "生成中" : status}
    duration={duration} steps={rows} expanded />;
}

function isRecognition(message: ChatMessage) {
  return message.meta?.badge === "草稿阶段" || message.meta?.title?.includes("事故信息");
}

function MessageEntry({message, count}: {message: ChatMessage; count: number}) {
  const meta = message.meta;
  const input = isRecognition(message);
  const tone = meta?.status === "success" ? "done" : meta?.status === "error" ? "error" : "running";
  const stopped = tone === "error" && /停止|中断/.test(message.content);
  // 上传接口只返回最终结果，旧消息中的定时模拟步骤不能当作真实进度。
  const steps = input ? [] : (meta?.stages ?? []).filter(stage => stage.state !== "pending").map((stage, index) => ({
    key: String(index), label: stage.label.replace(/^正在/, ""),
    state: tone === "error" && stage.state === "running" ? "error" : stage.state,
  }));
  return <ActivityEntry title={input ? (count > 1 ? `事故信息识别 · ${count} 次` : "事故信息识别") : "报告生成"} tone={stopped ? "warning" : tone}
    status={stopped ? "已中断" : tone === "done" ? "已完成" : tone === "error" ? "失败" : "进行中"}
    detail={tone === "error" && !stopped ? message.content.replace(/^.*?失败[：:]/, "") : undefined}
    steps={steps} expanded={tone !== "done"} />;
}

export function ActivityLog({messages, progress}: {messages: ChatMessage[]; progress: ReportProgressSummary | null}) {
  const records = messages.filter(message => message.kind === "progress").reverse();
  if (!progress && !records.length) return <div className="activity-empty"><Clock3 size={24} />暂无处理记录</div>;
  const completed = records.filter(item => isRecognition(item) && item.meta?.status === "success");
  const render = (message: ChatMessage) => {
    if (isRecognition(message) && message.meta?.status === "success" && message !== completed[0]) return null;
    return <MessageEntry key={message.id} message={message} count={message === completed[0] ? completed.length : 1} />;
  };
  return <>
    {records.filter(item => item.meta?.status === "running").map(render)}
    {progress && <ReportEntry key={progress.id} progress={progress} />}
    {records.filter(item => item.meta?.status !== "running").map(render)}
  </>;
}

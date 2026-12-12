import { useEffect, useRef, useState } from "react";
import { listReportRuns } from "./api";
import type { ChatSession } from "./useChatHistory";
import { RUN_TERMINAL_STATES } from "./reportRun";

function reportStatus(state: string) {
  switch (state) {
    case "published": return ["报告完成", "done"];
    case "cancelled": return ["已停止", "idle"];
    case "suspended": return ["已暂停", "review"];
    case "needs_review": return ["待复核", "review"];
    case "budget_exhausted":
    case "failed": return ["生成失败", "error"];
    default: return RUN_TERMINAL_STATES.has(state) ? ["查看结果", "review"] : ["正在生成", "running"];
  }
}

export function SessionStatus({session, online, pending, identifying, generating}: {
  session: ChatSession; online: boolean; pending: boolean; identifying: boolean; generating: boolean;
}) {
  const node = useRef<HTMLSpanElement>(null);
  const [state, setState] = useState("");
  const check = online && Boolean(session.draftJson) && !pending && !identifying && !generating;
  useEffect(() => {
    if (!check || !node.current) return;
    let visible = false;
    let timer: number | undefined;
    let version = 0;
    async function read() {
      const request = ++version;
      try {
        const {runs} = await listReportRuns(session.id, {limit: 1});
        if (request !== version) return;
        const latest = runs[0]?.state ?? "empty";
        setState(latest);
        if (reportStatus(latest)[1] === "running" && latest !== "empty")
          timer = window.setTimeout(read, 6000);
      } catch {
        if (request === version) setState("unknown");
      }
    }
    // 仅查询抽屉里可见的档案，避免一次读取整个历史列表。
    const observer = new IntersectionObserver(([entry]) => {
      if (visible === entry.isIntersecting) return;
      visible = entry.isIntersecting;
      if (visible) void read();
      else { version++; window.clearTimeout(timer); }
    });
    observer.observe(node.current);
    return () => { observer.disconnect(); version++; window.clearTimeout(timer); };
  }, [session.id, check]);
  const fallback = session.reportResult || ["export_ready", "report_ready"].includes(session.sessionState ?? "")
    ? ["报告完成", "done"] : session.sessionState === "failed" ? ["生成失败", "error"]
    : session.sessionState === "cancelled" ? ["已停止", "idle"]
    : session.sessionState === "report_running" ? ["正在生成", "running"]
    : session.draftJson ? ["待核对事实", "review"] : ["待整理资料", "idle"];
  const [label, tone] = identifying ? ["正在识别", "running"] : generating ? ["正在生成", "running"]
    : pending ? ["待识别材料", "review"] : !check || state === "empty" ? fallback
    : !state ? ["读取中", "idle"] : state === "unknown" ? ["状态未知", "idle"] : reportStatus(state);
  return <span className="archive-status" ref={node} data-tone={tone}>{label}</span>;
}

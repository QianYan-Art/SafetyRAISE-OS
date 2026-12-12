// @vitest-environment jsdom

import { createRef } from "react";
import { cleanup, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReportHarnessPanel, type ReportHarnessPanelHandle } from "./ReportHarnessPanel";
import type { ReportRunView } from "./types";

const api = vi.hoisted(() => ({
  createReportRun: vi.fn(),
  fetchReportEvidence: vi.fn(),
  listReportRuns: vi.fn(),
  fetchReportRun: vi.fn(),
  fetchReportRunCandidate: vi.fn(),
  fetchReportRunEvents: vi.fn(),
}));
vi.mock("./api", async () => ({
  ...(await vi.importActual<typeof import("./api")>("./api")),
  ...api,
}));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe("开发证据模式导航保护", () => {
  it("保存失败保留输入，重试后只提交最新内容和证据版本", async () => {
    api.fetchReportEvidence.mockResolvedValue({revision:7, records:[]});
    api.listReportRuns.mockResolvedValue({runs:[], next_cursor:null});
    const save = vi.fn().mockRejectedValueOnce(new Error("草稿冲突")).mockResolvedValueOnce(undefined);
    api.createReportRun.mockRejectedValue(new Error("模拟服务暂停"));
    render(<ReportHarnessPanel sessionId="session-1" initialDraftJson="" onPersistDraft={save} />);
    await screen.findByText(/证据版本 7/);
    const input = screen.getByLabelText("事故输入 JSON");
    const submit = screen.getByRole("button",{name:"创建证据报告运行"});
    fireEvent.change(input, {target:{value:'{"事故":"待核对"}'}});
    fireEvent.click(submit);
    await screen.findByText("草稿冲突");
    expect(screen.getByDisplayValue('{"事故":"待核对"}')).toBeTruthy();
    expect(api.createReportRun).not.toHaveBeenCalled();
    fireEvent.change(input, {target:{value:'{"事故":"已核对"}'}});
    fireEvent.click(submit);
    await screen.findByText("模拟服务暂停");
    expect(api.createReportRun).toHaveBeenCalledWith(expect.objectContaining({
      session_id:"session-1", accident_data:{事故:"已核对"}, evidence_revision:7,
    }));
  });

  it.each([
    ["generating", true], ["checking", true], ["queued", false], ["suspended", false], ["failed", false],
  ] as const)("%s状态离开保护为%s", async (state, blocked) => {
    const run: ReportRunView = {
      run_id: "run-1", session_id: "session-1", state, state_version: 1,
      snapshot_digest: "synthetic", candidate_version: 0, review_status: "pending",
      terminal_reason: null, budget: { remaining: 1000 }, last_event_seq: 0,
      quality_gate: "engineering_only", formal_export_eligible: false,
      release_binding_status: "unapproved", execution_profile: "outbound",
    };
    api.fetchReportEvidence.mockResolvedValue({ revision: 0, records: [] });
    api.listReportRuns.mockResolvedValue({ runs: [run], next_cursor: null });
    api.fetchReportRun.mockResolvedValue(run);
    api.fetchReportRunCandidate.mockResolvedValue(null);
    api.fetchReportRunEvents.mockResolvedValue({ events: [], next_seq: 0 });
    const ref = createRef<ReportHarnessPanelHandle>();
    render(<ReportHarnessPanel ref={ref} sessionId="session-1" initialDraftJson='{"事故":"合成测试"}' onPersistDraft={vi.fn()} />);
    await waitFor(() => expect(api.fetchReportRunEvents).toHaveBeenCalled());
    await waitFor(() => expect(ref.current?.isTransitionBlocked()).toBe(blocked));
  });
});

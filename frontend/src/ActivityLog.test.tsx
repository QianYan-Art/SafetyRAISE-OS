// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { ActivityLog } from "./ReportProgressCard";
import { summarizeReportProgress } from "./reportProgress";
import { createMessage } from "./chatProgress";

afterEach(cleanup);

it("相邻的撰写和完成节点只显示一项，折叠后保留总耗时", async () => {
  const steps = summarizeReportProgress([
    {run_id:"a", seq:1, state_version:1, occurred_at:"2026-01-01T12:00:00Z", type:"request", data:{role:"generator",status:"dispatched"}},
    {run_id:"a", seq:2, state_version:2, occurred_at:"2026-01-01T12:00:15Z", type:"checkpoint", data:{step:"candidate"}},
  ], false);
  render(<ActivityLog messages={[]} progress={{id:"a", number:2, state:"published", status:"报告已完成", active:false, steps}} />);
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(screen.getByText("撰写报告")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", {name:/报告 2/}));
  expect(screen.queryByText("撰写报告")).toBeNull();
  expect(screen.getByText("共用时 15 秒")).toBeTruthy();
});

it("合并成功识别，保留失败原因，不显示模拟进度和消息正文", () => {
  const messages = [1,2].map(i => ({...createMessage("assistant","progress","旧摘要",
    {badge:"草稿阶段",status:"success",stages:[{label:"模拟步骤",state:"done"}]}),id:String(i)}));
  render(<ActivityLog messages={[...messages, createMessage("assistant","progress","识别失败：文件损坏",
    {badge:"草稿阶段",status:"error"})]} progress={null} />);
  expect(screen.getByText("事故信息识别 · 2 次")).toBeTruthy();
  expect(screen.getByText("文件损坏")).toBeTruthy();
  expect(screen.queryByText(/模拟步骤|旧摘要/)).toBeNull();
});

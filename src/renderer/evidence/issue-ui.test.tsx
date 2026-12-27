// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IssuePanel } from "./issue-panel";
import { pickSelectOption } from "../test-utils/custom-select";

const evidence = {
  listIssues: vi.fn(),
  createIssue: vi.fn(),
  updateIssue: vi.fn(),
  removeIssue: vi.fn(),
  restoreIssue: vi.fn(),
  archiveIssue: vi.fn(),
  unarchiveIssue: vi.fn(),
};
beforeEach(() => {
  vi.clearAllMocks();
  evidence.listIssues.mockResolvedValue({ items: [], total: 0 });
  Object.defineProperty(window, "lawyerWorkbench", {
    configurable: true,
    value: { evidence },
  });
});
afterEach(cleanup);
it("creates an issue through the Preload boundary", async () => {
  evidence.createIssue.mockResolvedValue({});
  render(<IssuePanel caseId="d5779f80-8870-4471-a658-b3f7bbcf1fe2" />);
  await userEvent.type(screen.getByLabelText("争议焦点"), "是否已经付款");
  await userEvent.click(screen.getByRole("button", { name: /新建焦点/ }));
  expect(evidence.createIssue).toHaveBeenCalledWith(
    expect.objectContaining({ title: "是否已经付款" }),
  );
});
it("edits and archives a rendered issue through Preload", async () => {
  const item = {
    id: "d5779f80-8870-4471-a658-b3f7bbcf1fe2",
    caseId: "c",
    title: "旧焦点",
    description: null,
    status: "待分析",
    priority: "普通",
    notes: null,
    archivedAt: null,
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
    deletedAt: null,
    evidenceCount: 0,
  };
  evidence.listIssues.mockResolvedValue({ items: [item], total: 1 });
  evidence.updateIssue.mockResolvedValue(item);
  render(<IssuePanel caseId="d5779f80-8870-4471-a658-b3f7bbcf1fe2" />);
  await screen.findByText("旧焦点");
  await userEvent.click(screen.getByRole("button", { name: "编辑" }));
  const editor = screen.getByLabelText("编辑争议焦点标题");
  await userEvent.clear(editor);
  await userEvent.type(editor, "新焦点");
  await userEvent.click(screen.getByRole("button", { name: "保存" }));
  expect(evidence.updateIssue).toHaveBeenCalledWith(
    expect.objectContaining({ id: item.id, title: "新焦点" }),
  );
  await userEvent.click(screen.getByRole("button", { name: "归档" }));
  expect(evidence.archiveIssue).toHaveBeenCalledWith(item.id);
});
it("sends search filter and sort parameters through Preload", async () => {
  evidence.listIssues.mockResolvedValue({ items: [], total: 0 });
  render(<IssuePanel caseId="d5779f80-8870-4471-a658-b3f7bbcf1fe2" />);
  await userEvent.type(screen.getByLabelText("搜索争议焦点"), "付款");
  await pickSelectOption(screen.getAllByRole("combobox")[0], "已明确");
  await pickSelectOption(screen.getAllByRole("combobox")[1], "按标题");
  expect(evidence.listIssues).toHaveBeenLastCalledWith(
    expect.objectContaining({ query: "付款", status: "已明确", sortBy: "title", offset: 0, limit: 10 }),
  );
});
it("unarchives and restores a deleted issue through Preload", async () => {
  const archived = { id: "d5779f80-8870-4471-a658-b3f7bbcf1fe2", caseId: "c", title: "归档焦点", description: null, status: "已归档", priority: "普通", notes: null, archivedAt: "2026-01-01", createdAt: "2026-01-01", updatedAt: "2026-01-01", deletedAt: null, evidenceCount: 0 };
  evidence.listIssues.mockResolvedValue({ items: [archived], total: 1 });
  render(<IssuePanel caseId="d5779f80-8870-4471-a658-b3f7bbcf1fe2" />);
  await screen.findByText("归档焦点");
  await userEvent.click(screen.getByRole("button", { name: "取消归档" }));
  expect(evidence.unarchiveIssue).toHaveBeenCalledWith(archived.id);
  await userEvent.click(screen.getByRole("button", { name: "删除" }));
  await userEvent.click(screen.getByRole("button", { name: /恢复 归档焦点/ }));
  expect(evidence.restoreIssue).toHaveBeenCalledWith(archived.id);
});

it("keeps an issue draft after a failed write and retries without losing the title", async () => {
  evidence.createIssue.mockRejectedValueOnce(new Error("failed")).mockResolvedValueOnce({});
  render(<IssuePanel caseId="d5779f80-8870-4471-a658-b3f7bbcf1fe2" />);
  const title = screen.getByLabelText("争议焦点");
  await userEvent.type(title, "是否送达");
  await userEvent.click(screen.getByRole("button", { name: "新建焦点" }));
  expect(await screen.findByText("争议焦点创建失败，请稍后重试。")).toBeTruthy();
  expect((title as HTMLInputElement).value).toBe("是否送达");
  await userEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(evidence.createIssue).toHaveBeenCalledTimes(2);
  expect(await screen.findByText("争议焦点已创建。")).toBeTruthy();
});

// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MatrixPanel } from "./matrix-panel";
import { pickSelectOption } from "../test-utils/custom-select";

const evidence = {
  matrix: vi.fn(),
  list: vi.fn(),
  listIssues: vi.fn(),
  link: vi.fn(),
  updateLink: vi.fn(),
  removeLink: vi.fn(),
};
const issue = { id: "d5779f80-8870-4471-a658-b3f7bbcf1fe2", title: "是否付款" };
const item = { id: "b2c7db09-1fe4-43e5-82de-852453a89631", title: "银行流水" };
beforeEach(() => {
  vi.clearAllMocks();
  evidence.list.mockResolvedValue({ items: [item] });
  evidence.listIssues.mockResolvedValue({ items: [issue] });
  evidence.matrix.mockResolvedValue([]);
  Object.defineProperty(window, "lawyerWorkbench", {
    configurable: true,
    value: { evidence },
  });
});
afterEach(cleanup);

it("creates a relation through the Preload boundary", async () => {
  render(<MatrixPanel caseId="c4f5bff8-2de7-4137-9bfd-3e26a2f525f7" />);
  const issueSelect = screen.getByLabelText("选择争议焦点");
  await userEvent.click(issueSelect);
  expect(await screen.findByRole('option', { name: "是否付款" })).toBeTruthy();
  await pickSelectOption(issueSelect, "是否付款");
  await pickSelectOption(screen.getByLabelText("选择证据"), "银行流水");
  await userEvent.click(screen.getByRole("button", { name: "建立关联" }));
  expect(evidence.link).toHaveBeenCalledWith(
    expect.objectContaining({
      issueId: issue.id,
      evidenceId: item.id,
      relationType: "支持",
      strength: "未评价",
    }),
  );
});
it("edits and deletes a matrix row through Preload then reloads", async () => {
  const row = {
    issueId: issue.id,
    evidenceId: item.id,
    issueTitle: issue.title,
    evidenceTitle: item.title,
    relationType: "支持",
    strength: "弱",
    proofDescription: "旧说明",
    notes: "旧备注",
  };
  evidence.matrix.mockResolvedValue([row]);
  render(<MatrixPanel caseId="c4f5bff8-2de7-4137-9bfd-3e26a2f525f7" />);
  await screen.findByText("旧说明");
  await userEvent.click(screen.getByRole("button", { name: "编辑关联" }));
  await userEvent.click(screen.getByRole("button", { name: "保存关联" }));
  expect(evidence.updateLink).toHaveBeenCalledWith(
    expect.objectContaining({ issueId: issue.id, evidenceId: item.id }),
  );
  await userEvent.click(screen.getByRole("button", { name: "删除关联" }));
  expect(evidence.removeLink).not.toHaveBeenCalled();
  expect(screen.getByText("原关联方向、证明力和说明不会自动恢复；如有需要，只能手工重新建立关联。")).toBeTruthy();
  expect(screen.getByText("将永久解除当前证据与争议焦点的关联。不会删除证据、争议焦点或附件。")).toBeTruthy();
  await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "解除关联" }));
  expect(evidence.removeLink).toHaveBeenCalledWith(issue.id, item.id);
  expect(evidence.matrix.mock.calls.length).toBeGreaterThan(1);
});

it("prevents duplicate relation creation while the first request is pending", async () => {
  let resolveLink: (() => void) | undefined;
  evidence.link.mockReturnValueOnce(new Promise<void>((resolve) => { resolveLink = resolve; }));
  render(<MatrixPanel caseId="c4f5bff8-2de7-4137-9bfd-3e26a2f525f7" />);
  const issueSelect = screen.getByLabelText("选择争议焦点");
  await userEvent.click(issueSelect);
  expect(await screen.findByRole('option', { name: "是否付款" })).toBeTruthy();
  await pickSelectOption(issueSelect, "是否付款");
  await pickSelectOption(screen.getByLabelText("选择证据"), "银行流水");
  const submit = screen.getByRole("button", { name: "建立关联" });
  await userEvent.click(submit);
  await userEvent.click(submit);
  expect(evidence.link).toHaveBeenCalledOnce();
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  resolveLink?.();
  expect(await screen.findByText("证据关联已建立。")).toBeTruthy();
});

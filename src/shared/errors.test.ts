import { describe, expect, it } from 'vitest';
import { toActionableMessage, toUserMessage } from './errors';

describe('错误文案映射(UX-09)', () => {
  it('把 Zod 的中文 issue 直接透传', () => {
    const raw = JSON.stringify([{ code: 'too_small', path: ['caseName'], message: '请填写案件名称。' }]);
    expect(toActionableMessage(new Error(raw), '兜底文案。')).toBe('请填写案件名称。');
  });

  it('把 IPC 远程调用错误映射为可操作的中文提示', () => {
    const message = toActionableMessage(new Error("Error invoking remote method 'cases:create': Error: boom"), '兜底文案。');
    expect(message).toContain('通信中断');
    expect(message).not.toContain('Error invoking');
  });

  it('把唯一性冲突映射为重复提示', () => {
    expect(toActionableMessage(new Error('SQLITE_CONSTRAINT: UNIQUE constraint failed: cases.case_number'), '兜底文案。')).toContain('重复');
  });

  it('把文件缺失与权限不足分别映射', () => {
    expect(toActionableMessage(new Error('ENOENT: no such file or directory'), '兜底文案。')).toContain('已不存在');
    expect(toActionableMessage(new Error('EACCES: permission denied'), '兜底文案。')).toContain('权限');
  });

  it('未知错误退回调用点兜底文案', () => {
    expect(toActionableMessage(new Error('boom'), '兜底文案。')).toBe('兜底文案。');
    expect(toActionableMessage(undefined, '兜底文案。')).toBe('兜底文案。');
  });

  it('toUserMessage 保留错误类别,并把中文领域文案原样保留', () => {
    expect(toUserMessage(new Error('关联客户不存在或已删除。')).message).toBe('关联客户不存在或已删除。');
    expect(toUserMessage(new Error('SQLITE_CONSTRAINT')).code).toBe('CONFLICT_ERROR');
    expect(toUserMessage(new Error('boom')).code).toBe('INTERNAL_ERROR');
  });
});

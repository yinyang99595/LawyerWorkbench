import { type ReactElement, useEffect, useState } from 'react';
import { BookOpen, RotateCcw, Save } from 'lucide-react';
import type { AssistantRulesView } from '../../shared/assistant-rules';

function readableError(reason: unknown, fallback: string): string {
  const raw = reason instanceof Error ? reason.message : '';
  const marker = raw.lastIndexOf('Error: ');
  const tail = (marker >= 0 ? raw.slice(marker + 'Error: '.length) : raw).trim();
  return /[\u4e00-\u9fa5]/.test(tail) && tail.length <= 240 ? tail : fallback;
}

export function AssistantRulesSettingsPanel(): ReactElement {
  const [view, setView] = useState<AssistantRulesView>();
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState<'save' | 'reset'>();
  const [confirmReset, setConfirmReset] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const api = window.lawyerWorkbench?.assistant;
    if (!api?.getRules) { setError('当前页面未连接 AI 规则服务。'); setLoading(false); return; }
    void api.getRules().then((value) => {
      setView(value);
      setContent(value.content);
    }).catch(() => setError('内置规则读取失败，请检查工作区权限后重试。')).finally(() => setLoading(false));
  }, []);

  const dirty = Boolean(view && content !== view.content);

  const save = async () => {
    if (working || !dirty) return;
    const api = window.lawyerWorkbench?.assistant;
    if (!api?.saveRules) { setError('当前页面未连接 AI 规则服务。'); return; }
    setWorking('save'); setError(undefined); setMessage(undefined); setConfirmReset(false);
    try {
      const next = await api.saveRules({ content });
      setView(next);
      setContent(next.content);
      setMessage(next.customized ? '规则已保存，下一次提问就会按新规则回答。' : '已恢复为内置规则。');
    } catch (reason) {
      setError(readableError(reason, '规则保存失败，请稍后重试；你刚才输入的内容已保留。'));
    } finally { setWorking(undefined); }
  };

  const reset = async () => {
    if (working) return;
    const api = window.lawyerWorkbench?.assistant;
    if (!api?.resetRules) { setError('当前页面未连接 AI 规则服务。'); return; }
    setWorking('reset'); setError(undefined); setMessage(undefined);
    try {
      const next = await api.resetRules();
      setView(next);
      setContent(next.content);
      setConfirmReset(false);
      setMessage('已恢复为内置规则。');
    } catch (reason) {
      setError(readableError(reason, '恢复内置规则失败，请稍后重试。'));
    } finally { setWorking(undefined); }
  };

  return <section id="assistant-rules-settings" className="ai-rules-panel" data-settings-section="rules" aria-label="AI 小助理规则设置">
    <header className="ai-rules-header">
      <div className="ai-setup-intro">
        <span className="ai-setup-icon" aria-hidden="true"><BookOpen size={18} /></span>
        <div>
          <h2 id="assistant-rules-title" tabIndex={-1}>AI 小助理规则</h2>
          <p>这是小助理每次回答都会遵守的办案边界和输出习惯。内置规则直接展示在下面，你可以按自己的习惯修改。</p>
        </div>
      </div>
      {view && <span className="ai-rules-badge" data-rules-status={view.customized ? 'customized' : 'builtin'}>{view.customized ? '自定义规则' : '内置规则'}</span>}
    </header>
    {loading && <p className="table-message">正在读取规则…</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {!loading && view && <div className="ai-rules-body">
      <label className="ai-rules-label" htmlFor="assistant-rules-editor">当前生效的规则</label>
      <textarea
        id="assistant-rules-editor"
        className="ai-rules-editor"
        aria-label="AI 小助理规则"
        spellCheck={false}
        value={content}
        rows={16}
        disabled={Boolean(working)}
        onChange={(event) => { setContent(event.target.value); setMessage(undefined); setError(undefined); setConfirmReset(false); }}
      />
      <div className="ai-rules-footer">
        <p className="ai-rules-note" role="status">
          {dirty ? '有未保存的修改。保存后，下一次提问起生效。' : view.customized ? '当前使用的是你修改过的规则；保存后下一次提问起生效。' : '当前使用的是内置规则；保存后下一次提问起生效。'}
          {view.customized && view.updatedAt ? ` 最近保存：${new Date(view.updatedAt).toLocaleString('zh-CN')}` : ''}
        </p>
        <div className="ai-rules-actions">
          {confirmReset ? <span className="ai-rules-reset-confirm" role="alert">
            <span>会替换成内置规则，当前修改将丢失。</span>
            <button type="button" className="text-button" disabled={Boolean(working)} onClick={() => setConfirmReset(false)}>取消</button>
            <button type="button" className="danger-button" disabled={Boolean(working)} onClick={() => void reset()}>{working === 'reset' ? '正在恢复…' : '确认恢复'}</button>
          </span> : <>
            <button type="button" className="secondary-button" disabled={Boolean(working) || !view.customized} onClick={() => { setConfirmReset(true); setMessage(undefined); setError(undefined); }}><RotateCcw size={14} /> 恢复内置规则</button>
            <button type="button" className="primary-button" disabled={Boolean(working) || !dirty} onClick={() => void save()}><Save size={14} /> {working === 'save' ? '正在保存…' : '保存规则'}</button>
          </>}
        </div>
      </div>
      {message && <p className="ai-rules-feedback" role="status">{message}</p>}
    </div>}
  </section>;
}
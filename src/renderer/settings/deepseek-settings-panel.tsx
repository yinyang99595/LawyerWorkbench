import { type FormEvent, type ReactElement, useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, PlugZap, ShieldCheck } from 'lucide-react';
import type { AiConfigView, DeepSeekModel } from '../../shared/ai';
import { CustomSelect } from '../components/custom-select';

export function DeepSeekSettingsPanel(): ReactElement {
  const [config, setConfig] = useState<AiConfigView>();
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState<DeepSeekModel>('deepseek-flash');
  const [apiKey, setApiKey] = useState('');
  const [revealKey, setRevealKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState<'test' | 'save'>();
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const [testResult, setTestResult] = useState<{ ok: boolean; category?: string; message: string }>();

  useEffect(() => {
    const api = window.lawyerWorkbench?.ai;
    if (!api?.getConfig) { setError('当前页面未连接 AI 配置服务。'); setLoading(false); return; }
    void api.getConfig().then((value) => {
      setConfig(value);
      setBaseUrl(value.baseUrl);
      setModel(value.model);
    }).catch(() => setError('AI 配置读取失败，请检查工作区权限后重试。')).finally(() => setLoading(false));
  }, []);

  const errorText = (reason: unknown, fallback: string): string => {
    const raw = reason instanceof Error ? reason.message : '';
    const matched = raw.match(/(?:Error:\s*)?([\u4e00-\u9fa5][^”"']{2,120}[。！？]?)$/);
    if (matched?.[1] && /API|Key|密钥|安全存储|地址|模型|规则/.test(matched[1])) return matched[1];
    return fallback;
  };

  const edited = () => {
    setMessage(undefined);
    setError(undefined);
    setTestResult(undefined);
  };

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (working) return;
    setWorking('save'); setMessage(undefined); setError(undefined); setTestResult(undefined);
    try {
      const next = await window.lawyerWorkbench.ai.saveConfig({ baseUrl, model, apiKey });
      setConfig(next); setBaseUrl(next.baseUrl); setModel(next.model); setApiKey(''); setRevealKey(false);
      setMessage(next.configured ? '已保存，API Key 已安全收好。' : '已保存，还没有填写 API Key。');
    } catch (reason) {
      setError(errorText(reason, 'AI 配置保存失败，请检查 API 地址、模型和系统安全存储。'));
    } finally { setWorking(undefined); }
  };

  const test = async () => {
    if (working) return;
    setWorking('test'); setMessage(undefined); setError(undefined); setTestResult(undefined);
    try {
      const result = await window.lawyerWorkbench.ai.testConnection({ baseUrl, model, apiKey });
      setTestResult(result);
    } catch (reason) {
      setTestResult({ ok: false, category: 'network', message: errorText(reason, '连接测试失败，请检查网络、API 地址和密钥。') });
    } finally { setWorking(undefined); }
  };

  return <section className="ai-setup-panel" data-ai-settings data-settings-section="ai" aria-labelledby="deepseek-setup-title">
    <header className="ai-setup-header">
      <div className="ai-setup-intro">
        <span className="ai-setup-icon" aria-hidden="true"><KeyRound size={18} /></span>
        <div>
          <h2 id="deepseek-setup-title" tabIndex={-1}>连接 DeepSeek</h2>
          <p>填一次你自己的 API Key，就能在案件里生成可核对的摘要，也能向 AI 小助理提问。</p>
        </div>
      </div>
      <span className="ai-setup-status" role="status" data-key-status={config?.configured ? 'configured' : 'unconfigured'} data-configured={config?.configured ? 'true' : 'false'}>
        <span className="ai-setup-status-dot" aria-hidden="true" />
        <span>API Key：</span><strong>{config?.configured ? '已配置' : '未配置'}</strong>
      </span>
    </header>
    {loading && <p className="table-message">正在读取 AI 配置…</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {!loading && config && <form className="ai-setup-form" onSubmit={(event) => void save(event)}>
      <div className="ai-setup-body">
        <div className="ai-setup-primary">
          <div className="ai-setup-field">
            <label className="ai-setup-label" htmlFor="deepseek-api-key">你的 API Key</label>
            <div className="ai-setup-key-wrap">
              <input
                id="deepseek-api-key"
                type={revealKey ? 'text' : 'password'}
                aria-label="DeepSeek API Key"
                autoComplete="off"
                spellCheck={false}
                value={apiKey}
                maxLength={400}
                disabled={Boolean(working)}
                onChange={(event) => { edited(); setApiKey(event.target.value); }}
                placeholder={config.configured ? '已保存，输入新的 Key 可更换' : '粘贴你的 DeepSeek API Key'}
              />
              <button type="button" className="ai-setup-reveal" aria-label={revealKey ? '隐藏 API Key' : '显示 API Key'} aria-pressed={revealKey} disabled={Boolean(working)} onClick={() => setRevealKey((value) => !value)}>
                {revealKey ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <small>只加密保存在这台电脑上。保存后不再显示，只告诉你“已配置”。</small>
          </div>
          {!config.secureStorageAvailable && <p className="form-error" role="alert">当前系统安全存储不可用，暂时无法保存或读取 API Key。</p>}
          <div className="ai-setup-actions">
            <button type="submit" className="primary-button ai-setup-save" disabled={Boolean(working)}>{working === 'save' ? '正在保存…' : '保存'}</button>
            <button type="button" className="secondary-button" disabled={Boolean(working)} onClick={() => void test()}><PlugZap size={15} /> {working === 'test' ? '正在测试…' : '测试连接'}</button>
          </div>
          {testResult && <p className={testResult.ok ? 'operation-feedback success ai-setup-feedback' : 'form-error ai-setup-feedback'} role={testResult.ok ? 'status' : 'alert'} data-test-category={testResult.category ?? 'ok'}>{testResult.message}</p>}
          {message && <p className="operation-feedback success ai-setup-feedback" role="status">{message}</p>}
        </div>
        <div className="ai-setup-details">
          <div className="ai-setup-details-head"><strong>连接细节</strong><span>通常保持默认就好</span></div>
          <label className="field ai-setup-field">API 地址
            <input aria-label="DeepSeek API 地址" value={baseUrl} maxLength={500} disabled={Boolean(working)} onChange={(event) => { edited(); setBaseUrl(event.target.value); }} placeholder={config.defaultBaseUrl} />
            <small>已预填官方地址，通常不用改。</small>
          </label>
          <label className="field ai-setup-field">模型
            <CustomSelect aria-label="DeepSeek 模型" value={model} disabled={Boolean(working)} options={config.models.map((item) => ({ value: item.value, label: item.label }))} onChange={(value) => { edited(); setModel(value as DeepSeekModel); }} />
            <small>日常问答选快速模型；需要更深分析时再切换。</small>
          </label>
          <p className="ai-setup-privacy"><ShieldCheck size={14} aria-hidden="true" /><span>测试只发送一句固定短文本，不会带上案件内容。官方地址核对日期：{config.docsVerifiedOn}。</span></p>
        </div>
      </div>
    </form>}
  </section>;
}
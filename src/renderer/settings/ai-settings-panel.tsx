import { type FormEvent, type ReactElement, useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff, KeyRound, PlugZap, ShieldCheck } from 'lucide-react';
import {
  AI_PROVIDER_PROFILES,
  type AiConfigView,
  type AiProviderId,
  type AiProviderView
} from '../../shared/ai';
import { CustomSelect } from '../components/custom-select';

interface ProviderDraft {
  baseUrl: string;
  modelSelect: string;
  customModel: string;
  apiKey: string;
}

interface PanelFeedback {
  kind: 'save' | 'test';
  ok: boolean;
  provider: AiProviderId;
  category?: string;
  message: string;
}

const CUSTOM_MODEL_OPTION = '__custom__';

function verifiedModels(provider: AiProviderId): ReadonlyArray<{ value: string; label: string }> {
  const profile = AI_PROVIDER_PROFILES.find((item) => item.id === provider);
  return profile ? profile.models.map((item) => ({ value: item.value, label: item.label })) : [];
}

function draftFromView(view: AiProviderView): ProviderDraft {
  const known = verifiedModels(view.id).some((item) => item.value === view.model);
  return {
    baseUrl: view.baseUrl,
    modelSelect: known ? view.model : CUSTOM_MODEL_OPTION,
    customModel: known ? '' : view.model,
    apiKey: ''
  };
}

function effectiveModel(draft: ProviderDraft): string {
  return draft.modelSelect === CUSTOM_MODEL_OPTION ? draft.customModel.trim() : draft.modelSelect;
}

/**
 * 统一的“连接 AI 服务”面板：先选厂商，再填当前厂商的 Key。
 * 未保存的输入只保存在组件内存中，离开设置页即丢弃，不写入 localStorage、日志或磁盘。
 */
export function AiSettingsPanel(): ReactElement {
  const [config, setConfig] = useState<AiConfigView>();
  const [editingProvider, setEditingProvider] = useState<AiProviderId>('deepseek');
  const [drafts, setDrafts] = useState<Partial<Record<AiProviderId, ProviderDraft>>>({});
  const [revealKey, setRevealKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState<'test' | 'save'>();
  const [feedback, setFeedback] = useState<PanelFeedback>();
  const [loadError, setLoadError] = useState<string>();

  useEffect(() => {
    const api = window.lawyerWorkbench?.ai;
    if (!api?.getConfig) { setLoadError('当前页面未连接 AI 配置服务。'); setLoading(false); return; }
    void api.getConfig().then((value) => {
      setConfig(value);
      setEditingProvider(value.activeProvider);
      setDrafts({ [value.activeProvider]: draftFromView(value.providers.find((item) => item.id === value.activeProvider) ?? value.providers[0]) });
    }).catch(() => setLoadError('AI 配置读取失败，请检查工作区权限后重试。')).finally(() => setLoading(false));
  }, []);

  const selectedView = useMemo(
    () => config?.providers.find((item) => item.id === editingProvider) ?? config?.providers[0],
    [config, editingProvider]
  );
  const currentDraft = selectedView ? drafts[selectedView.id] : undefined;
  const providerOptions = useMemo(
    () => (config?.providers ?? []).map((item) => ({ value: item.id, label: item.displayName })),
    [config]
  );
  const modelOptions = useMemo(() => {
    if (!selectedView) return [];
    return [
      ...verifiedModels(selectedView.id),
      { value: CUSTOM_MODEL_OPTION, label: '自定义模型 ID…' }
    ];
  }, [selectedView]);

  const errorText = (reason: unknown, fallback: string): string => {
    const raw = reason instanceof Error ? reason.message : '';
    const matched = raw.match(/(?:Error:\s*)?([\u4e00-\u9fa5][^”"']{2,120}[。！？]?)$/);
    if (matched?.[1] && /API|Key|密钥|安全存储|地址|模型|规则|厂商/.test(matched[1])) return matched[1];
    return fallback;
  };

  const clearTransient = () => {
    setFeedback(undefined);
  };

  const updateDraft = (patch: Partial<ProviderDraft>) => {
    if (!selectedView) return;
    clearTransient();
    setDrafts((prev) => {
      const existing = prev[selectedView.id] ?? draftFromView(selectedView);
      return { ...prev, [selectedView.id]: { ...existing, ...patch } };
    });
  };

  const changeProvider = (nextId: string) => {
    const next = config?.providers.find((item) => item.id === nextId);
    if (!next) return;
    setEditingProvider(next.id);
    setRevealKey(false);
    clearTransient();
    setDrafts((prev) => {
      if (prev[next.id]) return prev;
      return { ...prev, [next.id]: draftFromView(next) };
    });
  };

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (working || !selectedView || !currentDraft) return;
    const provider = selectedView.id;
    const displayName = selectedView.displayName;
    setWorking('save');
    clearTransient();
    try {
      const next = await window.lawyerWorkbench.ai.saveConfig({
        provider,
        baseUrl: currentDraft.baseUrl,
        model: effectiveModel(currentDraft),
        apiKey: currentDraft.apiKey
      });
      setConfig(next);
      const savedView = next.providers.find((item) => item.id === provider) ?? next.providers[0];
      setDrafts((prev) => ({ ...prev, [provider]: draftFromView(savedView) }));
      setRevealKey(false);
      setFeedback({ kind: 'save', ok: true, provider, message: `已保存，${displayName} 的 API Key 已加密保存，并已设为当前生效厂商。` });
    } catch (reason) {
      setFeedback({
        kind: 'save',
        ok: false,
        provider,
        message: errorText(reason, `保存失败，请检查 ${displayName} 的 API 地址、模型和系统安全存储后重试。`)
      });
    } finally {
      setWorking(undefined);
    }
  };

  const test = async () => {
    if (working || !selectedView || !currentDraft) return;
    const provider = selectedView.id;
    setWorking('test');
    clearTransient();
    try {
      const result = await window.lawyerWorkbench.ai.testConnection({
        provider,
        baseUrl: currentDraft.baseUrl,
        model: effectiveModel(currentDraft),
        apiKey: currentDraft.apiKey
      });
      setFeedback({
        kind: 'test',
        ok: result.ok,
        provider: result.provider ?? provider,
        category: result.category,
        message: result.message
      });
    } catch (reason) {
      setFeedback({
        kind: 'test',
        ok: false,
        provider,
        category: 'network',
        message: errorText(reason, '连接测试失败，请检查网络、API 地址和密钥后重试。')
      });
    } finally {
      setWorking(undefined);
    }
  };

  const activeLabel = config?.activeProviderLabel ?? '';
  const editingName = selectedView?.displayName ?? '';
  const editingIsActive = Boolean(config && selectedView && config.activeProvider === selectedView.id);

  return <section className="ai-setup-panel" data-ai-settings data-settings-section="ai" aria-labelledby="ai-setup-title">
    <header className="ai-setup-header">
      <div className="ai-setup-intro">
        <span className="ai-setup-icon" aria-hidden="true"><KeyRound size={18} /></span>
        <div>
          <h2 id="ai-setup-title" tabIndex={-1}>连接 AI 服务</h2>
          <p>选择一家已接入的厂商，填一次你自己的 API Key，就能在案件里生成可核对的摘要，也能向 AI 小助理提问。</p>
        </div>
      </div>
      {config && selectedView && <div className="ai-setup-status-group">
        <span
          className="ai-setup-status"
          role="status"
          data-key-status={selectedView.configured ? 'configured' : 'unconfigured'}
          data-configured={selectedView.configured ? 'true' : 'false'}
          data-provider={selectedView.id}
        >
          <span className="ai-setup-status-dot" aria-hidden="true" />
          <span>{selectedView.displayName} API Key：</span><strong>{selectedView.configured ? '已配置' : '未配置'}</strong>
        </span>
        <span className="ai-setup-active" data-active-provider={config.activeProvider}>
          当前生效：<strong>{activeLabel}</strong>
        </span>
      </div>}
    </header>
    {loading && <p className="table-message">正在读取 AI 配置…</p>}
    {loadError && <p className="form-error" role="alert">{loadError}</p>}
    {!loading && config && selectedView && currentDraft && <form className="ai-setup-form" onSubmit={(event) => void save(event)}>
      <div className="ai-setup-body">
        <div className="ai-setup-primary">
          <section className="ai-setup-scope" aria-live="polite">
            <strong>{editingIsActive ? `当前生效厂商：${activeLabel}` : `正在编辑：${editingName}（尚未生效）`}</strong>
            <span>{editingIsActive
              ? '切换厂商后只有点击“保存”并成功，才会改变当前生效服务。'
              : `当前生效仍是 ${activeLabel}；保存成功后才会切换到 ${editingName}。`}</span>
          </section>
          <div className="ai-setup-field">
            <span className="ai-setup-label">厂商</span>
            <CustomSelect
              className="ai-setup-provider-select"
              aria-label="AI 厂商"
              value={selectedView.id}
              disabled={Boolean(working)}
              options={providerOptions}
              onChange={(value) => changeProvider(value)}
            />
            <small>只列出已核实官方端点与模型、并完成适配的厂商。</small>
          </div>
          <div className="ai-setup-field">
            <label className="ai-setup-label" htmlFor="ai-api-key">{editingName} API Key</label>
            <div className="ai-setup-key-wrap">
              <input
                id="ai-api-key"
                type={revealKey ? 'text' : 'password'}
                aria-label={`${editingName} API Key`}
                autoComplete="off"
                spellCheck={false}
                value={currentDraft.apiKey}
                maxLength={400}
                disabled={Boolean(working)}
                onChange={(event) => updateDraft({ apiKey: event.target.value })}
                placeholder={selectedView.configured ? `${editingName} 已保存 Key，输入新的 Key 可更换` : `粘贴你的 ${editingName} API Key`}
              />
              <button
                type="button"
                className="ai-setup-reveal"
                aria-label={revealKey ? '隐藏 API Key' : '显示 API Key'}
                aria-pressed={revealKey}
                disabled={Boolean(working)}
                onClick={() => setRevealKey((value) => !value)}
              >
                {revealKey ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
              </button>
            </div>
            <small>保存后清空输入，只显示“已配置”。本页内切换厂商会保留各厂商尚未保存的输入，离开设置页即丢弃。</small>
          </div>
          {!config.secureStorageAvailable && <p className="form-error" role="alert">当前系统安全存储不可用，暂时无法保存或读取 API Key。</p>}
          <div className="ai-setup-actions">
            <button
              type="submit"
              className="primary-button ai-setup-save"
              disabled={Boolean(working)}
              aria-busy={working === 'save'}
            >
              <span className="ai-setup-button-label">{working === 'save' ? '正在保存…' : '保存'}</span>
            </button>
            <button
              type="button"
              className="secondary-button ai-setup-test"
              disabled={Boolean(working)}
              aria-busy={working === 'test'}
              onClick={() => void test()}
            >
              <PlugZap size={15} aria-hidden="true" />
              <span className="ai-setup-button-label">{working === 'test' ? '正在测试…' : '测试连接'}</span>
            </button>
          </div>
          {feedback?.kind === 'test' && <p
            className={feedback.ok ? 'operation-feedback success ai-setup-feedback' : 'form-error ai-setup-feedback'}
            role={feedback.ok ? 'status' : 'alert'}
            data-test-provider={feedback.provider}
            data-test-category={feedback.category ?? 'ok'}
          >{feedback.message}</p>}
          {feedback?.kind === 'save' && <p
            className={feedback.ok ? 'operation-feedback success ai-setup-feedback' : 'form-error ai-setup-feedback'}
            role={feedback.ok ? 'status' : 'alert'}
            data-save-provider={feedback.provider}
          >{feedback.message}</p>}
        </div>
        <div className="ai-setup-details">
          <div className="ai-setup-details-head"><strong>连接细节</strong><span>通常保持默认就好</span></div>
          <label className="field ai-setup-field">API 地址
            <input
              aria-label={`${editingName} API 地址`}
              value={currentDraft.baseUrl}
              maxLength={500}
              disabled={Boolean(working)}
              onChange={(event) => updateDraft({ baseUrl: event.target.value })}
              placeholder={selectedView.defaultBaseUrl}
            />
            <small>已预填 {editingName} 官方地址，通常不用改；仅本机测试地址可使用 HTTP。</small>
          </label>
          <div className="field ai-setup-field">
            <span className="ai-setup-label">{editingName} 模型</span>
            <CustomSelect
              aria-label={`${editingName} 模型`}
              value={currentDraft.modelSelect}
              disabled={Boolean(working)}
              options={modelOptions}
              onChange={(value) => {
                if (value === CUSTOM_MODEL_OPTION) {
                  updateDraft({ modelSelect: CUSTOM_MODEL_OPTION, customModel: currentDraft.customModel || (currentDraft.modelSelect === CUSTOM_MODEL_OPTION ? '' : currentDraft.modelSelect) });
                } else {
                  updateDraft({ modelSelect: value });
                }
              }}
            />
            {currentDraft.modelSelect === CUSTOM_MODEL_OPTION && <input
              aria-label={`${editingName} 自定义模型 ID`}
              value={currentDraft.customModel}
              maxLength={120}
              disabled={Boolean(working)}
              placeholder="填写厂商控制台中的模型 ID"
              onChange={(event) => updateDraft({ customModel: event.target.value })}
            />}
            <small>日常问答选快速模型；需要更深分析时再切换，也可填写自定义模型 ID。</small>
          </div>
          <p className="ai-setup-docs">
            官方文档：<span className="ai-setup-docs-url">{selectedView.docsUrl}</span>
            <small>核对日期：{selectedView.docsVerifiedOn}</small>
          </p>
          <p className="ai-setup-privacy"><ShieldCheck size={14} aria-hidden="true" /><span>API Key 只在本机通过 DPAPI（Electron safeStorage）加密保存，不写入日志，保存后不回显。测试只发送固定短文本，不携带案件材料。</span></p>
        </div>
      </div>
    </form>}
  </section>;
}

/** 兼容旧导出名。 */
export const DeepSeekSettingsPanel = AiSettingsPanel;

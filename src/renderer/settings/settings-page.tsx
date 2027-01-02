import { type ReactElement, useEffect, useState } from 'react';
import { UpdatePanel } from '../components/update-panel';
import { CustomSelect } from '../components/custom-select';
import { useOptionalTheme, useThemeControllerState, type ThemeController, type ThemePreference, type ThemeTransition, type TitleMaterial } from '../theme/theme-state';
import { DatabaseBackup, Settings } from 'lucide-react';
import type { BackupSummary } from '../../shared/settings';
import { AiSettingsPanel } from './ai-settings-panel';
import { AssistantRulesSettingsPanel } from './assistant-rules-settings';

interface SettingsPageProps {
  onChoice?: () => void;
  available?: string;
  onRead?: (kind: 'greeting' | 'notice') => void;
  focusSection?: 'ai' | 'rules';
  focusTick?: number;
}

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' }
];

const THEME_TRANSITION_OPTIONS: Array<{ value: ThemeTransition; label: string }> = [
  { value: 'ink', label: '水墨扩散（默认）' },
  { value: 'icon', label: '图标轻切换' }
];

const TITLE_MATERIAL_OPTIONS: Array<{ value: TitleMaterial; label: string }> = [
  { value: 'silver', label: '银色（默认）' },
  { value: 'blue', label: '蓝色' },
  { value: 'amber', label: '琥珀色' },
  { value: 'pearl', label: '珠光' },
  { value: 'off', label: '关闭' }
];

const TITLE_MATERIAL_LABELS: Record<TitleMaterial, string> = {
  silver: '银色',
  blue: '蓝色',
  amber: '琥珀色',
  pearl: '珠光',
  off: '关闭'
};

function dataError(reason: unknown): string {
  const message = reason instanceof Error ? reason.message.split('Error: ').pop() : undefined;
  return message && /^[\u4e00-\u9fa5，。、；]+$/.test(message) ? message : '操作失败，请检查备份文件、磁盘空间和权限。';
}

export function SettingsPage(props: SettingsPageProps): ReactElement {
  const sharedTheme = useOptionalTheme();
  return sharedTheme
    ? <SettingsPageContent {...props} theme={sharedTheme} />
    : <StandaloneSettingsPage {...props} />;
}

function StandaloneSettingsPage(props: SettingsPageProps): ReactElement {
  const theme = useThemeControllerState();
  return <SettingsPageContent {...props} theme={theme} />;
}

function SettingsPageContent({ onRead, onChoice, available, theme, focusSection, focusTick }: SettingsPageProps & { theme: ThemeController }): ReactElement {
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const [operation, setOperation] = useState<'backup' | 'restore'>();
  const [lastBackup, setLastBackup] = useState<string>();
  const [working, setWorking] = useState(false);

  useEffect(() => {
    void window.lawyerWorkbench.settings.activity?.().then(({ backupAt }) => {
      if (backupAt) setLastBackup(current => current ?? new Date(backupAt).toLocaleString('zh-CN'));
    }).catch(() => setError('无法读取上次备份时间，请检查工作区权限。'));
    void window.lawyerWorkbench.settings.get().then(() => setLoaded(true)).catch(() => setError('设置加载失败，请重新启动应用后重试。'));
  }, []);

  useEffect(() => {
    if (!loaded || !focusSection) return;
    const heading = document.querySelector<HTMLElement>(`[data-settings-section="${focusSection}"] h2`);
    if (!heading) return;
    heading.scrollIntoView({ block: 'start' });
    heading.focus({ preventScroll: true });
  }, [loaded, focusSection, focusTick]);

  const changeTheme = async (next: ThemePreference) => {
    setWorking(true); setError(undefined); setMessage(undefined);
    try {
      await theme.setPreference(next);
      setMessage('主题已保存。');
    } catch { setError('主题保存失败，请稍后重试。'); } finally { setWorking(false); }
  };

  const changeThemeTransition = async (next: ThemeTransition) => {
    setWorking(true); setError(undefined); setMessage(undefined);
    try {
      await theme.setTransition(next);
      setMessage(next === 'ink' ? '主题切换动画已设为水墨扩散。' : '主题切换动画已设为图标轻切换。');
    } catch { setError('动画切换设置保存失败，请稍后重试。'); } finally { setWorking(false); }
  };

  const changeTitleMaterial = async (next: TitleMaterial) => {
    setWorking(true); setError(undefined); setMessage(undefined);
    try {
      await theme.setTitleMaterial(next);
      setMessage(next === 'off' ? '标题材质已关闭，标题恢复为普通文字。' : `标题材质已设为${TITLE_MATERIAL_LABELS[next]}。`);
    } catch { setError('标题材质设置保存失败，请稍后重试。'); } finally { setWorking(false); }
  };

  const createBackup = async () => {
    setWorking(true); setOperation('backup'); setError(undefined); setMessage(undefined);
    try {
      const backup: BackupSummary = await window.lawyerWorkbench.settings.createBackup();
      setLastBackup(new Date(backup.createdAt).toLocaleString('zh-CN'));
      setMessage(`备份已完成，包含 ${backup.entryCount} 项数据，数据库版本 ${backup.databaseSchemaVersion}。`);
    } catch (reason) { setError(dataError(reason)); } finally { setWorking(false); setOperation(undefined); }
  };

  const restore = async () => {
    setWorking(true); setOperation('restore'); setError(undefined); setMessage(undefined);
    try {
      const restored = await window.lawyerWorkbench.settings.restoreBackup();
      setMessage(restored ? '恢复成功，请重新打开应用。' : '已取消恢复。');
    } catch (reason) { setError(dataError(reason)); } finally { setWorking(false); setOperation(undefined); }
  };

  return <section className="case-list-page"><div className="page-heading"><div><p className="eyebrow">应用与数据</p><h1>设置</h1></div></div>
    {error && <p className="form-error">{error}</p>}{message && <p className="subtle-empty">{message}</p>}
    {!loaded ? <p className="table-message">正在加载设置...</p> : <><section className="form-section"><div className="section-title"><h2><Settings size={17} /> 外观</h2></div>
      <label className="field">主题
        <CustomSelect
          className="settings-theme-select"
          aria-label="应用主题"
          value={theme.preference}
          options={THEME_OPTIONS}
          disabled={working}
          onChange={(next) => { void changeTheme(next as ThemePreference); }}
        />
      </label>
      <p className="subtle-empty">主题选择会立即生效并同步到顶栏切换按钮；“跟随系统”会随系统深浅色自动切换。</p>
      <label className="field">动画切换
        <CustomSelect
          className="settings-theme-select"
          aria-label="主题切换动画"
          value={theme.transition}
          options={THEME_TRANSITION_OPTIONS}
          disabled={working}
          onChange={(next) => { void changeThemeTransition(next as ThemeTransition); }}
        />
      </label>
      <p className="subtle-empty">“水墨扩散”从点击位置展开新主题；“图标轻切换”只让按钮内的日 / 月图标轻微过渡。系统要求减少动效时自动改为即时切换。</p>
      <label className="field">标题材质
        <CustomSelect
          className="settings-theme-select"
          aria-label="液态金属标题材质"
          value={theme.titleMaterial}
          options={TITLE_MATERIAL_OPTIONS}
          disabled={working}
          onChange={(next) => { void changeTitleMaterial(next as TitleMaterial); }}
        />
      </label>
      <p className="subtle-empty">仅用于侧栏“律师工作台”字标与首页“工作台”标题，正文、表格、表单和法律内容不使用。默认银色，即时生效并保留到下次启动；减少动效时静止显示，图形加速不可用时退回静态金属渐变。</p></section>
      <AiSettingsPanel />
      <AssistantRulesSettingsPanel />
      <section className="form-section"><div className="section-title"><h2><DatabaseBackup size={17} /> 数据备份</h2></div><p className="subtle-empty">备份会包含本地数据库、受控文件和应用配置，并保存在当前用户的数据目录。普通 ZIP 备份未经加密，请妥善保管；软件不会自动上传或分享备份。</p>
        {lastBackup && <p>上次成功备份时间：{lastBackup}</p>}
        {operation && <p role="status">{operation === 'backup' ? '正在创建并校验备份…' : '正在处理恢复请求，请勿关闭应用…'}</p>}
        <div><button type="button" className="secondary-button" disabled={working} onClick={() => void createBackup()}><DatabaseBackup size={16} /> 创建本地备份</button>
          <button type="button" className="secondary-button" disabled={working} onClick={() => void restore()}>从备份恢复</button></div></section>
      <UpdatePanel onChoice={onChoice} available={available} />
      {onRead && <section className="form-section"><h2>关于工作台</h2>
        <div className="form-actions"><button className="secondary-button" onClick={() => onRead('greeting')}>开发者寄语</button>
        <button className="secondary-button" onClick={() => onRead('notice')}>更新公告</button></div>
      </section>}</>}
  </section>;
}
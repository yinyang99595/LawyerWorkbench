import { type ReactElement, useEffect, useState } from 'react';
import { UpdatePanel } from '../components/update-panel';
import { DatabaseBackup, Save, Settings } from 'lucide-react';
import type { AppConfiguration, BackupSummary } from '../../shared/settings';

function dataError(reason: unknown): string {
  const message = reason instanceof Error ? reason.message.split('Error: ').pop() : undefined;
  return message && /^[\u4e00-\u9fa5，。、；]+$/.test(message) ? message : '操作失败，请检查备份文件、磁盘空间和权限。';
}

export function SettingsPage({ onRead, onChoice, available }: { onChoice?: () => void; available?: string; onRead?: (kind: 'greeting' | 'notice') => void }): ReactElement {
  const [configuration, setConfiguration] = useState<AppConfiguration>();
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const [operation, setOperation] = useState<'backup' | 'restore'>();
  const [lastBackup, setLastBackup] = useState<string>();
  const [working, setWorking] = useState(false);

  useEffect(() => {
    void window.lawyerWorkbench.settings.activity?.().then(({ backupAt }) => {
      if (backupAt) setLastBackup(current => current ?? new Date(backupAt).toLocaleString('zh-CN'));
    }).catch(() => setError('无法读取上次备份时间，请检查工作区权限。'));
    void window.lawyerWorkbench.settings.get().then(setConfiguration).catch(() => setError('设置加载失败，请重新启动应用后重试。'));
  }, []);

  const save = async () => {
    if (!configuration) return;
    setWorking(true); setError(undefined); setMessage(undefined);
    try {
      const updated = await window.lawyerWorkbench.settings.update({ theme: configuration.theme });
      setConfiguration(updated);
      document.documentElement.dataset.theme = updated.theme;
      setMessage('设置已保存。');
    } catch { setError('设置保存失败，请稍后重试。'); } finally { setWorking(false); }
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
    {!configuration ? <p className="table-message">正在加载设置...</p> : <><section className="form-section"><div className="section-title"><h2><Settings size={17} /> 常规</h2></div><label className="field">主题<select aria-label="应用主题" value={configuration.theme} disabled={working} onChange={(event) => setConfiguration({ ...configuration, theme: event.target.value as AppConfiguration['theme'] })}><option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select></label><div><button type="button" className="primary-button" disabled={working} onClick={() => void save()}><Save size={16} /> 保存设置</button></div></section>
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

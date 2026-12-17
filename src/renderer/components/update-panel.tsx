import { useEffect, useRef, useState } from 'react';
import { APPLICATION_VERSION } from '../../shared/application-identity';

export function UpdatePanel({ onChoice, available }: { onChoice?: () => void; available?: string }) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(available ? '发现新版 ' + available + '。请先备份，再下载安装。' : '');
  const changed = useRef(false);
  useEffect(() => {
    void window.lawyerWorkbench.settings.activity?.().then(state => {
      if (!changed.current) setEnabled(Boolean(state.checkOnStart));
    }).catch(() => setMessage('读取更新偏好失败，请重试。'));
  }, []);
  async function run(action: 'check' | 'toggle' | 'open') {
    if (busy) return;
    setBusy(true);
    const api = window.lawyerWorkbench.settings;
    try {
      if (action === 'toggle') {
        changed.current = true;
        await api.setChecks(!enabled);
        setEnabled(!enabled);
        onChoice?.();
        setMessage(enabled ? '已关闭启动检查。' : '已开启启动检查。');
      } else if (action === 'open') {
        await api.openReleases();
      } else {
        setMessage('正在查询 GitHub…');
        const result = await api.checkUpdates(false);
        if (!result) throw new Error();
        setMessage(result.available ? '发现新版 ' + result.version + '。请先备份，再前往 GitHub 下载并安装。' : '当前版本已是最新或更高版本。');
      }
    } catch {
      setMessage(action === 'toggle' ? '未保存，请检查目录权限。' : action === 'open' ? '打开失败，请检查默认浏览器。' : '暂时无法确认最新版本。请检查网络，或前往 GitHub 查看发布情况。');
    } finally { setBusy(false); }
  }
  return <section className="form-section">
    <h2>软件更新 · 当前版本 {APPLICATION_VERSION}</h2>
    <p>检查时仅向 GitHub 查询公开版本信息。不会上传案件材料、自动下载或安装。</p>
    <label><input type="checkbox" checked={enabled} disabled={busy} onChange={() => void run('toggle')} />启动时检查更新（默认关闭）</label>
    <div className="form-actions">
      <button className="primary-button" disabled={busy} onClick={() => void run('check')}>检查更新</button>
      <button className="secondary-button" disabled={busy} onClick={() => void run('open')}>前往 GitHub 下载</button>
    </div>
    <p role="status">{message}</p>
  </section>;
}

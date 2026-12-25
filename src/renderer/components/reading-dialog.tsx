import { useEffect, useRef } from 'react';
import { APPLICATION_VERSION } from '../../shared/application-identity';
import { useFocusRestoreOnClose } from './use-focus-restore';

export function ReadingDialog({ kind, close }: { kind: 'greeting' | 'notice'; close(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const greeting = kind === 'greeting';
  useFocusRestoreOnClose();
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog className="reading" ref={dialog} role="dialog" aria-labelledby="reading-heading"
    onCancel={event => { event.preventDefault(); close(); }}
    onKeyDown={event => { if (event.key === 'Escape' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }}>
    <h2 id="reading-heading">{greeting ? '开发者寄语' : '更新公告'}</h2>
    {greeting ? <article>
      <p>送给所有使用本工作台的用户们</p>
      <blockquote>{'“愿我的静胜过我内心的躁动\n愿我的德胜过我的蠢\n愿我的仁慈胜过我的怒火”'}</blockquote>
      <p>{'记得做自己喜欢的事\n祝大家天天开心'}</p>
      <footer>{'Yang\n2026.12.17'}</footer>
    </article> : <article>
      <h3>版本 {APPLICATION_VERSION} · 2026.12.17</h3>
      <h2>有了新版，工作台会告诉你</h2>
      <p>以前，得先装上新版本，才能看到更新公告。从这次起，你可以让工作台帮你留意下一次更新。</p>
      <p><strong>想收到提醒？</strong>在「设置 → 软件更新」开启「启动时检查更新」。有新版时，首页会显示版本号。手头正忙，可以稍后再看，也可以跳过这一版。</p>
      <p><strong>想自己查？</strong>随时点「检查更新」，不用开启提醒。检查只向 GitHub 查询公开版本信息，不会上传案件、客户或文件。</p>
      <p>工作台不会自行下载、安装或打断编辑。准备升级时，先备份，退出工作台，再从 GitHub 下载新版安装包，覆盖安装即可。</p>
      <details><summary>历史版本 · 0.1.1</summary>
      <p>修复部分 Windows 设备上启动时误报“工作区路径在安全检查期间发生变化”的问题。工作台会再次核对文件身份和所在磁盘。</p>
      <p>新增开发者寄语和更新公告。可在设置中随时重读，阅读状态保存在本地。</p>
      </details>
      <details><summary>历史版本 · 0.1.0</summary>
        <p>已提供案件与客户管理、文书与证据、任务与日历、全局搜索、本地备份与恢复。</p>
      </details>
    </article>}
    <div className="reading-actions"><button className="primary-button" onClick={close}>{greeting ? '我读完了' : '我知道了'}</button></div>
  </dialog>;
}

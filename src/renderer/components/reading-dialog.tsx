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
      <h3>版本 {APPLICATION_VERSION} · 2026.12.27</h3>
      <h2>AI 小助理更顺手：直接发送，规则可改</h2>
      <p><strong>少一步确认，直接回答：</strong>AI 小助理现在会根据你的问题和已选材料直接回答，不再弹出发送前确认；纯本地查日程、待办依旧不会调用 DeepSeek。</p>
      <p><strong>内置规则看得见、改得了：</strong>设置页新增「AI 小助理规则」，完整展示内置办案规范；你可以直接修改并保存，也可以恢复内置规则。修改后的规则保存在本地工作区，从下一次提问起生效。</p>
      <p><strong>连接 DeepSeek 更轻松：</strong>设置页的 API Key 界面重新梳理，输入、查看明文、测试连接和保存都更安静清楚；保存后仍只显示“已配置”，测试连接也只发送一句固定短文本。</p>
      <p><strong>来源回跳继续保留：</strong>回答中的 [S1] 来源芯片可点回专注阅读器并高亮原句，再返回刚才的回答不重新请求；无效编号会标为“待核实”，生成中可随时停止。</p>
      <details><summary>历史版本 · 0.2.8</summary>
        <p>AI 小助理上线：顶部入口与右侧可调宽抽屉，本地全库检索、[S1] 来源编号、点击跳回专注阅读器高亮，生成中可停止，索引可一键重建。</p>
      </details>
      <details><summary>历史版本 · 0.2.7</summary>
        <p>专注阅读器内「快捷记录」可先写后选案并保存到乙案；草稿改存工作区数据库，立即关窗仍可恢复且不重复生成任务；材料跟进核对所属案件；设置中填写自己的 DeepSeek API Key 后可生成可核对、可复制的案件摘要草稿。</p>
      </details>
      <details><summary>历史版本 · 0.2.6</summary>
        <p>新增快捷记录、来电记录与材料跟进；完善续办入口、双栏宽度与时间文案。</p>
      </details>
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

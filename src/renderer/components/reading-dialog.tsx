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
      <h3>版本 {APPLICATION_VERSION} · 2027.01.02</h3>
      <h2>液态玻璃界面、液态金属标题与图片附件</h2>
      <p><strong>AI 小助理开合更自然：</strong>打开时右侧玻璃面板从窗口右缘平滑抽出（约 0.28 秒），外沿先亮起、标题与内容随后到位；收起约 0.18 秒沿原路收回右缘，正文先淡去。打开一半收起、收起一半再打开会从当前位置平滑反向，不跳回起点也不重播；动画期间即可输入，也可随时用顶栏按钮或 Ctrl+Shift+A 切换。收起不打断生成，后台完成提示不推动页面。</p>
      <p><strong>AI 输入框支持图片：</strong>可以选择、粘贴或拖入 PNG / JPEG / WebP 图片（最多 6 张），添加后按顺序显示真实缩略图、大小与移除按钮，不合格的文件会逐条说明原因。带图发送前会弹出一次外发确认，写明接收厂商、图片张数与总大小；确认前不会发起网络请求。图片只随本次请求发送，不写入案件证据、备份、数据库或日志，历史记录只显示“本次附 N 张图片”。</p>
      <p><strong>上下文设置收成一行：</strong>当前案件 / 全工作台切换、当前模型与已选材料数折叠成一行摘要，需要时再展开选择模型、勾选材料或重建本地索引；草稿文字与待发图片按案件和全工作台分别保留。</p>
      <p><strong>液态玻璃导航与搜索：</strong>侧栏当前项由独立玻璃滑块跟随，点击时图标有克制的语义动效；顶栏搜索胶囊可点击或按 Ctrl+K 展开并聚焦，按 Esc 收起并把焦点还给入口，展开前后不挤动右侧按钮。</p>
      <p><strong>首页指标与液态金属标题：</strong>首页四枚关键指标以轻微扇形叠放，鼠标移入或键盘聚焦时展开为整行，移动指针有约 5° 的有限倾斜；窄窗口与减少动效时直接平铺。设置 → 外观新增“标题材质”：银色（默认）、蓝色、琥珀色、珠光或关闭，即时生效并保留到下次启动；图形加速不可用、离开视口或减少动效时退回静态金属渐变。</p>
      <p><strong>降级更完整：</strong>系统要求减少透明度、增强对比度或强制颜色时，玻璃表面自动回到可读的实色或系统色；减少动效时以上新动效均为即时完成。</p>
      <details><summary>历史版本 · 0.3.0</summary>
        <p><strong>更多 AI 厂商，更稳的引用与阅读</strong></p>
        <p><strong>七家 AI 厂商统一管理：</strong>设置页可分别配置 DeepSeek、OpenAI、Anthropic Claude、Google Gemini、通义千问、Kimi 与智谱 GLM，每家独立保存地址、模型与加密 Key；切换厂商并保存成功后才生效，旧版已保存的 DeepSeek Key 升级后继续保留，无需重填。</p>
        <p><strong>AI 小助理更不打扰阅读：</strong>流式回答只在你停留在底部附近时跟随，上滚核对前文不会被拉回；收起抽屉后，顶栏会显示生成中、已完成、失败或已停止，后台完成提示不遮挡页面控件。回答与摘要中的来源芯片可悬停或键盘聚焦查看本次实际发送的来源摘录，只展示来源原文，不做“已核实”判断。</p>
        <p><strong>案件摘要与输入更稳：</strong>案件摘要关闭后重开保留原来的滚动位置与已选内容；搜索输入停顿约 200ms 后再查询并保留旧结果，键盘选中项有“第 k/n 项”提示；案件表格支持 Shift 连选与表头半选。</p>
        <p><strong>连续处理更顺手：</strong>连续完成待办保留最近 5 条撤销入口，悬停、聚焦或页面切到后台时暂停倒计时；5 类瞬态菜单启用克制的半透明模糊，系统要求降低透明度、增强对比度或减少动效时自动回退。</p>
        <p><strong>界面轻动效与图标提示：</strong>主题切换默认恢复从点击位置展开的水墨扩散，可在“设置 → 动画切换”改为 Sun / Moon 图标轻切换；无文字图标按钮在约 0.5 秒悬停或键盘聚焦时显示说明标签，Esc 可只关闭标签；系统要求减少动效时均为即时切换。</p>
      </details>
      <details><summary>历史版本 · 0.2.9</summary>
        <p><strong>AI 小助理更顺手：直接发送，规则可改</strong></p>
        <p><strong>少一步确认，直接回答：</strong>AI 小助理现在会根据你的问题和已选材料直接回答，不再弹出发送前确认；纯本地查日程、待办依旧不会调用 DeepSeek。</p>
        <p><strong>内置规则看得见、改得了：</strong>设置页新增「AI 小助理规则」，完整展示内置办案规范；你可以直接修改并保存，也可以恢复内置规则。修改后的规则保存在本地工作区，从下一次提问起生效。</p>
        <p><strong>连接 DeepSeek 更轻松：</strong>设置页的 API Key 界面重新梳理，输入、查看明文、测试连接和保存都更安静清楚；保存后仍只显示“已配置”，测试连接也只发送一句固定短文本。</p>
        <p><strong>来源回跳继续保留：</strong>回答中的 [S1] 来源芯片可点回专注阅读器并高亮原句，再返回刚才的回答不重新请求；无效编号会标为“待核实”，生成中可随时停止。</p>
      </details>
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

/**
 * 渲染层样式契约检查(UX-01 / UX-02 / UX-05)。
 * 这属于跨渲染层与构建的静态契约,放在 scripts/ 下执行,不引入渲染层 Node 依赖。
 * 可用 PLW_CSS_UNDER_TEST 指向另一份样式表做"修复前"对照(先红后绿)。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const cssPath = process.env.PLW_CSS_UNDER_TEST
  ? resolve(process.env.PLW_CSS_UNDER_TEST)
  : resolve(process.cwd(), 'src/renderer/styles.css');
const tokensPath = resolve(process.cwd(), 'src/renderer/tokens.css');
const styles = process.env.PLW_CSS_UNDER_TEST
  ? readFileSync(cssPath, 'utf8')
  : `${readFileSync(tokensPath, 'utf8')}\n${readFileSync(cssPath, 'utf8')}`;

function declarationsFor(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = '(?:^|[}\\n])\\s*' + escaped + '\\s*\\{([^}]*)\\}';
  const matches = [...styles.matchAll(new RegExp(pattern, 'g'))];
  return matches.length ? matches[matches.length - 1][1] ?? '' : '';
}

describe(`styles.css 关键契约(${cssPath})`, () => {
  it('UX-01:rail 搜索框显式重置 flex,不被 .case-search 的 flex:1 1 330px 纵向拉伸', () => {
    expect(declarationsFor('.rail-search')).toMatch(/flex:\s*0\s+0\s+auto/);
  });

  it('UX-02:不存在旧的蓝灰 prefers-color-scheme 深色覆盖块与硬编码色值', () => {
    expect(styles).not.toMatch(/:root\s*\{\s*color:\s*#e7edf5/);
    expect(styles).not.toMatch(/background:\s*#1b2532/);
    expect(styles).not.toMatch(/#263449/);
    expect(styles).not.toMatch(/#101722/);
  });

  it('UX-05:body 的最小宽度不超过 960px,窄窗不产生页面级横向滚动', () => {
    const match = /min-width:\s*(\d+)px/.exec(declarationsFor('body'));
    expect(match).toBeTruthy();
    expect(Number(match?.[1])).toBeLessThanOrEqual(960);
  });

  it('UX-02:浅色与深色两套主题都定义了正文与辅助文字令牌', () => {
    const root = declarationsFor(':root');
    const dark = declarationsFor('[data-theme="dark"]');
    for (const token of ['--ink:', '--muted:', '--faint:', '--brand:']) {
      expect(root).toContain(token);
      expect(dark).toContain(token);
    }
  });

  it('动效令牌全部接线,并在减少动效模式下归零', () => {
    const durations = ['--dur-press', '--dur-hover', '--dur-select', '--dur-tab-indicator', '--dur-list', '--dur-overlay-in', '--dur-modal', '--dur-page', '--dur-layout'];
    for (const token of durations) {
      expect(styles).toContain(token);
      expect(styles).toMatch(new RegExp(`var\\(${token}\\)`));
    }
    expect(styles).toContain('--ease-out');
    expect(styles).toContain('--ease-std');
    expect(styles).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    expect(styles).toMatch(/transition-duration:\s*1ms\s*!important/);
  });

  it('首屏 KPI 磁贴与骨架屏具备结构样式', () => {
    expect(styles).toContain('.kpi-row');
    expect(styles).toContain('.kpi-tile.hot');
    expect(styles).toContain('.skeleton-line');
  });
});

/* ===== T008-R2 收口契约:对比度 / 布局 / 按钮层级 ===== */
function token(block: string, name: string): string {
  const match = new RegExp(name.replace('--', '--') + ':\\s*([^;]+);').exec(block);
  return (match?.[1] ?? '').trim();
}

/** 语义令牌允许引用原始值令牌，计算对比度前解析 var() 链。 */
function resolveToken(block: string, name: string): string {
  let value = token(block, name);
  for (let depth = 0; depth < 8 && value.startsWith('var('); depth += 1) {
    const ref = /^var\(\s*(--[^)\s]+)\s*\)$/.exec(value);
    if (!ref) break;
    value = token(block, ref[1] ?? '');
  }
  return value;
}

function parseHex(value: string): [number, number, number] {
  const hex = value.replace('#', '').trim();
  const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

function luminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(fg: string, bg: string): number {
  const l1 = luminance(parseHex(fg));
  const l2 = luminance(parseHex(bg));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('T008-R2 收口契约', () => {
  const root = declarationsFor(':root');
  const dark = declarationsFor('[data-theme="dark"]');

  it('选中案件卡片的辅助文字使用 --muted,浅色/深色对比度均 >= 4.5', () => {
    const selectedMeta = declarationsFor('.rail-card.selected .rail-card-meta');
    expect(selectedMeta).toMatch(/color:\s*var\(--muted\)/);
    const lightRatio = contrast(resolveToken(root, '--muted'), resolveToken(root, '--brand-soft'));
    const darkRatio = contrast(resolveToken(dark, '--muted'), resolveToken(dark, '--brand-soft'));
    expect(lightRatio).toBeGreaterThanOrEqual(4.5);
    expect(darkRatio).toBeGreaterThanOrEqual(4.5);
  });

  it('撤销提示改为页眉内联,不再以固定定位压住列表末行', () => {
    const toast = declarationsFor('.undo-toast');
    expect(toast).not.toMatch(/position:\s*fixed/);
    expect(toast).toMatch(/position:\s*relative/);
  });

  it('顶部"快速新建"为次要描边按钮,页眉主按钮保留唯一实心主色', () => {
    expect(styles).toContain('.quick-menu-trigger');
    expect(declarationsFor('.quick-menu-trigger')).toMatch(/border:\s*1px solid var\(--brand-border\)/);
    expect(declarationsFor('.quick-menu-trigger')).not.toMatch(/background:\s*var\(--brand\)/);
  });

  it('客户页筛选条与计数独立成行并水平对齐', () => {
    expect(styles).toContain('.list-scope-bar');
    expect(declarationsFor('.list-scope-meta')).toMatch(/display:\s*flex/);
    expect(declarationsFor('.list-scope-meta')).toMatch(/align-items:\s*center/);
  });

  it('常用操作使用自适应网格,避免单项孤行', () => {
    expect(declarationsFor('.work-actions')).toMatch(/display:\s*grid/);
    expect(declarationsFor('.work-actions')).toMatch(/repeat\(auto-fit/);
  });

  it('案件 rail 的状态下拉独占一行,清空筛选与类型筛选同行', () => {
    expect(declarationsFor('.rail-type-row')).toMatch(/display:\s*grid/);
    expect(declarationsFor('.rail-type-row > .rail-select-status')).toMatch(/grid-column:\s*1 \/ -1/);
  });

  it('主题令牌不使用 prefers-color-scheme 媒体查询覆盖 :root,显式主题不会被系统主题串色', () => {
    expect(styles).not.toMatch(/@media\s*\(prefers-color-scheme:\s*dark\)/);
    expect(declarationsFor('[data-theme="dark"]')).toContain('--raw-d-bg:');
    expect(declarationsFor('[data-theme="dark"]')).toContain('--bg:');
    expect(declarationsFor(':root')).toContain('--dur-ink:');
    expect(declarationsFor(':root')).toContain('--select-popover-max-height:');
    expect(declarationsFor(':root')).toContain('--z-popover:');
  });

  it('主题按钮与自定义选择控件规则全部引用令牌,并具备浮层定位与焦点/禁用/错误态', () => {
    expect(declarationsFor('.theme-toggle')).toMatch(/var\(--theme-toggle-size\)/);
    expect(declarationsFor('.theme-toggle:focus-visible')).toMatch(/var\(--focus-color\)/);
    const popover = declarationsFor('.custom-select-popover');
    expect(popover).toMatch(/position:\s*fixed/);
    expect(popover).toMatch(/z-index:\s*var\(--z-popover\)/);
    expect(declarationsFor('.custom-select-trigger:focus-visible')).toMatch(/var\(--focus-color\)/);
    expect(declarationsFor('.custom-select-trigger[aria-invalid="true"]')).toMatch(/var\(--select-border-invalid\)/);
    expect(declarationsFor('.custom-select-trigger:disabled')).toMatch(/var\(--select-bg-disabled\)/);
    expect(declarationsFor('.custom-select-option[aria-selected="true"]')).toMatch(/var\(--select-option-selected-bg\)/);
    const start = styles.indexOf('顶栏集中式主题切换');
    const end = styles.indexOf('自定义选择控件');
    const newRules = start >= 0 ? styles.slice(start, end > start ? end : undefined) : '';
    expect(newRules.length).toBeGreaterThan(0);
    expect(newRules).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('CustomDatePicker:--date-* 组件令牌存在并引用语义角色', () => {
    const root = declarationsFor(':root');
    for (const tokenName of [
      '--date-trigger-height-md:',
      '--date-trigger-border-focus:',
      '--date-popover-width:',
      '--date-popover-gap:',
      '--date-viewport-margin:',
      '--date-cell-size:',
      '--date-cell-hover-scale:',
      '--date-cell-sheen-opacity:',
      '--date-cell-sheen-radius:',
      '--date-preview-font:',
      '--date-shortcut-gap:',
      '--date-quick-item-height:',
      '--date-time-row-gap:',
      '--date-duration-open:',
      '--date-duration-close:'
    ]) {
      expect(root).toContain(tokenName);
    }
    expect(root).toMatch(/--date-focus-outline:\s*var\(--focus-color\)/);
    expect(root).toMatch(/--date-cell-ring-hover:\s*var\(--focus-color\)/);
    expect(root).toMatch(/--date-cell-selected-bg:\s*var\(--brand\)/);
    expect(root).toMatch(/--date-cell-selected-text:\s*var\(--brand-contrast\)/);
  });

  it('CustomDatePicker:浮层定位、焦点/已选/悬停态、减少动效与新规则无硬编码色值', () => {
    const popover = declarationsFor('.custom-date-popover');
    expect(popover).toMatch(/position:\s*fixed/);
    expect(popover).toMatch(/z-index:\s*var\(--z-popover\)/);
    expect(popover).toMatch(/animation:\s*custom-date-in\s+var\(--date-duration-open\)/);
    expect(declarationsFor('.custom-date-popover[data-placement="top"]')).toMatch(/animation-name:\s*custom-date-in-top/);
    expect(declarationsFor('.custom-date-popover[data-closing="true"]')).toMatch(/var\(--date-duration-close\)/);

    const dayHover = '.custom-date-day:hover:not(:disabled):not([aria-disabled="true"])';
    expect(declarationsFor(dayHover)).toMatch(/var\(--date-cell-bg-hover\)/);
    expect(declarationsFor(dayHover)).toMatch(/var\(--date-cell-ring-hover\)/);
    expect(declarationsFor(dayHover)).toMatch(/scale\(var\(--date-cell-hover-scale\)\)/);
    expect(declarationsFor('.custom-date-day:focus-visible')).toMatch(/var\(--date-focus-outline\)/);
    expect(declarationsFor('.custom-date-day[aria-selected="true"]')).toMatch(/var\(--date-cell-selected-bg\)/);
    expect(declarationsFor('.custom-date-day[aria-selected="true"]')).toMatch(/var\(--date-cell-selected-text\)/);
    expect(declarationsFor('.custom-date-day[data-today="true"]::before')).toMatch(/var\(--date-cell-today-dot\)/);
    expect(styles).toMatch(/@media \(hover: hover\)\s*\{\s*\.custom-date-day:hover/);

    expect(styles).not.toContain('.date-shortcuts');
    const dateStart = styles.indexOf('自定义日期 / 日期时间选择器');
    const dateRules = dateStart >= 0 ? styles.slice(dateStart, styles.indexOf('@media (prefers-reduced-motion: reduce)', dateStart)) : '';
    expect(dateRules.length).toBeGreaterThan(0);
    expect(dateRules).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(dateRules).not.toMatch(/\b(?:rgb|rgba|hsl|hsla)\(/);

    const reducedStart = styles.lastIndexOf('@media (prefers-reduced-motion: reduce)');
    const reducedBlock = styles.slice(reducedStart);
    expect(reducedBlock).toContain('.custom-date-popover');
    expect(reducedBlock).toMatch(/animation:\s*none\s*!important/);
    expect(reducedBlock).toMatch(/\.custom-date-day:hover[^{]*\{[^}]*transform:\s*none\s*!important/);
    expect(reducedBlock).toMatch(/\.custom-date-day::after[^{]*\{[^}]*opacity:\s*0\s*!important/);
  });
});

/* ===== 0.2.5 收口契约:工具栏布局 / 专用创建栅格 / 主题下拉收窄 / 状态下拉高度 ===== */
describe('0.2.5 收口契约', () => {
  it('日历标题栏右侧按钮组为横排 flex，月份按钮不再竖排', () => {
    const tools = declarationsFor('.section-title > div');
    expect(tools).toMatch(/display:\s*flex/);
    expect(tools).toMatch(/align-items:\s*center/);
    expect(tools).toMatch(/gap:/);
  });

  it('任务与日历创建区拆出专用栅格样式，不再借用 document-upload-form', () => {
    expect(declarationsFor('.task-create-form')).toMatch(/display:\s*grid/);
    expect(declarationsFor('.task-create-form')).toMatch(/grid-template-columns:/);
    expect(declarationsFor('.calendar-create-form')).toMatch(/display:\s*grid/);
    expect(declarationsFor('.calendar-create-form')).toMatch(/grid-template-columns:/);
    expect(styles).toMatch(/\.task-create-form \.case-picker[^{]*\{[^}]*display:\s*grid/);
    expect(styles).toMatch(/\.task-create-form \.case-picker[^{]*\{[^}]*grid-template-columns:/);
    expect(styles).toMatch(/\.task-create-form > \.custom-date[\s\S]*?width:\s*100%/);
  });

  it('设置页主题下拉收窄最大宽度，避免展开后遮挡下方设置区', () => {
    const rule = declarationsFor('.field > .custom-select.settings-theme-select');
    expect(rule).toMatch(/max-width:\s*260px/);
    expect(rule).toMatch(/width:\s*100%/);
  });

  it('下拉浮层最大高度可完整容纳案件 rail 的 9 项状态（全部状态 + 8 个状态）', () => {
    const root = declarationsFor(':root');
    const tokenValue = (name: string) => Number.parseFloat(new RegExp(`${name}:\\s*([^;]+);`).exec(root)?.[1] ?? 'NaN');
    const maxHeight = tokenValue('--select-popover-max-height');
    const optionHeight = tokenValue('--select-option-height');
    const padding = tokenValue('--select-popover-padding');
    expect(Number.isFinite(maxHeight)).toBe(true);
    expect(Number.isFinite(optionHeight)).toBe(true);
    expect(Number.isFinite(padding)).toBe(true);
    expect(maxHeight).toBeGreaterThanOrEqual(9 * optionHeight + padding * 2 + 2);
  });

  it('CustomSelect 浮层按内容放宽并受视口宽度约束，不溢出屏幕', () => {
    const popover = declarationsFor('.custom-select-popover');
    expect(popover).toMatch(/position:\s*fixed/);
    // 宽度上限与内容放宽由组件内联样式按视口边距计算（max-width / width: max-content），此处锁定组件测试覆盖。
    expect(readFileSync(resolve(process.cwd(), 'src/renderer/components/custom-select.tsx'), 'utf8')).toMatch(/width:\s*'max-content'/);
  });
});

/* ===== 0.3.0 多厂商接入面板 / 侧栏导航语义动效 / 克制微交互契约 ===== */
describe('0.3.0 动效与令牌契约', () => {
  const root = declarationsFor(':root');
  const tailMotion = styles.slice(styles.indexOf('0.3.0 侧栏导航图标语义动效'));

  it('导航与微交互动效令牌存在，且侧栏时长符合克制的区间', () => {
    for (const token of [
      '--dur-nav-icon:', '--dur-nav-briefcase:', '--dur-nav-folder:', '--dur-nav-users:', '--dur-nav-file:',
      '--dur-nav-calendar:', '--dur-nav-settings:', '--ease-nav-icon:', '--press-scale:', '--press-scale-icon:',
      '--dur-task-leave:', '--dur-tab-indicator:', '--dur-overlay-in:', '--overlay-enter-offset:'
    ]) {
      expect(root).toContain(token);
    }
    const briefcase = Number(/(\d+)ms/.exec(token(root, '--dur-nav-briefcase'))?.[1]);
    const folder = Number(/(\d+)ms/.exec(token(root, '--dur-nav-folder'))?.[1]);
    const taskLeave = Number(/(\d+)ms/.exec(token(root, '--dur-task-leave'))?.[1]);
    expect(briefcase).toBeGreaterThanOrEqual(380);
    expect(briefcase).toBeLessThanOrEqual(450);
    expect(folder).toBeGreaterThanOrEqual(280);
    expect(folder).toBeLessThanOrEqual(320);
    expect(taskLeave).toBeGreaterThanOrEqual(160);
    expect(taskLeave).toBeLessThanOrEqual(200);
  });

  it('导航图标规则全部引用令牌，不写死时长、位移或颜色', () => {
    expect(tailMotion).toMatch(/\.nav-icon[^{]*\{[^}]*width:\s*var\(--nav-icon-size\)/);
    expect(tailMotion).toMatch(/animation:\s*nav-briefcase-lid var\(--dur-nav-briefcase\) var\(--ease-nav-icon\)/);
    expect(tailMotion).toMatch(/rotate\(calc\(var\(--nav-briefcase-angle\) \* -1\)\)/);
    expect(tailMotion).toMatch(/rotate\(var\(--nav-settings-angle\)\)/);
    expect(tailMotion).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(tailMotion).not.toMatch(/rgba?\(/);
    const motionSection = styles.slice(styles.indexOf('0.3.0 侧栏导航图标语义动效'), styles.indexOf('0.3.0 任务完成退场与浮层入场'));
    expect(motionSection).not.toMatch(/\b\d+(?:\.\d+)?ms\b/);
    expect(motionSection).not.toMatch(/\b\d+(?:\.\d+)?s\b/);
    const keyframeBlocks = [...motionSection.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^}]*\})*)/g)].map((match) => match[1] ?? '');
    expect(keyframeBlocks.length).toBeGreaterThanOrEqual(7);
    for (const block of keyframeBlocks) {
      expect(block).not.toMatch(/\b(?:width|height|top|left|margin|padding)\s*:/);
    }
    // 固定占位尺寸只来自令牌，动画过程中不改变。
    expect(motionSection).toMatch(/\.nav-icon\s*\{[^}]*width:\s*var\(--nav-icon-size\);\s*height:\s*var\(--nav-icon-size\)/);
    // 公文包必须拆成包盖分组，且动画只旋转包盖（围绕铰链），不是整枚图标旋转。
    expect(motionSection).toMatch(/\.nav-briefcase-lid\s*\{[^}]*transform-origin:\s*var\(--nav-briefcase-origin-x\) var\(--nav-briefcase-origin-y\)/);
    expect(motionSection).not.toMatch(/\.nav-icon\s*\{[^}]*animation/);
    // 七类图标都必须有各自的动画脚本和时长令牌，防止只做案件公文包、其余退化成静态图标。
    for (const animationName of [
      'nav-grid-settle', 'nav-briefcase-lid', 'nav-users-primary', 'nav-users-secondary',
      'nav-file-paper', 'nav-file-fold', 'nav-folder-back', 'nav-folder-front',
      'nav-calendar-days', 'nav-settings-gear'
    ]) {
      expect(motionSection, `缺少图标动画脚本 ${animationName}`).toMatch(new RegExp(`animation:\\s*${animationName}\\b`));
      expect(motionSection, `缺少 @keyframes ${animationName}`).toMatch(new RegExp(`@keyframes\\s+${animationName}\\s*\\{`));
    }
    for (const durationToken of [
      '--dur-nav-icon', '--dur-nav-briefcase', '--dur-nav-users', '--dur-nav-file',
      '--dur-nav-folder', '--dur-nav-calendar', '--dur-nav-settings'
    ]) {
      expect(root, `缺少侧栏动效时长令牌 ${durationToken}`).toContain(`${durationToken}:`);
      expect(motionSection, `侧栏动效未引用 ${durationToken}`).toContain(`var(${durationToken})`);
    }
    // 日期标记动效的旋转角度也必须来自令牌。
    expect(motionSection).toMatch(/rotate\(var\(--nav-calendar-angle\)\)/);
  });

  it('任务退场与浮层入场只使用 transform/opacity 并接回令牌', () => {
    expect(styles).toMatch(/\.work-row\.is-leaving\s*\{[^}]*animation:\s*task-leave var\(--dur-task-leave\)/);
    expect(styles).toMatch(/@keyframes task-leave\s*\{\s*from\s*\{[^}]*opacity:[^}]*transform:[^}]*\}\s*to\s*\{[^}]*opacity:[^}]*transform:/);
    expect(styles).toMatch(/\.quick-options[^{]*\{[^}]*animation:\s*drawer-in var\(--dur-overlay-in\)/);
    expect(styles).toMatch(/@keyframes overlay-panel-in[^}]*translateY\(var\(--overlay-enter-offset\)\)/);
    expect(styles).not.toMatch(/@keyframes\s+(?:task-leave|overlay-fade-in|overlay-panel-in)[^{]*\{[^}]*(?:width|height|top|left|filter|backdrop-filter)\s*:/);
    // 页签选中态使用短促令牌，而不是触发布局重排的动画。
    expect(styles).toMatch(/\.detail-tab\s*\{[^}]*border-color var\(--dur-tab-indicator\)/);
  });

  it('reduced-motion 与 html.reduced-motion 均关闭导航、任务与浮层装饰动画', () => {
    const mediaIndex = styles.lastIndexOf('@media (prefers-reduced-motion: reduce)');
    const tail = styles.slice(mediaIndex);
    expect(tail).toContain('.custom-date-popover');
    expect(tail).toMatch(/\.nav-icon\[data-motion="running"\][^{]*\{[^}]*animation:\s*none !important/);
    expect(tail).toMatch(/\.work-row\.is-leaving\s*\{[^}]*animation:\s*none !important/);
    expect(tail).toMatch(/html\.reduced-motion \.nav-icon\[data-motion="running"\]/);
    expect(tail).toMatch(/html\.reduced-motion \.work-row\.is-leaving/);
    expect(tail).toMatch(/html\.reduced-motion \.summary-dialog/);
    // 按钮按压态不写死 0.985 / 0.94，统一走令牌。
    const pressRules = [...styles.matchAll(/[^{}]*:active[^{]*\{([^}]*)\}/g)].map((match) => match[1] ?? '');
    expect(pressRules.some((rule) => rule.includes('var(--press-scale)'))).toBe(true);
    expect(pressRules.some((rule) => rule.includes('var(--press-scale-icon)'))).toBe(true);
  });
});

/* ===== 第 1 批微交互：动效基础体检（E）与新增类契约 ===== */
describe('第 1 批微交互 CSS 契约', () => {
  const root = declarationsFor(':root');
  const microSection = styles.slice(styles.indexOf('第 1 批微交互：AI 长流程接管'));

  it('新增时长/位移/尺寸令牌存在且被样式引用，微交互段不写死时长、颜色', () => {
    for (const tokenName of [
      '--dur-search-fade:', '--search-enter-offset:', '--dur-bulk-in:', '--bulk-enter-offset:',
      '--bulk-action-min-width:', '--bulk-count-min-width:', '--bulk-busy-min-width:',
      '--assistant-status-dot-size:', '--assistant-jump-bottom:', '--assistant-notice-top:'
    ]) {
      expect(root, `缺少令牌 ${tokenName}`).toContain(tokenName);
    }
    expect(styles).toContain('var(--dur-search-fade)');
    expect(styles).toContain('var(--search-enter-offset)');
    expect(styles).toContain('var(--dur-bulk-in)');
    expect(styles).toContain('var(--bulk-enter-offset)');
    expect(styles).toContain('var(--bulk-action-min-width)');
    expect(microSection).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(microSection).not.toMatch(/rgba?\(/);
    expect(microSection).not.toMatch(/\b\d+(?:\.\d+)?ms\b/);
    expect(microSection).not.toMatch(/\b\d+(?:\.\d+)?s\b/);
  });

  it('搜索结果淡入与批量栏入场只动画 transform/opacity', () => {
    const keyframeBlocks = [...microSection.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^}]*\})*)/g)].map((match) => match[1] ?? '');
    expect(keyframeBlocks.length).toBeGreaterThanOrEqual(2);
    for (const block of keyframeBlocks) {
      expect(block).not.toMatch(/\b(?:width|height|top|left|margin|padding|filter|backdrop-filter)\s*:/);
      expect(block).toMatch(/opacity:/);
      expect(block).toMatch(/transform:/);
    }
    expect(microSection).toMatch(/\.search-results-enter\s*\{[^}]*animation:\s*search-results-in var\(--dur-search-fade\) var\(--ease-out\)/);
    expect(microSection).toMatch(/\.bulk-bar\s*\{[^}]*animation:\s*bulk-bar-in var\(--dur-bulk-in\) var\(--ease-out\)/);
    expect(microSection).toMatch(/\.bulk-bar strong\s*\{[^}]*min-width:\s*var\(--bulk-count-min-width\)[^}]*font-variant-numeric:\s*tabular-nums/);
    expect(microSection).toMatch(/\.bulk-bar \.secondary-button,\s*\.bulk-bar \.danger-button\s*\{[^}]*min-width:\s*var\(--bulk-action-min-width\)/);
  });

  it('reduced-motion 与 html.reduced-motion 双路径均覆盖：迭代次数、滚动、骨架/保存点/旋转器、日期格 hover 与撤销条', () => {
    expect(styles).toMatch(/html\.reduced-motion \*,\s*html\.reduced-motion \*::before,\s*html\.reduced-motion \*::after\s*\{[^}]*animation-iteration-count:\s*1\s*!important[^}]*scroll-behavior:\s*auto\s*!important/);
    expect(styles).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?animation-iteration-count:\s*1\s*!important[\s\S]*?scroll-behavior:\s*auto\s*!important/);
    // 撤销条：原倒计时动画保留语义时限，减少动效下两条路径都静态隐藏进度视觉。
    const undoDispatch = styles.match(/\.undo-toast-progress\s*\{\s*display:\s*none\s*!important;\s*\}/g) ?? [];
    expect(undoDispatch.length).toBeGreaterThanOrEqual(2);
    expect(styles).toMatch(/html\.reduced-motion \.undo-toast-progress\s*\{\s*display:\s*none\s*!important/);
    expect(styles).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\.undo-toast-progress\s*\{\s*display:\s*none\s*!important/);
    // 骨架 sweep、保存中 dot-pulse、spinner。
    expect(styles).toMatch(/html\.reduced-motion \.skeleton-line,\s*html\.reduced-motion \.local-status\[data-tone="busy"\] \.dot\s*\{\s*animation:\s*none\s*!important/);
    expect(styles).toMatch(/html\.reduced-motion \.spinner\s*\{[^}]*animation:\s*none\s*!important/);
    // 日期格 hover 缩放/高光在 html.reduced-motion 下与 @media 最终状态一致。
    expect(styles).toMatch(/html\.reduced-motion \.custom-date-day:hover[^{]*\{[^}]*transform:\s*none\s*!important/);
    expect(styles).toMatch(/html\.reduced-motion \.custom-date-day::after[^{]*\{[^}]*opacity:\s*0\s*!important/);
    expect(styles).toMatch(/html\.reduced-motion \.custom-date-popover[^{]*\{[^}]*animation:\s*none\s*!important/);
  });

  it('搜索淡入与批量栏入场在两条 reduced-motion 路径下关闭动画且直接可见', () => {
    const mediaIndex = styles.lastIndexOf('@media (prefers-reduced-motion: reduce)');
    const tail = styles.slice(mediaIndex);
    expect(tail).toMatch(/\.bulk-bar,\s*\.search-results-enter\s*\{\s*animation:\s*none\s*!important;\s*transform:\s*none\s*!important;\s*\}/);
    expect(tail).toMatch(/html\.reduced-motion \.bulk-bar,\s*html\.reduced-motion \.search-results-enter\s*\{[^}]*animation:\s*none\s*!important[^}]*opacity:\s*1\s*!important/);
  });

  it('第 2 批 D / 0.3.1：液态玻璃只作用于白名单壳层与 5 类瞬态菜单，仅支持 backdrop-filter 时启用且降级路径齐全', () => {
    const batch2 = styles.slice(styles.indexOf('第 2 批：F 引用核对卡 / D 克制版雾面玻璃'));
    const glassStart = batch2.indexOf('@supports ((backdrop-filter: blur(1px))');
    expect(glassStart).toBeGreaterThanOrEqual(0);
    const supportsBlock = batch2.slice(glassStart, batch2.indexOf('@supports not', glassStart));
    const menuSelectors = '.custom-select-popover, .custom-date-popover, .quick-options, .recently-closed-menu, .detail-more-menu';
    const chromeSelectors = '.sidebar, .global-search-trigger, .global-search.expanded, .glass-segmented, .assistant-header, .assistant-composer, .assistant-edge';
    expect(supportsBlock).toMatch(new RegExp(menuSelectors.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{[^}]*background:\\s*var\\(--menu-glass-bg\\)[^}]*backdrop-filter:\\s*blur\\(var\\(--menu-glass-blur\\)\\) saturate\\(var\\(--menu-glass-saturate\\)\\)'));
    expect(supportsBlock).toContain(chromeSelectors);
    expect(supportsBlock).toMatch(new RegExp(chromeSelectors.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{[^}]*backdrop-filter:\\s*blur\\(var\\(--glass-blur\\)\\) saturate\\(var\\(--glass-saturate\\)\\)'));
    // 全表只允许两组背景模糊声明：5 类瞬态菜单一组、白名单壳层控件一组；不得新增其他模糊表面。
    expect((styles.match(/(?:^|[;{\s])backdrop-filter:\s*blur/g) ?? []).length).toBe(2);
    expect((styles.match(/(?:^|[;{\s])-webkit-backdrop-filter:\s*blur/g) ?? []).length).toBe(2);
    for (const selector of ['.citation-card', '.assistant-drawer', '.assistant-messages', '.assistant-send-confirm', '.summary-dialog', '.undo-toast', '.kpi-tile', '.assistant-controls']) {
      expect(declarationsFor(selector), `${selector} 不得使用背景模糊`).not.toContain('backdrop-filter');
    }
    // 降级路径：backdrop-filter 不支持 / 减少透明 / 增强对比 / 强制颜色。
    expect(batch2).toMatch(/@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)/);
    expect(batch2).toMatch(/@media \(prefers-reduced-transparency: reduce\)/);
    expect(batch2).toMatch(/@media \(prefers-contrast: more\)/);
    expect(batch2).toMatch(/@media \(forced-colors: active\)/);
    const fallbackStart = batch2.indexOf('@supports not');
    const fallbackRest = batch2.slice(fallbackStart);
    for (const blockName of ['@supports not', '@media (prefers-reduced-transparency: reduce)', '@media (prefers-contrast: more)', '@media (forced-colors: active)']) {
      const start = fallbackRest.indexOf(blockName);
      expect(start, `缺少降级块 ${blockName}`).toBeGreaterThanOrEqual(0);
      const tail = fallbackRest.slice(start);
      expect(tail, `${blockName} 缺少菜单实色回退`).toContain(menuSelectors);
      expect(tail, `${blockName} 缺少栏面/搜索/分段/抽屉回退`).toContain('.sidebar, .global-search-trigger, .global-search.expanded, .glass-segmented, .assistant-header, .assistant-composer');
    }
    expect(batch2).toMatch(/@media \(prefers-reduced-transparency: reduce\)\s*\{[\s\S]*?background:\s*var\(--menu-glass-solid-bg\)[\s\S]*?backdrop-filter:\s*none/);
    expect(batch2).toMatch(/@media \(prefers-contrast: more\)\s*\{[\s\S]*?background:\s*var\(--menu-glass-solid-bg\)[\s\S]*?backdrop-filter:\s*none/);
    expect(batch2).toMatch(/@media \(forced-colors: active\)\s*\{[\s\S]*?background:\s*Canvas[\s\S]*?border:\s*1px solid CanvasText[\s\S]*?backdrop-filter:\s*none/);
    expect(batch2).toMatch(/@media \(prefers-reduced-transparency: reduce\)\s*\{[\s\S]*?\.sidebar\s*\{\s*background:\s*var\(--side-glass-solid-bg\)[\s\S]*?backdrop-filter:\s*none/);
    // 令牌接线与深浅主题调校，styles 新段不写零散色值/时长。
    const root = declarationsFor(':root');
    const dark = declarationsFor('[data-theme="dark"]');
    for (const name of ['--menu-glass-solid-bg:', '--menu-glass-bg:', '--menu-glass-border:', '--menu-glass-highlight:', '--menu-glass-blur:', '--menu-glass-saturate:', '--menu-glass-shadow:']) {
      expect(root, `缺少令牌 ${name}`).toContain(name);
    }
    for (const name of [
      '--glass-bg:', '--glass-strong-bg:', '--glass-border:', '--glass-highlight:', '--glass-shadow:', '--glass-blur:', '--glass-saturate:', '--glass-solid-bg:',
      '--side-glass-bg:', '--side-glass-border:', '--side-glass-highlight:', '--side-glass-shadow:', '--side-glass-solid-bg:', '--side-indicator-bg:'
    ]) {
      expect(root, `缺少令牌 ${name}`).toContain(name);
    }
    expect(dark).toContain('--raw-d-glass-bg: rgba(20, 32, 29, 0.62)');
    expect(dark).toContain('--glass-bg: var(--raw-d-glass-bg)');
    expect(dark).toContain('--raw-d-side-glass-bg');
    expect(dark).toContain('--menu-glass-bg: var(--raw-d-menu-glass-bg)');
    expect(styles).toContain('--metal-c1:');
    const batch2Css = batch2.slice(0, glassStart);
    expect(batch2Css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(batch2Css).not.toMatch(/rgba?\(/);
    expect(batch2Css).not.toMatch(/\b\d+(?:\.\d+)?ms\b/);
  });

  it('第 2 批 F/G：引用卡为中性只读样式，撤销条不再用假倒计时动画且双路径 reduced-motion 隐藏进度', () => {
    expect(styles).not.toContain('toast-countdown');
    const progress = declarationsFor('.undo-toast-progress');
    expect(progress).toContain('animation: none');
    expect(progress).toContain('transform-origin: left center');
    expect(declarationsFor('.undo-toast-remaining')).toContain('font-variant-numeric: tabular-nums');
    expect(declarationsFor('.undo-toast')).toContain('flex: 0 1 var(--undo-toast-width)');
    const root = declarationsFor(':root');
    for (const name of ['--undo-toast-width:', '--citation-card-width:', '--citation-card-max-height:', '--citation-card-margin:', '--citation-card-z:', '--citation-card-bg:', '--citation-card-type-bg:', '--citation-card-title-ink:', '--citation-card-excerpt-ink:']) {
      expect(root, `缺少令牌 ${name}`).toContain(name);
    }
    expect(styles).toMatch(/html\.reduced-motion \.undo-toast-progress\s*\{\s*display:\s*none\s*!important/);
    expect(styles).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\.undo-toast-progress\s*\{\s*display:\s*none\s*!important/);
  });
});

/* ===== 第 2 批 H：AI 抽屉轻入 / 主题图标轻切换 / 无文字图标按钮延迟提示 ===== */
describe('第 2 批 H 轻动效与图标提示契约', () => {
  const root = declarationsFor(':root');

  it('H 新令牌全部进入 tokens.css 并被样式引用', () => {
    for (const name of [
      '--dur-assistant-open:', '--dur-assistant-close:', '--dur-assistant-panel:', '--dur-assistant-body-close:', '--assistant-enter-offset:',
      '--assistant-surface-delay:', '--assistant-title-delay:', '--ease-assistant-open:', '--ease-assistant-close:',
      '--dur-theme-icon:', '--theme-icon-from-scale:', '--theme-icon-from-opacity:',
      '--tooltip-z:', '--tooltip-bg:', '--tooltip-ink:', '--tooltip-border:', '--tooltip-shadow:', '--tooltip-radius:', '--tooltip-padding:',
      '--tooltip-gap:', '--tooltip-margin:', '--tooltip-max-width:', '--tooltip-font:', '--tooltip-enter-offset:', '--dur-tooltip-in:'
    ]) {
      expect(root, `缺少令牌 ${name}`).toContain(name);
    }
    for (const ref of [
      'var(--dur-assistant-open)', 'var(--dur-assistant-close)', 'var(--dur-assistant-panel)', 'var(--assistant-enter-offset)',
      'var(--assistant-surface-delay)', 'var(--assistant-title-delay)', 'var(--ease-assistant-open)', 'var(--ease-assistant-close)',
      'var(--dur-theme-icon)', 'var(--theme-icon-from-scale)',
      'var(--tooltip-z)', 'var(--tooltip-bg)', 'var(--tooltip-ink)', 'var(--tooltip-border)', 'var(--tooltip-enter-offset)', 'var(--dur-tooltip-in)'
    ]) {
      expect(styles, `样式未引用 ${ref}`).toContain(ref);
    }
  });

  it('AI 抽屉为 280ms/180ms 可打断开合状态机，玻璃仅用于边缘/头部/输入区；主题默认点击位置水墨扩散', () => {
    expect(styles).toMatch(/\.assistant-drawer\s*\{[^}]*transform:\s*translateX\(100%\)[^}]*transition:\s*transform var\(--dur-assistant-close\) var\(--ease-assistant-close\)/);
    expect(styles).toMatch(/\.assistant-drawer\[data-open="true"\]\s*\{[^}]*visibility:\s*visible;[^}]*transform:\s*translateX\(0\)[^}]*transition:\s*transform var\(--dur-assistant-open\) var\(--ease-assistant-open\)/);
    expect(styles).toMatch(/\.assistant-surface\s*\{[^}]*opacity:\s*0;[^}]*transform:\s*translateX\(var\(--assistant-enter-offset\)\)[^}]*transition:\s*opacity var\(--dur-assistant-body-close\) var\(--ease-assistant-close\)/);
    expect(styles).toMatch(/\.assistant-drawer\[data-open="true"\]\s+\.assistant-surface\s*\{[^}]*opacity:\s*1;[^}]*transition:\s*opacity var\(--dur-assistant-panel\) var\(--ease-assistant-open\) var\(--assistant-surface-delay\)/);
    expect(styles).toMatch(/\.assistant-edge\s*\{[^}]*width:\s*var\(--assistant-edge-width\)/);
    // 抽屉内层为单列受约束网格，长厂商名/模型名的上下文摘要必须省略而不是把抽屉内容撑出右缘。
    expect(styles).toMatch(/\.assistant-surface\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
    expect(styles).toMatch(/\.assistant-controls\s*\{[^}]*min-width:\s*0/);
    expect(styles).toMatch(/\.assistant-context-summary\s*\{[^}]*max-width:\s*100%;[^}]*overflow:\s*hidden/);
    expect(styles).toMatch(/\.assistant-context-text\s*\{[^}]*text-overflow:\s*ellipsis/);
    expect(styles).toMatch(/\.assistant-messages\s*\{[^}]*background:\s*var\(--assistant-reading-bg\)/);
    expect(styles).toMatch(/\.assistant-background-notice\s*\{[^}]*position:\s*fixed/);
    expect(styles).not.toMatch(/@keyframes\s+assistant-drawer-in/);
    // 抽屉开合只过渡 transform/opacity，不动画化 width/height/backdrop-filter 或正文。
    const drawerRule = declarationsFor('.assistant-drawer');
    const surfaceRule = declarationsFor('.assistant-surface');
    for (const rule of [drawerRule, surfaceRule]) {
      expect(rule).not.toMatch(/transition:[^;]*(?:width|height|backdrop-filter|filter)/);
    }
    expect(styles).toMatch(/\.theme-toggle-icon\s*\{\s*display:\s*grid;\s*place-items:\s*center;\s*\}/);
    expect(styles).toMatch(/html\[data-theme-transition="icon"\]\s+\.theme-toggle-icon\s*\{[^}]*animation:\s*theme-icon-in var\(--dur-theme-icon\) var\(--ease-out\)/);
    expect(styles).toMatch(/@keyframes theme-icon-in\s*\{\s*from\s*\{[^}]*opacity:\s*var\(--theme-icon-from-opacity\);[^}]*transform:\s*scale\(var\(--theme-icon-from-scale\)\)/);
    for (const block of [...styles.matchAll(/@keyframes\s+(theme-icon-in|icon-tooltip-in|icon-tooltip-in-top)\s*\{((?:[^{}]*\{[^}]*\})*)/g)].map((match) => match[2] ?? '')) {
      expect(block).not.toMatch(/\b(?:width|height|top|left|margin|padding|filter|backdrop-filter|clip-path)\s*:/);
    }
    // 默认动画：视图过渡从点击圆心扩散到最远角。
    expect(styles).toMatch(/::view-transition-old\(root\),\s*::view-transition-new\(root\)\s*\{\s*animation:\s*none;\s*mix-blend-mode:\s*normal;\s*\}/);
    expect(styles).toMatch(/::view-transition-old\(root\)\s*\{\s*z-index:\s*var\(--z-view-old\);\s*\}/);
    expect(styles).toMatch(/::view-transition-new\(root\)\s*\{[^}]*z-index:\s*var\(--z-view-new\);[^}]*animation:\s*theme-ink-reveal var\(--dur-ink\) var\(--ease-ink\) both/);
    expect(styles).toMatch(/@keyframes theme-ink-reveal\s*\{\s*from\s*\{\s*clip-path:\s*circle\(0 at var\(--theme-ink-x\) var\(--theme-ink-y\)\);\s*\}\s*to\s*\{\s*clip-path:\s*circle\(var\(--theme-ink-radius\) at var\(--theme-ink-x\) var\(--theme-ink-y\)\);\s*\}\s*\}/);
    const themeStart = styles.indexOf('顶栏集中式主题切换');
    const themeEnd = styles.indexOf('自定义选择控件', themeStart);
    const themeSection = styles.slice(themeStart, themeEnd);
    expect(themeSection).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(themeSection).not.toMatch(/\b\d+(?:\.\d+)?ms\b/);
  });

  it('图标提示卡片 fixed 定位、pointer-events:none、全局层级令牌且不使用 backdrop-filter', () => {
    const anchor = declarationsFor('.icon-tooltip-anchor');
    expect(anchor).toMatch(/position:\s*relative/);
    expect(anchor).toMatch(/display:\s*inline-flex/);
    const card = declarationsFor('.icon-tooltip-card');
    expect(card).toMatch(/position:\s*fixed/);
    expect(card).toMatch(/z-index:\s*var\(--tooltip-z\)/);
    expect(card).toMatch(/pointer-events:\s*none/);
    expect(card).toMatch(/max-width:\s*var\(--tooltip-max-width\)/);
    expect(card).toMatch(/animation:\s*icon-tooltip-in var\(--dur-tooltip-in\)/);
    expect(card).not.toContain('backdrop-filter');
    expect(declarationsFor('.icon-tooltip-card[data-placement="top"]')).toMatch(/animation-name:\s*icon-tooltip-in-top/);
    expect(styles).not.toMatch(/\.icon-tooltip[^{]*\{[^}]*backdrop-filter/);
    expect(styles).not.toMatch(/\.icon-tooltip[^{]*\{[^}]*\b\d+(?:\.\d+)?ms\b/);
  });

  it('reduced-motion 与 html.reduced-motion 双路径即时显示抽屉与提示，并关闭视图过渡与新增玻璃/KPI动效', () => {
    const reducedStart = styles.lastIndexOf('@media (prefers-reduced-motion: reduce)');
    const tail = styles.slice(reducedStart);
    expect(tail).toMatch(/\.assistant-drawer,\s*\.theme-toggle-icon,\s*\.icon-tooltip-card\s*\{\s*animation:\s*none\s*!important;\s*transition:\s*none\s*!important;\s*\}/);
    expect(tail).toMatch(/\.assistant-surface,\s*\.assistant-edge,\s*\.assistant-title\s*\{\s*animation:\s*none\s*!important;\s*transform:\s*none\s*!important;\s*opacity:\s*1\s*!important;\s*transition:\s*none\s*!important;\s*\}/);
    expect(tail).toMatch(/\.nav-indicator,\s*\.nav-indicator-fill\s*\{\s*transition:\s*none\s*!important;\s*animation:\s*none\s*!important;\s*\}/);
    expect(tail).toMatch(/\.kpi-row \.kpi-tile\s*\{\s*translate:\s*none\s*!important;\s*rotate:\s*none\s*!important;\s*transform:\s*none\s*!important;\s*scale:\s*none\s*!important;\s*\}/);
    expect(tail).toMatch(/\.assistant-attachment,\s*\.assistant-drop-overlay\s*\{\s*animation:\s*none\s*!important;\s*transform:\s*none\s*!important;\s*opacity:\s*1\s*!important;\s*\}/);
    expect(tail).toMatch(/\.glass-segmented-thumb\s*\{\s*transition:\s*none\s*!important;\s*\}/);
    expect(tail).toMatch(/\.liquid-metal-canvas\s*\{\s*display:\s*none\s*!important;\s*\}/);
    expect(tail).toMatch(/html\.reduced-motion \.liquid-metal-canvas\s*\{\s*display:\s*none\s*!important;\s*\}/);
    expect(tail).toMatch(/html\.reduced-motion \.assistant-drawer,\s*html\.reduced-motion \.theme-toggle-icon,\s*html\.reduced-motion \.icon-tooltip-card\s*\{[^}]*animation:\s*none\s*!important/);
    expect(tail).toMatch(/html\.reduced-motion \.assistant-surface,\s*html\.reduced-motion \.assistant-edge,\s*html\.reduced-motion \.assistant-title/);
    expect(tail).toMatch(/html\.reduced-motion \.kpi-row \.kpi-tile\s*\{[^}]*translate:\s*none\s*!important/);
    expect(styles).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*::view-transition-old\(root\),\s*::view-transition-new\(root\)\s*\{\s*animation:\s*none\s*!important;\s*\}\s*\}/);
    expect(styles).toMatch(/html\.reduced-motion ::view-transition-old\(root\),\s*html\.reduced-motion ::view-transition-new\(root\)\s*\{\s*animation:\s*none\s*!important;\s*\}/);
  });
});

/* ===== 0.3.1 液态玻璃 / 3D KPI / 液态金属标题 / AI 图片附件 ===== */
describe('0.3.1 交互与视觉升级契约', () => {
  const root = declarationsFor(':root');
  const dark = declarationsFor('[data-theme="dark"]');

  it('KPI 卡片组令牌齐全，扇形/倾斜只使用 transform 类属性，窄窗与减少动效平铺', () => {
    for (const name of ['--kpi-tilt-max:', '--kpi-perspective:', '--kpi-fan-rot-1:', '--kpi-fan-x-1:', '--kpi-spread-duration:', '--kpi-tilt-duration:', '--kpi-shadow-lift:', '--kpi-shine-color:', '--kpi-shade-color:', '--kpi-active-z:']) {
      expect(root, `缺少令牌 ${name}`).toContain(name);
    }
    expect(root).toContain('--kpi-tilt-max: 5deg');
    expect(dark).toContain('--kpi-shine-color: var(--raw-d-kpi-shine)');
    expect(styles).toMatch(/\.kpi-row\[data-expanded="false"\] \.kpi-tile\s*\{[^}]*translate:\s*var\(--kpi-fan-x\) var\(--kpi-fan-y\);[^}]*rotate:\s*var\(--kpi-fan-rot\)/);
    expect(styles).toMatch(/\.kpi-row\[data-expanded="true"\] \.kpi-tile\s*\{[^}]*translate:\s*0 0;[^}]*rotate:\s*0deg/);
    expect(styles).toMatch(/\.kpi-tile\s*\{[^}]*transform:\s*perspective\(var\(--kpi-perspective\)\) rotateX\(var\(--kpi-tilt-x, 0deg\)\) rotateY\(var\(--kpi-tilt-y, 0deg\)\)/);
    expect(styles).toMatch(/\.kpi-tile\[data-tilting="true"\]::before\s*\{[^}]*opacity:\s*var\(--kpi-shine-strength\)/);
    expect(styles).toMatch(/\.kpi-tile\[data-tilting="true"\]\s*\{[^}]*box-shadow:\s*var\(--kpi-shadow-lift\)/);
    const kpiResponsiveStart = styles.indexOf('@media (max-width: 1080px) {\n  .kpi-row');
    expect(kpiResponsiveStart).toBeGreaterThan(styles.indexOf('.kpi-tile.alert'));
    const narrow = styles.slice(kpiResponsiveStart, kpiResponsiveStart + 600);
    expect(narrow).toMatch(/\.kpi-row \.kpi-tile\s*\{[^}]*translate:\s*none\s*!important/);
    expect(styles).not.toMatch(/@keyframes\s+kpi[^{]*\{[^}]*(?:width|height|top|left|margin|padding)\s*:/);
    // KPI 卡片不使用背景模糊或持续动画。
    expect(declarationsFor('.kpi-tile')).not.toContain('backdrop-filter');
    expect(styles).not.toMatch(/\.kpi-tile[^{]*\{[^}]*animation:/);
  });

  it('液态金属标题：真实 DOM 文本 + Canvas 仅视觉层，四种材质/关闭 + 深浅色色板 + forced-colors 回退', () => {
    const metalSource = readFileSync(resolve(process.cwd(), 'src/renderer/components/liquid-metal-title.tsx'), 'utf8');
    expect(metalSource).toContain('aria-hidden="true"');
    expect(metalSource).toContain('data-metal-active');
    expect(metalSource).toContain('WebGLRenderingContext');
    expect(metalSource).toContain('IntersectionObserver');
    expect(metalSource).toContain('visibilitychange');
    expect(metalSource).toContain("variant === 'page' ? 2 : 1");
    expect(styles).toMatch(/\.liquid-metal-title:not\(\[data-material="off"\]\) \.liquid-metal-text\s*\{[^}]*background-clip:\s*text/);
    expect(styles).toMatch(/\.liquid-metal-canvas\s*\{[^}]*position:\s*absolute;[^}]*pointer-events:\s*none/);
    for (const material of ['silver', 'blue', 'amber', 'pearl']) {
      expect(styles).toContain(`.liquid-metal-title[data-metal-variant="brand"][data-material="${material}"]`);
      expect(styles).toContain(`.liquid-metal-title[data-metal-variant="page"][data-material="${material}"]`);
    }
    expect(styles).toContain('[data-theme="dark"] .liquid-metal-title[data-metal-variant="page"][data-material="silver"]');
    expect(styles).toMatch(/@media \(forced-colors: active\)\s*\{[\s\S]*?\.liquid-metal-title \.liquid-metal-text\s*\{[^}]*color:\s*CanvasText\s*!important[\s\S]*?\.liquid-metal-canvas\s*\{\s*display:\s*none\s*!important/);
    expect(readFileSync(resolve(process.cwd(), 'src/shared/settings.ts'), 'utf8')).toContain("TITLE_MATERIALS = ['silver', 'blue', 'amber', 'pearl', 'off']");
  });

  it('顶栏搜索胶囊与玻璃分段控件：固定槽位不推挤右侧按钮，选中态含勾选图标不只靠颜色', () => {
    expect(root).toContain('--search-slot-width: min(520px, 52vw)');
    expect(root).toContain('--search-collapsed-width:');
    expect(styles).toMatch(/\.global-search-slot\s*\{[^}]*position:\s*relative;[^}]*width:\s*var\(--search-slot-width\)/);
    expect(styles).toMatch(/@keyframes global-search-expand\s*\{\s*from\s*\{\s*width:\s*var\(--search-collapsed-width\)/);
    expect(styles).toMatch(/\.glass-segmented-thumb\s*\{[^}]*transform:\s*translateX\(calc\(var\(--seg-index, 0\) \* 100%\)\);[^}]*transition:\s*transform var\(--seg-duration\) var\(--seg-ease\)/);
    expect(styles).toMatch(/\.glass-segment\[aria-pressed="true"\]\s*\{[^}]*font-weight:\s*var\(--seg-active-weight\)/);
    expect(styles).toMatch(/\.glass-segment\[aria-pressed="true"\] \.glass-segment-check\s*\{\s*opacity:\s*1;\s*\}/);
    const segmentedSource = readFileSync(resolve(process.cwd(), 'src/renderer/components/glass-segmented.tsx'), 'utf8');
    expect(segmentedSource).toContain('aria-pressed={selected}');
    expect(segmentedSource).toContain('Check');
    const drawerSource = readFileSync(resolve(process.cwd(), 'src/renderer/assistant/assistant-drawer.tsx'), 'utf8');
    expect(drawerSource).toContain('<GlassSegmented<AssistantScope>');
    const workspaceSource = readFileSync(resolve(process.cwd(), 'src/renderer/cases/case-workspace.tsx'), 'utf8');
    expect(workspaceSource).toContain("<GlassSegmented<'list' | 'table'>");
    // 页签只在指示线上拉伸，不新增毛玻璃面板。
    expect(styles).toMatch(/\.detail-tab::after\s*\{[^}]*height:\s*var\(--detail-tab-indicator-height\)[^}]*background:\s*var\(--brand\)/);
    expect(styles).toMatch(/@keyframes detail-tab-stretch\s*\{[^}]*scaleX\(var\(--detail-tab-indicator-from-scale\)\)/);
    expect(declarationsFor('.detail-tab')).not.toContain('backdrop-filter');
  });

  it('AI 图片附件：逐条入场只改 transform/opacity、外发确认模态实色无模糊、隐私计数不进入数据库迁移', () => {
    expect(root).toContain('--assistant-attach-thumb-size:');
    expect(root).toContain('--dur-attach-in: 180ms');
    expect(root).toContain('--attach-delay-1: 0ms');
    expect(styles).toMatch(/\.assistant-attachment\s*\{[^}]*animation:\s*assistant-attachment-in var\(--dur-attach-in\)/);
    const attachKeyframes = /@keyframes\s+assistant-attachment-in\s*\{((?:[^{}]*\{[^}]*\})*)/.exec(styles)?.[1] ?? '';
    expect(attachKeyframes).toContain('opacity:');
    expect(attachKeyframes).toContain('transform:');
    expect(attachKeyframes).not.toMatch(/\b(?:width|height|top|left|margin|padding|filter|backdrop-filter)\s*:/);
    expect(styles).toMatch(/\.assistant-send-confirm-backdrop\s*\{[^}]*position:\s*fixed;[^}]*z-index:\s*var\(--assistant-confirm-z\)/);
    expect(declarationsFor('.assistant-send-confirm')).not.toContain('backdrop-filter');
    expect(styles).toMatch(/\.assistant-attachment-rejections\s*\{[^}]*color:\s*var\(--assistant-reject-ink\)/);
    expect(styles).toMatch(/\.assistant-drop-overlay\s*\{[^}]*position:\s*absolute/);
    // 本地/官方模型能力与核对日期进入共享配置；主进程校验存在且不接受文件路径字段。
    const aiSource = readFileSync(resolve(process.cwd(), 'src/shared/ai.ts'), 'utf8');
    expect(aiSource).toContain('AI_IMAGE_VERIFIED_ON = \'2027-01-02\'');
    expect(aiSource).toContain('supportsImageInput');
    expect(aiSource).toContain('resolveModelImageCapability');
    const validatorSource = readFileSync(resolve(process.cwd(), 'src/main/assistant/image-input-validator.ts'), 'utf8');
    expect(validatorSource).toContain('sniffImageMediaType');
    expect(validatorSource).toContain('不支持 SVG');
    expect(validatorSource).not.toMatch(/\bpath\b\s*:/);
    const sharedAssistant = readFileSync(resolve(process.cwd(), 'src/shared/assistant.ts'), 'utf8');
    expect(sharedAssistant).toContain('images: z.array(aiImageInputSchema).max(6');
    expect(sharedAssistant).toContain('imageCount?: number');
  });
});

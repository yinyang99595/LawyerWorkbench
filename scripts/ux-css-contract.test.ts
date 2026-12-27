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
    const durations = ['--dur-press', '--dur-hover', '--dur-select', '--dur-tab', '--dur-list', '--dur-drawer', '--dur-modal', '--dur-page', '--dur-layout'];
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

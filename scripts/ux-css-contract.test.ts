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
const styles = readFileSync(cssPath, 'utf8');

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
    const lightRatio = contrast(token(root, '--muted'), token(root, '--brand-soft'));
    const darkRatio = contrast(token(dark, '--muted'), token(dark, '--brand-soft'));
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
    expect(declarationsFor('.rail-type-row select:first-of-type')).toMatch(/grid-column:\s*1 \/ -1/);
  });
});

// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarNav, type SidebarNavItem } from './sidebar-nav';

function makeItems(onActivate = vi.fn()): { items: SidebarNavItem[]; footerItems: SidebarNavItem[] } {
  return {
    items: [
      { id: 'dashboard', label: '工作台', active: true, onActivate },
      { id: 'briefcase', label: '案件', active: false, onActivate },
      { id: 'users', label: '客户', active: false, onActivate },
      { id: 'file', label: '文书', active: false, onActivate },
      { id: 'folder', label: '证据', active: false, onActivate },
      { id: 'calendar', label: '任务与日历', active: false, onActivate }
    ],
    footerItems: [{ id: 'settings', label: '设置', active: false, onActivate }]
  };
}

function mockReducedMotion(reduced: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: reduced && query.includes('prefers-reduced-motion'),
      media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn()
    }))
  });
}

beforeEach(() => {
  mockReducedMotion(false);
  document.documentElement.classList.remove('reduced-motion');
});
afterEach(cleanup);

describe('SidebarNav', () => {
  it('首次渲染不触发动画，图标对辅助技术隐藏，仅当前项有 aria-current="page"', () => {
    const { items, footerItems } = makeItems();
    const { container } = render(<SidebarNav items={items} footerItems={footerItems} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual(['工作台', '案件', '客户', '文书', '证据', '任务与日历', '设置']);
    expect(buttons[0].getAttribute('aria-current')).toBe('page');
    expect(buttons.slice(1).every((button) => !button.hasAttribute('aria-current'))).toBe(true);
    for (const icon of container.querySelectorAll('svg.nav-icon')) {
      expect(icon.getAttribute('aria-hidden')).toBe('true');
      expect(icon.getAttribute('data-motion')).toBe('idle');
    }
    expect(container.querySelectorAll('[data-motion="running"]').length).toBe(0);
  });

  it('点击或键盘 Enter/Space 激活时立即调用回调并触发图标动效，重复点击重播不排队', async () => {
    const onActivate = vi.fn();
    const { items, footerItems } = makeItems(onActivate);
    const { container } = render(<SidebarNav items={items} footerItems={footerItems} />);
    const caseButton = screen.getByRole('button', { name: '案件' });
    await userEvent.click(caseButton);
    expect(onActivate).toHaveBeenCalledTimes(1);
    const running = container.querySelector('svg.nav-icon[data-icon="briefcase"]') as SVGSVGElement;
    expect(running.getAttribute('data-motion')).toBe('running');
    // 公文包必须拆分为稳定的提手/包体和可动包盖分组。
    expect(running.querySelector('.nav-briefcase-handle')).toBeTruthy();
    expect(running.querySelector('.nav-briefcase-body')).toBeTruthy();
    expect(running.querySelector('.nav-briefcase-lid')?.hasAttribute('data-motion-end')).toBe(true);

    // 连续点击：图标节点重挂，从中断点重新开始，不排成多次播放。
    await userEvent.click(caseButton);
    expect(onActivate).toHaveBeenCalledTimes(2);
    const replayed = container.querySelector('svg.nav-icon[data-icon="briefcase"]') as SVGSVGElement;
    expect(replayed).not.toBe(running);
    expect(replayed.getAttribute('data-motion')).toBe('running');

    // 非结束标记元素的冒泡 animationend 不应提前清除状态。
    fireEvent.animationEnd(replayed.querySelector('.nav-briefcase-handle')!);
    expect(replayed.getAttribute('data-motion')).toBe('running');
    fireEvent.animationEnd(replayed.querySelectorAll('[data-motion-end]')[0]);
    expect(container.querySelector('svg.nav-icon[data-icon="briefcase"]')?.getAttribute('data-motion')).toBe('idle');

    // 键盘 Enter / Space 触发原生 click，走同一路径。
    const usersButton = screen.getByRole('button', { name: '客户' });
    usersButton.focus();
    await userEvent.keyboard('{Enter}');
    expect(onActivate).toHaveBeenCalledTimes(3);
    expect(container.querySelector('svg.nav-icon[data-icon="users"]')?.getAttribute('data-motion')).toBe('running');
    const calendarButton = screen.getByRole('button', { name: '任务与日历' });
    calendarButton.focus();
    await userEvent.keyboard(' ');
    expect(onActivate).toHaveBeenCalledTimes(4);
    expect(container.querySelector('svg.nav-icon[data-icon="calendar"]')?.getAttribute('data-motion')).toBe('running');
  });

  it('程序化重新渲染 active 状态不触发动画；hover 也不触发', async () => {
    const { items, footerItems } = makeItems();
    const { container, rerender } = render(<SidebarNav items={items} footerItems={footerItems} />);
    const nextItems = items.map((item) => ({ ...item, active: item.id === 'briefcase' }));
    rerender(<SidebarNav items={nextItems} footerItems={footerItems} />);
    expect(screen.getByRole('button', { name: '案件' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('button', { name: '工作台' }).hasAttribute('aria-current')).toBe(false);
    expect(container.querySelectorAll('[data-motion="running"]').length).toBe(0);
    await userEvent.hover(screen.getByRole('button', { name: '文书' }));
    expect(container.querySelector('svg.nav-icon[data-icon="file"]')?.getAttribute('data-motion')).toBe('idle');
  });

  it.each([
    ['media', () => mockReducedMotion(true)],
    ['html.reduced-motion', () => document.documentElement.classList.add('reduced-motion')]
  ])('prefers-reduced-motion（%s）下不运行装饰动画，但导航与焦点行为正常', async (_name, enable) => {
    enable();
    const onActivate = vi.fn();
    const { items, footerItems } = makeItems(onActivate);
    const { container } = render(<SidebarNav items={items} footerItems={footerItems} />);
    const button = screen.getByRole('button', { name: '证据' });
    button.focus();
    await userEvent.keyboard('{Enter}');
    expect(onActivate).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(button);
    expect(container.querySelectorAll('[data-motion="running"]').length).toBe(0);
    expect(container.querySelector('svg.nav-icon[data-icon="folder"]')?.getAttribute('data-motion')).toBe('idle');
  });

  it('七类图标均带统一 24 viewBox 基准和 aria-hidden', () => {
    const { items, footerItems } = makeItems();
    const { container } = render(<SidebarNav items={items} footerItems={footerItems} />);
    const icons = [...container.querySelectorAll('svg.nav-icon')];
    expect(icons.map((icon) => icon.getAttribute('data-icon'))).toEqual(['dashboard', 'briefcase', 'users', 'file', 'folder', 'calendar', 'settings']);
    for (const icon of icons) {
      expect(icon.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(icon.getAttribute('stroke-width')).toBe('2');
      expect(icon.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it.each([
    ['工作台', 'dashboard', '.nav-grid-cell'],
    ['案件', 'briefcase', '.nav-briefcase-lid'],
    ['客户', 'users', '.nav-users-secondary'],
    ['文书', 'file', '.nav-file-paper'],
    ['证据', 'folder', '.nav-folder-front'],
    ['任务与日历', 'calendar', '.nav-calendar-days'],
    ['设置', 'settings', '.nav-settings-gear']
  ])('%s 图标点击后进入动画运行态，动画结束事件后回到 idle', async (label, id, partSelector) => {
    const onActivate = vi.fn();
    const { items, footerItems } = makeItems(onActivate);
    const { container } = render(<SidebarNav items={items} footerItems={footerItems} />);
    await userEvent.click(screen.getByRole('button', { name: label }));
    expect(onActivate).toHaveBeenCalledOnce();
    const icon = container.querySelector(`svg.nav-icon[data-icon="${id}"]`) as SVGSVGElement;
    expect(icon.getAttribute('data-motion')).toBe('running');
    const animatedPart = icon.querySelector(partSelector);
    expect(animatedPart, `${id} 缺少动画分组 ${partSelector}`).toBeTruthy();
    expect(icon.querySelectorAll('[data-motion-end]').length).toBeGreaterThanOrEqual(1);
    fireEvent.animationEnd(icon.querySelector('[data-motion-end]')!);
    expect(container.querySelector(`svg.nav-icon[data-icon="${id}"]`)?.getAttribute('data-motion')).toBe('idle');
  });

  it('液态玻璃侧栏包含独立导航滑块与金属字标：测量当前项几何、切换时重挂滑块触发拉伸，且不重建抽屉/导航按钮', () => {
    const { items, footerItems } = makeItems();
    const { container, rerender } = render(<SidebarNav items={items} footerItems={footerItems} />);
    const aside = container.querySelector('aside.sidebar') as HTMLElement;
    expect(aside.getAttribute('data-glass-surface')).toBe('sidebar');
    const brand = container.querySelector('.brand .liquid-metal-title');
    expect(brand?.getAttribute('data-metal-variant')).toBe('brand');
    expect(brand?.querySelector('.liquid-metal-text')?.textContent).toBe('律师工作台');
    const indicator = container.querySelector('.nav-indicator') as HTMLElement;
    expect(indicator.getAttribute('aria-hidden')).toBe('true');
    expect(indicator.querySelector('.nav-indicator-fill')).toBeTruthy();
    expect(indicator.getAttribute('data-ready')).toBe('false');

    const shell = container.querySelector('.sidebar-nav-shell') as HTMLElement;
    shell.getBoundingClientRect = () => ({ left: 0, top: 0, width: 180, height: 320, right: 180, bottom: 320, x: 0, y: 0, toJSON: () => ({}) });
    const dashboardButton = screen.getByRole('button', { name: '工作台' });
    const caseButton = screen.getByRole('button', { name: '案件' });
    dashboardButton.getBoundingClientRect = () => ({ left: 8, top: 40, width: 160, height: 34, right: 168, bottom: 74, x: 8, y: 40, toJSON: () => ({}) });
    caseButton.getBoundingClientRect = () => ({ left: 8, top: 82, width: 160, height: 34, right: 168, bottom: 116, x: 8, y: 82, toJSON: () => ({}) });
    fireEvent(window, new Event('resize'));
    expect(indicator.getAttribute('data-ready')).toBe('true');
    expect(indicator.style.getPropertyValue('--nav-indicator-y')).toBe('40px');
    expect(indicator.style.getPropertyValue('--nav-indicator-h')).toBe('34px');
    const firstFill = indicator.querySelector('.nav-indicator-fill');

    const nextItems = items.map((item) => ({ ...item, active: item.id === 'briefcase' }));
    rerender(<SidebarNav items={nextItems} footerItems={footerItems} />);
    const nextIndicator = container.querySelector('.nav-indicator') as HTMLElement;
    expect(nextIndicator.style.getPropertyValue('--nav-indicator-y')).toBe('82px');
    // 当前项变化会以新 key 重挂 .nav-indicator-fill，从而重新播放一次轻微拉伸。
    const nextFill = nextIndicator.querySelector('.nav-indicator-fill');
    expect(nextFill).not.toBe(firstFill);
    expect(screen.getByRole('button', { name: '案件' }).getAttribute('aria-current')).toBe('page');
  });
});

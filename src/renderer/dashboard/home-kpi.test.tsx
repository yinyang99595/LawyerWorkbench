// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseDashboard } from '../../shared/cases';
import { HomeKpiTiles, type HomeData, type HomeHandlers } from './home-modules';

afterEach(cleanup);

const handlers: HomeHandlers = {
  create: vi.fn(),
  openVisit: vi.fn(),
  openSchedule: vi.fn(),
  onOpen: vi.fn(),
  onBrowse: vi.fn(),
  onBrowseClients: vi.fn(),
  onOpenClient: vi.fn(),
  openCaseTarget: vi.fn(),
  completeTask: vi.fn()
};

const dashboard = {
  today: '2026-12-25',
  currentCaseCount: 6,
  inProgressCaseCount: 3,
  deadlines: [
    { id: 't1', title: '核对证据材料', dueDate: '2026-12-25', caseId: 'c1', caseName: '供应合同纠纷' },
    { id: 't2', title: '补充授权委托手续', dueDate: '2026-12-23', caseId: 'c1', caseName: '供应合同纠纷' },
    { id: 't3', title: '准备仲裁答辩', dueDate: '2026-12-28', caseId: 'c2', caseName: '劳动争议仲裁' }
  ],
  appointments: [],
  upcomingHearings: [],
  recentCases: []
} as unknown as CaseDashboard;

const data: HomeData = {
  dashboard,
  clientDashboard: {
    totalClientCount: 12,
    recentCreatedClients: [],
    recentUpdatedClients: [{ id: 'cl1', name: '星河科技有限公司' } as never]
  },
  evidenceDashboard: {
    evidenceCount: 4,
    pendingEvidenceCount: 1,
    issueCount: 0,
    unresolvedIssueCount: 0,
    recentEvidence: [],
    recentIssues: []
  }
};

function tileFor(label: string): HTMLElement {
  const tile = Array.from(document.querySelectorAll('.kpi-tile')).find((node) => (node.textContent ?? '').includes(label));
  if (!tile) throw new Error('未找到 KPI 磁贴:' + label);
  return tile as HTMLElement;
}

it('"客户总数"磁贴的副文案只描述客户自身,不再混入证据统计', () => {
  render(<HomeKpiTiles data={data} handlers={handlers} />);
  const sub = tileFor('客户总数').querySelector('.kpi-sub')?.textContent ?? '';
  expect(sub).not.toContain('证据');
  expect(sub).toBe('近期更新 1 位');
});

it('"7 天内到期"磁贴不显示逾期数量,逾期单独作为紧迫警示出现', () => {
  render(<HomeKpiTiles data={data} handlers={handlers} />);
  const upcoming = tileFor('7 天内到期');
  expect(upcoming.querySelector('.kpi-sub')?.textContent ?? '').not.toContain('逾期');
  expect(upcoming.querySelector('.kpi-value')?.textContent).toBe('1');
  const todayTile = tileFor('今日期限');
  expect(todayTile.querySelector('.kpi-flag')?.textContent).toBe('逾期 1');
  expect(todayTile.querySelector('.kpi-value')?.textContent).toBe('1');
});

function firePointer(element: Element, type: string, init: { pointerType: string; clientX?: number; clientY?: number }) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: init.clientX ?? 0, clientY: init.clientY ?? 0 });
  Object.defineProperty(event, 'pointerType', { value: init.pointerType });
  fireEvent(element, event);
}

describe('首页 3D KPI 卡片组交互', () => {
  const originalWidth = window.innerWidth;
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 });
    mockReducedMotion(false);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: originalWidth });
  });

  it('四张卡片保持原点击目标；显式展开/收拢按钮支持鼠标与键盘并同步 aria 状态', async () => {
    const onBrowse = handlers.onBrowse as unknown as ReturnType<typeof vi.fn>;
    const onBrowseClients = handlers.onBrowseClients as unknown as ReturnType<typeof vi.fn>;
    onBrowse.mockClear();
    onBrowseClients.mockClear();
    const { container } = render(<HomeKpiTiles data={data} handlers={handlers} />);
    const deck = container.querySelector('.kpi-deck') as HTMLElement;
    const row = container.querySelector('#home-kpi-cards') as HTMLElement;
    expect(deck.getAttribute('data-expanded')).toBe('false');
    expect(row.getAttribute('data-expanded')).toBe('false');
    const toggle = screenGetButton('展开卡片');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe('home-kpi-cards');
    expect(toggle.getAttribute('aria-controls')).toBe(row.id);
    const tiles = [...container.querySelectorAll<HTMLButtonElement>('.kpi-tile')];
    expect(tiles.map((tile) => tile.dataset.kpiIndex)).toEqual(['1', '2', '3', '4']);

    await userEvent.click(toggle);
    expect(row.getAttribute('data-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.textContent).toBe('收拢卡片');
    toggle.focus();
    await userEvent.keyboard('{Enter}');
    expect(row.getAttribute('data-expanded')).toBe('false');
    expect(toggle.textContent).toBe('展开卡片');

    await userEvent.click(tiles[0]);
    expect(onBrowse).toHaveBeenCalledTimes(1);
    await userEvent.click(tiles[3]);
    expect(onBrowseClients).toHaveBeenCalledTimes(1);
  });

  it('鼠标移入/键盘焦点进入展开，移出/失焦收拢；触摸不触发自动展开', () => {
    const { container } = render(<HomeKpiTiles data={data} handlers={handlers} />);
    const row = container.querySelector('#home-kpi-cards') as HTMLElement;
    const tiles = [...container.querySelectorAll<HTMLButtonElement>('.kpi-tile')];
    firePointer(row, 'pointerover', { pointerType: 'touch' });
    expect(row.getAttribute('data-expanded')).toBe('false');
    firePointer(row, 'pointerover', { pointerType: 'mouse' });
    expect(row.getAttribute('data-expanded')).toBe('true');
    firePointer(row, 'pointerout', { pointerType: 'mouse' });
    expect(row.getAttribute('data-expanded')).toBe('false');
    fireEvent.focus(tiles[1]);
    expect(row.getAttribute('data-expanded')).toBe('true');
    fireEvent.blur(tiles[1], { relatedTarget: document.body });
    expect(row.getAttribute('data-expanded')).toBe('false');
  });

  it('展开后指针移动用 rAF 合并并直接写 CSS 变量实现有限倾斜/高光/暗部，离开后复位', () => {
    const callbacks: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { callbacks.push(callback); return callbacks.length; });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const { container } = render(<HomeKpiTiles data={data} handlers={handlers} />);
    const row = container.querySelector('#home-kpi-cards') as HTMLElement;
    const tile = container.querySelectorAll<HTMLButtonElement>('.kpi-tile')[0];
    tile.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
    firePointer(row, 'pointerover', { pointerType: 'mouse' });
    firePointer(tile, 'pointermove', { pointerType: 'mouse', clientX: 150, clientY: 25 });
    firePointer(tile, 'pointermove', { pointerType: 'mouse', clientX: 160, clientY: 30 });
    expect(raf).toHaveBeenCalledTimes(1);
    act(() => { callbacks.shift()?.(16); });
    // dx = 0.3, dy = -0.2，最大倾角回退读取 5deg。
    expect(tile.style.getPropertyValue('--kpi-tilt-x')).toBe('2.00deg');
    expect(tile.style.getPropertyValue('--kpi-tilt-y')).toBe('3.00deg');
    expect(tile.style.getPropertyValue('--kpi-shine-x')).toBe('80.0%');
    expect(tile.style.getPropertyValue('--kpi-shine-y')).toBe('30.0%');
    expect(tile.style.getPropertyValue('--kpi-shade-x')).toBe('20.0%');
    expect(tile.dataset.tilting).toBe('true');

    firePointer(row, 'pointerout', { pointerType: 'mouse' });
    expect(tile.style.getPropertyValue('--kpi-tilt-x')).toBe('0deg');
    expect(tile.dataset.tilting).toBeUndefined();
  });

  it('窄窗口（≤1080px）与减少动效时不启用倾斜，但卡片仍可点击', () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1024 });
    const first = render(<HomeKpiTiles data={data} handlers={handlers} />);
    const row = first.container.querySelector('#home-kpi-cards') as HTMLElement;
    const tile = first.container.querySelectorAll<HTMLButtonElement>('.kpi-tile')[0];
    tile.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
    firePointer(row, 'pointerover', { pointerType: 'mouse' });
    firePointer(tile, 'pointermove', { pointerType: 'mouse', clientX: 150, clientY: 25 });
    expect(raf).not.toHaveBeenCalled();
    expect(tile.dataset.tilting).toBeUndefined();
    first.unmount();

    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 });
    mockReducedMotion(true);
    const second = render(<HomeKpiTiles data={data} handlers={handlers} />);
    const row2 = second.container.querySelector('#home-kpi-cards') as HTMLElement;
    const tile2 = second.container.querySelectorAll<HTMLButtonElement>('.kpi-tile')[0];
    tile2.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
    firePointer(row2, 'pointerover', { pointerType: 'mouse' });
    firePointer(tile2, 'pointermove', { pointerType: 'mouse', clientX: 150, clientY: 25 });
    expect(raf).not.toHaveBeenCalled();
    expect(tile2.dataset.tilting).toBeUndefined();
  });
});

function screenGetButton(name: string): HTMLElement {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>('.kpi-deck-toggle')).find((item) => item.textContent === name);
  if (!button) throw new Error('未找到 KPI 展开按钮');
  return button;
}

function mockReducedMotion(reduced: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: reduced && query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  });
}

// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ThemeProvider } from './theme-controller';
import { inkRadius } from './theme-state';
import { ThemeToggle } from '../components/theme-toggle';
import { SettingsPage } from '../settings/settings-page';
import { pickSelectOption } from '../test-utils/custom-select';

interface FakeMediaQuery {
  matches: boolean;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
  dispatch(): void;
}

function installMatchMedia(options: { dark?: boolean; reduced?: boolean } = {}) {
  const state = {
    dark: Boolean(options.dark),
    reduced: Boolean(options.reduced)
  };
  const queries = new Map<string, FakeMediaQuery>();
  const create = (query: string): FakeMediaQuery => {
    const listeners = new Set<() => void>();
    const media: FakeMediaQuery = {
      matches: query === '(prefers-color-scheme: dark)' ? state.dark : query === '(prefers-reduced-motion: reduce)' ? state.reduced : false,
      addEventListener: vi.fn((_type: string, listener: () => void) => { listeners.add(listener); }),
      removeEventListener: vi.fn((_type: string, listener: () => void) => { listeners.delete(listener); }),
      dispatch: () => { listeners.forEach((listener) => listener()); }
    };
    return media;
  };
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => {
      const existing = queries.get(query);
      if (existing) return existing;
      const media = create(query);
      queries.set(query, media);
      return media;
    })
  });
  return {
    setDark(value: boolean) {
      state.dark = value;
      const media = queries.get('(prefers-color-scheme: dark)');
      if (media) {
        media.matches = value;
        media.dispatch();
      }
    }
  };
}

function installSettings(
  initialTheme: 'system' | 'light' | 'dark',
  initialTransition: 'ink' | 'icon' = 'ink',
  initialTitleMaterial: 'silver' | 'blue' | 'amber' | 'pearl' | 'off' = 'silver'
) {
  let stored = {
    version: 1,
    language: 'zh-CN',
    theme: initialTheme,
    themeTransition: initialTransition,
    titleMaterial: initialTitleMaterial,
    backupDirectory: null
  };
  const settings = {
    get: vi.fn(async () => stored),
    update: vi.fn(async (patch: { theme?: 'system' | 'light' | 'dark'; themeTransition?: 'ink' | 'icon'; titleMaterial?: 'silver' | 'blue' | 'amber' | 'pearl' | 'off' }) => {
      stored = { ...stored, ...patch };
      return stored;
    }),
    createBackup: vi.fn(),
    restoreBackup: vi.fn(),
    activity: vi.fn(async () => ({ backupAt: null }))
  };
  Object.defineProperty(window, 'lawyerWorkbench', { configurable: true, writable: true, value: { settings } });
  return settings;
}

function installViewTransition() {
  const startViewTransition = vi.fn((callback: () => void) => {
    callback();
    return { finished: Promise.resolve() };
  });
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    writable: true,
    value: startViewTransition
  });
  return startViewTransition;
}

beforeEach(() => {
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-theme-transition');
  document.documentElement.classList.remove('reduced-motion');
  document.documentElement.style.removeProperty('--theme-ink-x');
  document.documentElement.style.removeProperty('--theme-ink-y');
  document.documentElement.style.removeProperty('--theme-ink-radius');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-theme-transition');
  document.documentElement.classList.remove('reduced-motion');
  Reflect.deleteProperty(document, 'startViewTransition');
  Reflect.deleteProperty(window, 'matchMedia');
});

it('defaults to ink diffusion from the click position and persists the explicit next theme', async () => {
  installMatchMedia({ dark: false });
  const settings = installSettings('light');
  const start = installViewTransition();
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  const button = await screen.findByRole('button', { name: '切换到深色主题' });
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe('light'));
  await waitFor(() => expect(document.documentElement.dataset.themeTransition).toBe('ink'));
  expect(button.querySelector('.lucide-sun')).toBeTruthy();
  expect(button.querySelector('.lucide-moon')).toBeNull();
  expect(button.querySelector('.theme-toggle-icon')?.getAttribute('data-theme-icon')).toBe('light');

  fireEvent.click(button, { clientX: 120, clientY: 80, detail: 1 });
  expect(start).toHaveBeenCalledOnce();
  expect(document.documentElement.style.getPropertyValue('--theme-ink-x')).toBe('120px');
  expect(document.documentElement.style.getPropertyValue('--theme-ink-y')).toBe('80px');
  expect(document.documentElement.style.getPropertyValue('--theme-ink-radius')).toBe(`${inkRadius(120, 80, window.innerWidth, window.innerHeight)}px`);
  expect(document.documentElement.dataset.theme).toBe('dark');

  await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ theme: 'dark' }));
  await waitFor(() => expect(document.documentElement.style.getPropertyValue('--theme-ink-x')).toBe(''));
  const nextButton = screen.getByRole('button', { name: '切换到浅色主题' });
  expect(nextButton.querySelector('.lucide-moon')).toBeTruthy();
  expect(nextButton.querySelector('.theme-toggle-icon')?.getAttribute('data-theme-icon')).toBe('dark');
});

it('uses Sun / Moon icon light transition without view transition when configured to icon', async () => {
  installMatchMedia();
  const settings = installSettings('light', 'icon');
  const start = installViewTransition();
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  const button = await screen.findByRole('button', { name: '切换到深色主题' });
  await waitFor(() => expect(document.documentElement.dataset.themeTransition).toBe('icon'));

  fireEvent.click(button, { clientX: 120, clientY: 80, detail: 1 });
  expect(start).not.toHaveBeenCalled();
  expect(document.documentElement.style.getPropertyValue('--theme-ink-x')).toBe('');
  expect(document.documentElement.dataset.theme).toBe('dark');
  await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ theme: 'dark' }));
  expect(screen.getByRole('button', { name: '切换到浅色主题' }).querySelector('.lucide-moon')).toBeTruthy();
});

it('switches the icon with a lightweight keyed wrapper and keeps aria-label without a native title', async () => {
  installMatchMedia();
  installSettings('light');
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  const button = await screen.findByRole('button', { name: '切换到深色主题' });
  expect(button.getAttribute('title')).toBeNull();
  expect(button.getAttribute('aria-label')).toBe('切换到深色主题');
  const firstIcon = button.querySelector('.theme-toggle-icon');
  expect(firstIcon?.getAttribute('aria-hidden')).toBe('true');

  await userEvent.click(button);
  const nextButton = await screen.findByRole('button', { name: '切换到浅色主题' });
  const nextIcon = nextButton.querySelector('.theme-toggle-icon');
  expect(nextIcon).toBeTruthy();
  expect(nextIcon).not.toBe(firstIcon);
  expect(nextIcon?.getAttribute('data-theme-icon')).toBe('dark');
  expect(nextButton.getAttribute('title')).toBeNull();
});

it('shows the delayed tooltip label on focus immediately via the shared icon tooltip', async () => {
  installMatchMedia();
  installSettings('light');
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  const button = await screen.findByRole('button', { name: '切换到深色主题' });
  fireEvent.keyDown(document.body, { key: 'Tab' });
  fireEvent.focus(button);
  const tooltip = screen.getByRole('tooltip');
  expect(tooltip.textContent).toBe('切换到深色主题');
  expect(button.getAttribute('aria-describedby')).toBe(tooltip.id);
  fireEvent.blur(button);
  expect(screen.queryByRole('tooltip')).toBeNull();
});

it('resolves system preference through matchMedia and follows runtime appearance changes until an explicit choice is made', async () => {
  const media = installMatchMedia({ dark: true });
  const settings = installSettings('system');
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  const button = await screen.findByRole('button', { name: '切换到浅色主题' });
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'));
  expect(button.querySelector('.lucide-moon')).toBeTruthy();

  media.setDark(false);
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe('light'));
  expect(screen.getByRole('button', { name: '切换到深色主题' }).querySelector('.lucide-sun')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: '切换到深色主题' }));
  await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ theme: 'dark' }));
  media.setDark(false);
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'));
});

it('falls back to an immediate switch when view transitions throw, leaving no ink variables', async () => {
  installMatchMedia();
  const settings = installSettings('light');
  installViewTransition();
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  const button = await screen.findByRole('button', { name: '切换到深色主题' });
  await userEvent.click(button);
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'));
  expect(settings.update).toHaveBeenCalledWith({ theme: 'dark' });
  await waitFor(() => expect(document.documentElement.style.getPropertyValue('--theme-ink-x')).toBe(''));

  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    writable: true,
    value: vi.fn(() => { throw new Error('view transition unavailable'); })
  });
  await userEvent.click(screen.getByRole('button', { name: '切换到浅色主题' }));
  expect(document.documentElement.dataset.theme).toBe('light');
  await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ theme: 'light' }));
  expect(document.documentElement.style.getPropertyValue('--theme-ink-x')).toBe('');
});

it('respects prefers-reduced-motion and switches immediately without any animation', async () => {
  installMatchMedia({ reduced: true });
  const settings = installSettings('light');
  const start = installViewTransition();
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  const button = await screen.findByRole('button', { name: '切换到深色主题' });
  await userEvent.click(button);
  expect(start).not.toHaveBeenCalled();
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(screen.getByRole('button', { name: '切换到浅色主题' }).querySelector('.lucide-moon')).toBeTruthy();
  await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ theme: 'dark' }));
});

it('respects the html.reduced-motion class path and switches immediately', async () => {
  installMatchMedia();
  const settings = installSettings('light');
  const start = installViewTransition();
  document.documentElement.classList.add('reduced-motion');
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  const button = await screen.findByRole('button', { name: '切换到深色主题' });
  await act(async () => { fireEvent.click(button); });
  expect(start).not.toHaveBeenCalled();
  expect(document.documentElement.dataset.theme).toBe('dark');
  await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ theme: 'dark' }));
  expect(document.documentElement.style.getPropertyValue('--theme-ink-radius')).toBe('');
});

it('rolls back the theme and reports an error when persisting the toggle fails', async () => {
  installMatchMedia();
  const settings = installSettings('light');
  settings.update.mockRejectedValueOnce(new Error('disk protected'));
  const onError = vi.fn();
  render(<ThemeProvider><ThemeToggle onError={onError} /></ThemeProvider>);
  const button = await screen.findByRole('button', { name: '切换到深色主题' });
  await userEvent.click(button);
  await waitFor(() => expect(onError).toHaveBeenCalledWith(expect.stringContaining('主题设置保存失败')));
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(document.documentElement.style.getPropertyValue('--theme-ink-x')).toBe('');
  expect(screen.getByRole('button', { name: '切换到深色主题' }).querySelector('.lucide-sun')).toBeTruthy();
});

it('restores the persisted theme and animation on a fresh mount (restart persistence)', async () => {
  installMatchMedia();
  installSettings('dark', 'icon');
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  const button = await screen.findByRole('button', { name: '切换到浅色主题' });
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'));
  await waitFor(() => expect(document.documentElement.dataset.themeTransition).toBe('icon'));
  expect(button.querySelector('.lucide-moon')).toBeTruthy();
});

it('keeps the settings page select, animation switch and topbar toggle synchronized in both directions', async () => {
  installMatchMedia();
  const settings = installSettings('light', 'ink');
  const start = installViewTransition();
  render(<ThemeProvider><ThemeToggle /><SettingsPage /></ThemeProvider>);
  const toggle = await screen.findByRole('button', { name: '切换到深色主题' });
  await waitFor(() => expect(screen.getByLabelText('应用主题').getAttribute('data-value')).toBe('light'));
  await waitFor(() => expect(screen.getByLabelText('主题切换动画').getAttribute('data-value')).toBe('ink'));

  await pickSelectOption(screen.getByLabelText('应用主题'), '深色');
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'));
  await waitFor(() => expect(screen.getByLabelText('应用主题').getAttribute('data-value')).toBe('dark'));
  expect(screen.getByRole('button', { name: '切换到浅色主题' }).querySelector('.lucide-moon')).toBeTruthy();

  await userEvent.click(toggle);
  await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ theme: 'light' }));
  await waitFor(() => expect(screen.getByLabelText('应用主题').getAttribute('data-value')).toBe('light'));
  expect(screen.getByRole('button', { name: '切换到深色主题' }).querySelector('.lucide-sun')).toBeTruthy();

  await pickSelectOption(screen.getByLabelText('主题切换动画'), '图标轻切换');
  await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ themeTransition: 'icon' }));
  await waitFor(() => expect(document.documentElement.dataset.themeTransition).toBe('icon'));
  await waitFor(() => expect(screen.getByLabelText('主题切换动画').getAttribute('data-value')).toBe('icon'));

  start.mockClear();
  await userEvent.click(screen.getByRole('button', { name: '切换到深色主题' }));
  expect(start).not.toHaveBeenCalled();
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'));

  await pickSelectOption(screen.getByLabelText('主题切换动画'), '水墨扩散（默认）');
  await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ themeTransition: 'ink' }));
  await waitFor(() => expect(document.documentElement.dataset.themeTransition).toBe('ink'));
  await userEvent.click(screen.getByRole('button', { name: '切换到浅色主题' }));
  expect(start).toHaveBeenCalledOnce();
});

it('标题材质默认银色、旧配置缺省兼容，即选即存并在重启后恢复；保存失败回滚到上一材质', async () => {
  installMatchMedia();
  // 旧配置缺少 titleMaterial 字段时回退银色默认。
  const settings = installSettings('light', 'ink', 'silver');
  settings.get.mockResolvedValueOnce({ version: 1, language: 'zh-CN', theme: 'light', themeTransition: 'ink', backupDirectory: null } as never);
  const first = render(<ThemeProvider><SettingsPage /></ThemeProvider>);
  await waitFor(() => expect(document.documentElement.dataset.titleMaterial).toBe('silver'));
  const select = await screen.findByLabelText('液态金属标题材质');
  expect(select.getAttribute('data-value')).toBe('silver');

  await pickSelectOption(select, '蓝色');
  await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ titleMaterial: 'blue' }));
  expect(document.documentElement.dataset.titleMaterial).toBe('blue');
  expect(await screen.findByText('标题材质已设为蓝色。')).toBeTruthy();

  // 模拟重启：重新挂载后从 settings.get 读取持久化材质。
  first.unmount();
  render(<ThemeProvider><SettingsPage /></ThemeProvider>);
  await waitFor(() => expect(document.documentElement.dataset.titleMaterial).toBe('blue'));
  expect(screen.getByLabelText('液态金属标题材质').getAttribute('data-value')).toBe('blue');

  // 保存失败：即时显示错误并回滚到蓝色，界面与 html 属性保持一致。
  settings.update.mockRejectedValueOnce(new Error('disk protected'));
  await pickSelectOption(screen.getByLabelText('液态金属标题材质'), '关闭');
  expect(await screen.findByText('标题材质设置保存失败，请稍后重试。')).toBeTruthy();
  expect(document.documentElement.dataset.titleMaterial).toBe('blue');
  expect(screen.getByLabelText('液态金属标题材质').getAttribute('data-value')).toBe('blue');

  await pickSelectOption(screen.getByLabelText('液态金属标题材质'), '关闭');
  await waitFor(() => expect(document.documentElement.dataset.titleMaterial).toBe('off'));
  expect(await screen.findByText('标题材质已关闭，标题恢复为普通文字。')).toBeTruthy();
});

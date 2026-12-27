// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

function installSettings(initialTheme: 'system' | 'light' | 'dark') {
  let stored = { version: 1, language: 'zh-CN', theme: initialTheme, backupDirectory: null };
  const settings = {
    get: vi.fn(async () => stored),
    update: vi.fn(async (patch: { theme?: 'system' | 'light' | 'dark' }) => {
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

function installViewTransition(impl?: (callback: () => void) => { finished: Promise<void> }) {
  const startViewTransition = vi.fn((callback: () => void) => {
    if (impl) return impl(callback);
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

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON: () => ({})
  } as DOMRect;
}

beforeEach(() => {
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.removeProperty('--theme-ink-x');
  document.documentElement.style.removeProperty('--theme-ink-y');
  document.documentElement.style.removeProperty('--theme-ink-radius');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('data-theme');
  Reflect.deleteProperty(document, 'startViewTransition');
  Reflect.deleteProperty(window, 'matchMedia');
});

it('renders a single topbar toggle that shows Sun in light mode, Moon in dark mode and persists the explicit next theme', async () => {
  installMatchMedia({ dark: false });
  const settings = installSettings('light');
  const start = installViewTransition();
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  const button = await screen.findByRole('button', { name: '切换到深色主题' });
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe('light'));
  expect(button.querySelector('.lucide-sun')).toBeTruthy();
  expect(button.querySelector('.lucide-moon')).toBeNull();

  fireEvent.click(button, { clientX: 120, clientY: 80, detail: 1 });
  expect(start).toHaveBeenCalledOnce();
  expect(document.documentElement.style.getPropertyValue('--theme-ink-x')).toBe('120px');
  expect(document.documentElement.style.getPropertyValue('--theme-ink-y')).toBe('80px');
  expect(document.documentElement.style.getPropertyValue('--theme-ink-radius')).toBe(`${inkRadius(120, 80, window.innerWidth, window.innerHeight)}px`);

  await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ theme: 'dark' }));
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(screen.getByRole('button', { name: '切换到浅色主题' }).querySelector('.lucide-moon')).toBeTruthy();
});

it('uses the button center as the ink origin for keyboard activation', async () => {
  installMatchMedia();
  installSettings('light');
  const start = installViewTransition();
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  const button = await screen.findByRole('button', { name: '切换到深色主题' });
  vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(rect(10, 20, 24, 24));

  fireEvent.click(button, { detail: 0 });
  expect(start).toHaveBeenCalledOnce();
  expect(document.documentElement.style.getPropertyValue('--theme-ink-x')).toBe('22px');
  expect(document.documentElement.style.getPropertyValue('--theme-ink-y')).toBe('32px');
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

it('switches immediately without startViewTransition and without throwing when startViewTransition throws', async () => {
  installMatchMedia();
  const settings = installSettings('light');
  Object.defineProperty(document, 'startViewTransition', { configurable: true, writable: true, value: undefined });
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  const button = await screen.findByRole('button', { name: '切换到深色主题' });
  await userEvent.click(button);
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'));
  expect(settings.update).toHaveBeenCalledWith({ theme: 'dark' });

  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    writable: true,
    value: vi.fn(() => { throw new Error('view transition unavailable'); })
  });
  await userEvent.click(screen.getByRole('button', { name: '切换到浅色主题' }));
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe('light'));
  expect(settings.update).toHaveBeenCalledWith({ theme: 'light' });
  expect(document.documentElement.style.getPropertyValue('--theme-ink-x')).toBe('');
});

it('respects prefers-reduced-motion and skips the ink view transition', async () => {
  installMatchMedia({ reduced: true });
  const settings = installSettings('light');
  const start = installViewTransition();
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  const button = await screen.findByRole('button', { name: '切换到深色主题' });
  await userEvent.click(button);
  expect(start).not.toHaveBeenCalled();
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'));
  expect(settings.update).toHaveBeenCalledWith({ theme: 'dark' });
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
  expect(screen.getByRole('button', { name: '切换到深色主题' }).querySelector('.lucide-sun')).toBeTruthy();
});

it('restores the persisted theme on a fresh mount (restart persistence)', async () => {
  installMatchMedia();
  installSettings('dark');
  render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
  const button = await screen.findByRole('button', { name: '切换到浅色主题' });
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'));
  expect(button.querySelector('.lucide-moon')).toBeTruthy();
});

it('keeps the settings page select and the topbar toggle synchronized in both directions', async () => {
  installMatchMedia();
  const settings = installSettings('light');
  render(<ThemeProvider><ThemeToggle /><SettingsPage /></ThemeProvider>);
  const toggle = await screen.findByRole('button', { name: '切换到深色主题' });
  await waitFor(() => expect(screen.getByLabelText('应用主题').getAttribute('data-value')).toBe('light'));

  await pickSelectOption(screen.getByLabelText('应用主题'), '深色');
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'));
  await waitFor(() => expect(screen.getByLabelText('应用主题').getAttribute('data-value')).toBe('dark'));
  expect(screen.getByRole('button', { name: '切换到浅色主题' }).querySelector('.lucide-moon')).toBeTruthy();

  await userEvent.click(toggle);
  await waitFor(() => expect(settings.update).toHaveBeenCalledWith({ theme: 'light' }));
  await waitFor(() => expect(screen.getByLabelText('应用主题').getAttribute('data-value')).toBe('light'));
  expect(screen.getByRole('button', { name: '切换到深色主题' }).querySelector('.lucide-sun')).toBeTruthy();
});

it('computes an ink radius that always covers the farthest viewport corner', () => {
  expect(inkRadius(0, 0, 100, 100)).toBeCloseTo(Math.hypot(100, 100));
  expect(inkRadius(100, 50, 100, 100)).toBeCloseTo(Math.hypot(100, 50));
  expect(inkRadius(50, 50, 100, 100)).toBeCloseTo(Math.hypot(50, 50));
});
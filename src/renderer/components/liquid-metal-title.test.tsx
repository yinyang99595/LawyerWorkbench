// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LiquidMetalTitle } from './liquid-metal-title';
import { ThemeProvider } from '../theme/theme-controller';
import { ThemeContext, type ThemeController } from '../theme/theme-state';

function controllerWith(titleMaterial: ThemeController['titleMaterial']): ThemeController {
  return {
    preference: 'light',
    effectiveTheme: 'light',
    transition: 'ink',
    titleMaterial,
    setPreference: async () => undefined,
    setTransition: async () => undefined,
    setTitleMaterial: async () => undefined,
    toggleTheme: async () => undefined
  };
}

function mockGlobals() {
  const noop = () => undefined;
  const gl = new Proxy<Record<string, unknown>>({}, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      switch (prop) {
        case 'COMPILE_STATUS':
        case 'LINK_STATUS':
        case 'VERTEX_SHADER':
        case 'FRAGMENT_SHADER':
        case 'TEXTURE_2D':
        case 'TEXTURE0':
        case 'RGBA':
        case 'UNSIGNED_BYTE':
        case 'TEXTURE_MIN_FILTER':
        case 'TEXTURE_MAG_FILTER':
        case 'TEXTURE_WRAP_S':
        case 'TEXTURE_WRAP_T':
        case 'LINEAR':
        case 'CLAMP_TO_EDGE':
        case 'UNPACK_FLIP_Y_WEBGL':
        case 'BLEND':
        case 'SRC_ALPHA':
        case 'ONE_MINUS_SRC_ALPHA':
        case 'ARRAY_BUFFER':
        case 'FLOAT':
        case 'STATIC_DRAW':
        case 'TRIANGLE_STRIP':
        case 'COLOR_BUFFER_BIT':
          return 1;
        case 'getShaderParameter':
        case 'getProgramParameter':
          return () => true;
        case 'createShader':
        case 'createProgram':
        case 'createTexture':
        case 'createBuffer':
        case 'getUniformLocation':
        case 'getAttribLocation':
          return () => ({});
        case 'getExtension':
          return () => null;
        default:
          return noop;
      }
    }
  });
  const context2d = {
    clearRect: noop,
    fillText: noop,
    font: '',
    fillStyle: '',
    textAlign: '',
    textBaseline: '',
    letterSpacing: ''
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((type: string) => (type === 'webgl' ? gl as unknown as WebGLRenderingContext : context2d as unknown as CanvasRenderingContext2D));
  vi.stubGlobal('WebGLRenderingContext', function WebGLRenderingContext() { /* jsdom 无 WebGL，仅供特性检测 */ });
  vi.stubGlobal('IntersectionObserver', class {
    observe() {}
    disconnect() {}
    unobserve() {}
  });
  const raf = vi.fn(() => 1);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(raf);
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(() => ({
    fontSize: '32px', fontWeight: '700', fontFamily: 'sans-serif', letterSpacing: '0px',
    getPropertyValue: (name: string) => (name === '--metal-c1' ? '#ffffff' : name === '--metal-c2' ? '#d8e0ea' : name === '--metal-c3' ? '#8a98aa' : '#eef3f8')
  }) as unknown as CSSStyleDeclaration);
  return raf;
}

beforeEach(() => {
  document.documentElement.removeAttribute('data-title-material');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-title-material');
  document.documentElement.classList.remove('reduced-motion');
  Reflect.deleteProperty(window, 'matchMedia');
});

function installMotionMedia(initialReduced: boolean) {
  const state = { reduced: initialReduced };
  const mediaMap = new Map<string, { matches: boolean; media: string; emit(): void }>();
  const create = (query: string) => {
    const listeners = new Set<(event: { matches: boolean; media: string }) => void>();
    const media = {
      get matches() { return query.includes('prefers-reduced-motion') ? state.reduced : false; },
      media: query,
      addEventListener: (_type: string, listener: (event: { matches: boolean; media: string }) => void) => { listeners.add(listener); },
      removeEventListener: (_type: string, listener: (event: { matches: boolean; media: string }) => void) => { listeners.delete(listener); },
      addListener: () => undefined,
      removeListener: () => undefined,
      emit() { for (const listener of listeners) listener({ matches: media.matches, media: query }); }
    };
    return media;
  };
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => {
      if (!mediaMap.has(query)) mediaMap.set(query, create(query));
      return mediaMap.get(query);
    })
  });
  return {
    setReduced(value: boolean) {
      state.reduced = value;
      for (const [query, media] of mediaMap) if (query.includes('prefers-reduced-motion')) media.emit();
    }
  };
}

it('始终渲染真实 DOM 文本 + aria-hidden 视觉 Canvas；WebGL 可用时同一时刻最多一个标题激活且首页优先', async () => {
  const raf = mockGlobals();
  const { container } = render(
    <ThemeProvider>
      <LiquidMetalTitle text="律师工作台" variant="brand" />
      <LiquidMetalTitle text="工作台" variant="page" />
    </ThemeProvider>
  );
  const textNodes = [...container.querySelectorAll('.liquid-metal-text')];
  expect(textNodes.map((node) => node.textContent)).toEqual(['律师工作台', '工作台']);
  const canvases = [...container.querySelectorAll('canvas.liquid-metal-canvas')];
  expect(canvases).toHaveLength(2);
  expect(canvases.every((canvas) => canvas.getAttribute('aria-hidden') === 'true')).toBe(true);

  const hosts = [...container.querySelectorAll<HTMLElement>('.liquid-metal-title')];
  await waitFor(() => expect(hosts[1].dataset.metalActive).toBe('true'));
  expect(hosts[0].dataset.metalActive).toBe('false');
  // 首页标题占用唯一活动槽后，侧栏字标立即停用并退回静态渐变。
  expect(raf.mock.calls.length).toBeGreaterThanOrEqual(1);
  expect(raf.mock.calls.length).toBeLessThanOrEqual(2);
  expect(window.cancelAnimationFrame).toHaveBeenCalled();
});

it('材质关闭或减少动效时不启用 Canvas 循环，仅保留静态金属渐变/普通文字', async () => {
  const raf = mockGlobals();
  const off = render(
    <ThemeContext.Provider value={controllerWith('off')}>
      <LiquidMetalTitle text="工作台" variant="page" />
    </ThemeContext.Provider>
  );
  expect((off.container.querySelector('.liquid-metal-title') as HTMLElement).dataset.material).toBe('off');
  expect((off.container.querySelector('.liquid-metal-title') as HTMLElement).dataset.metalActive).toBe('false');
  expect(off.container.querySelector('.liquid-metal-text')?.textContent).toBe('工作台');
  expect(raf).not.toHaveBeenCalled();
  off.unmount();

  document.documentElement.classList.add('reduced-motion');
  const reduced = render(
    <ThemeContext.Provider value={controllerWith('silver')}>
      <LiquidMetalTitle text="工作台" variant="page" />
    </ThemeContext.Provider>
  );
  await act(async () => { await Promise.resolve(); });
  expect((reduced.container.querySelector('.liquid-metal-title') as HTMLElement).dataset.metalActive).toBe('false');
  expect(reduced.container.querySelector('.liquid-metal-text')?.textContent).toBe('工作台');
  expect(raf).not.toHaveBeenCalled();
});

it('运行时切换 prefers-reduced-motion 会立即停用并释放 Canvas，恢复后重新启用（仅一个活动标题）', async () => {
  const motion = installMotionMedia(false);
  mockGlobals();
  const { container } = render(
    <ThemeProvider>
      <LiquidMetalTitle text="工作台" variant="page" />
    </ThemeProvider>
  );
  const host = container.querySelector('.liquid-metal-title') as HTMLElement;
  await waitFor(() => expect(host.dataset.metalActive).toBe('true'));
  motion.setReduced(true);
  await waitFor(() => expect(host.dataset.metalActive).toBe('false'));
  expect(window.cancelAnimationFrame).toHaveBeenCalled();
  motion.setReduced(false);
  await waitFor(() => expect(host.dataset.metalActive).toBe('true'));
});

it('WebGL 不可用时（常见降级）不抛错并保持静态文本与 Canvas 视觉层', async () => {
  const { container } = render(
    <ThemeProvider>
      <LiquidMetalTitle text="律师工作台" variant="brand" />
    </ThemeProvider>
  );
  await act(async () => { await Promise.resolve(); });
  const host = container.querySelector('.liquid-metal-title') as HTMLElement;
  expect(host.dataset.metalActive).toBe('false');
  expect(host.querySelector('.liquid-metal-text')?.textContent).toBe('律师工作台');
  expect(host.querySelector('canvas')?.getAttribute('aria-hidden')).toBe('true');
});

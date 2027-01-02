import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import type { AppConfiguration, ThemeTransition, TitleMaterial } from '../../shared/settings';

export type ThemePreference = AppConfiguration['theme'];
export type EffectiveTheme = 'light' | 'dark';
export type { ThemeTransition, TitleMaterial };

export interface ThemeController {
  /** 持久化的用户偏好：跟随系统 / 浅色 / 深色 */
  preference: ThemePreference;
  /** 当前实际生效主题（system 已按 matchMedia 解析为 light 或 dark） */
  effectiveTheme: EffectiveTheme;
  /** 主题切换动画：水墨扩散（默认）或 Sun / Moon 图标轻切换 */
  transition: ThemeTransition;
  /** 液态金属标题材质：银色（默认）/ 蓝色 / 琥珀 / 珠光 / 关闭 */
  titleMaterial: TitleMaterial;
  setPreference(next: ThemePreference): Promise<void>;
  setTransition(next: ThemeTransition): Promise<void>;
  setTitleMaterial(next: TitleMaterial): Promise<void>;
  toggleTheme(origin?: { x: number; y: number }): Promise<void>;
}

const DARK_QUERY = '(prefers-color-scheme: dark)';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export const ThemeContext = createContext<ThemeController | null>(null);

function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

function isThemeTransition(value: unknown): value is ThemeTransition {
  return value === 'ink' || value === 'icon';
}

function isTitleMaterial(value: unknown): value is TitleMaterial {
  return value === 'silver' || value === 'blue' || value === 'amber' || value === 'pearl' || value === 'off';
}

function darkMediaQuery(): MediaQueryList | undefined {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
  return window.matchMedia(DARK_QUERY);
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

function htmlPrefersReducedMotion(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('reduced-motion');
}

/** 将持久化偏好解析为当前实际生效主题。 */
export function resolveEffectiveTheme(preference: ThemePreference): EffectiveTheme {
  if (preference === 'light' || preference === 'dark') return preference;
  return darkMediaQuery()?.matches ? 'dark' : 'light';
}

function applyThemeAttribute(theme: EffectiveTheme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
}

function applyTransitionAttribute(transition: ThemeTransition): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.themeTransition = transition;
}

function applyTitleMaterialAttribute(material: TitleMaterial): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.titleMaterial = material;
}

function clearInkVariables(): void {
  if (typeof document === 'undefined') return;
  const style = document.documentElement.style;
  style.removeProperty('--theme-ink-x');
  style.removeProperty('--theme-ink-y');
  style.removeProperty('--theme-ink-radius');
}

function viewportSize(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 0, height: 0 };
  return {
    width: window.innerWidth || document.documentElement.clientWidth || 0,
    height: window.innerHeight || document.documentElement.clientHeight || 0
  };
}

/** 从圆心到视口最远角的半径，保证扩散圆覆盖整个视口。 */
export function inkRadius(x: number, y: number, width: number, height: number): number {
  return Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
}

/**
 * 主题控制器状态：ThemeProvider 在应用根部使用；设置页独立渲染（测试/单页）
 * 时也通过同一实现获得一致的加载、持久化与回滚行为。
 */
export function useThemeControllerState(): ThemeController {
  const [preference, setPreferenceState] = useState<ThemePreference>('system');
  const [effectiveTheme, setEffectiveThemeState] = useState<EffectiveTheme>(() => resolveEffectiveTheme('system'));
  const [transition, setTransitionState] = useState<ThemeTransition>('ink');
  const [titleMaterial, setTitleMaterialState] = useState<TitleMaterial>('silver');
  const preferenceRef = useRef<ThemePreference>('system');
  const effectiveRef = useRef<EffectiveTheme>(effectiveTheme);
  const transitionRef = useRef<ThemeTransition>('ink');
  const titleMaterialRef = useRef<TitleMaterial>('silver');

  const commitTheme = useCallback((nextPreference: ThemePreference): EffectiveTheme => {
    const nextEffective = resolveEffectiveTheme(nextPreference);
    preferenceRef.current = nextPreference;
    effectiveRef.current = nextEffective;
    setPreferenceState(nextPreference);
    setEffectiveThemeState(nextEffective);
    applyThemeAttribute(nextEffective);
    return nextEffective;
  }, []);

  const commitTransition = useCallback((nextTransition: ThemeTransition): void => {
    transitionRef.current = nextTransition;
    setTransitionState(nextTransition);
    applyTransitionAttribute(nextTransition);
  }, []);

  const commitTitleMaterial = useCallback((nextMaterial: TitleMaterial): void => {
    titleMaterialRef.current = nextMaterial;
    setTitleMaterialState(nextMaterial);
    applyTitleMaterialAttribute(nextMaterial);
  }, []);

  // 初次挂载：先按系统外观落一个明确主题，再读取已持久化偏好。
  useEffect(() => {
    applyThemeAttribute(resolveEffectiveTheme(preferenceRef.current));
    applyTransitionAttribute(transitionRef.current);
    applyTitleMaterialAttribute(titleMaterialRef.current);
    let active = true;
    const settingsApi = window.lawyerWorkbench?.settings;
    if (!settingsApi?.get) {
      commitTheme('system');
      return () => { active = false; };
    }
    void settingsApi.get().then((configuration) => {
      if (!active) return;
      commitTheme(isThemePreference(configuration?.theme) ? configuration.theme : 'system');
      commitTransition(isThemeTransition(configuration?.themeTransition) ? configuration.themeTransition : 'ink');
      commitTitleMaterial(isTitleMaterial(configuration?.titleMaterial) ? configuration.titleMaterial : 'silver');
    }).catch(() => { if (active) applyThemeAttribute(resolveEffectiveTheme(preferenceRef.current)); });
    return () => { active = false; };
  }, [commitTheme, commitTransition, commitTitleMaterial]);

  // 偏好为 system 时，跟随操作系统外观变化实时更新生效主题。
  useEffect(() => {
    const media = darkMediaQuery();
    if (!media || typeof media.addEventListener !== 'function') return undefined;
    const onChange = () => {
      if (preferenceRef.current !== 'system') return;
      const nextEffective: EffectiveTheme = media.matches ? 'dark' : 'light';
      effectiveRef.current = nextEffective;
      setEffectiveThemeState(nextEffective);
      applyThemeAttribute(nextEffective);
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const persistTheme = useCallback(async (next: ThemePreference): Promise<void> => {
    const settingsApi = window.lawyerWorkbench?.settings;
    if (!settingsApi?.update) throw new Error('主题设置接口不可用');
    await settingsApi.update({ theme: next });
  }, []);

  const persistTransition = useCallback(async (next: ThemeTransition): Promise<void> => {
    const settingsApi = window.lawyerWorkbench?.settings;
    if (!settingsApi?.update) throw new Error('主题设置接口不可用');
    await settingsApi.update({ themeTransition: next });
  }, []);

  const persistTitleMaterial = useCallback(async (next: TitleMaterial): Promise<void> => {
    const settingsApi = window.lawyerWorkbench?.settings;
    if (!settingsApi?.update) throw new Error('主题设置接口不可用');
    await settingsApi.update({ titleMaterial: next });
  }, []);

  const rollback = useCallback((previousPreference: ThemePreference, previousEffective: EffectiveTheme) => {
    const restoredEffective = resolveEffectiveTheme(previousPreference);
    preferenceRef.current = previousPreference;
    effectiveRef.current = restoredEffective;
    setPreferenceState(previousPreference);
    setEffectiveThemeState(restoredEffective);
    applyThemeAttribute(previousEffective);
  }, []);

  const setPreference = useCallback(async (next: ThemePreference): Promise<void> => {
    const previousPreference = preferenceRef.current;
    const previousEffective = effectiveRef.current;
    commitTheme(next);
    try {
      await persistTheme(next);
    } catch (error) {
      if (preferenceRef.current === next) rollback(previousPreference, previousEffective);
      throw error;
    }
  }, [commitTheme, persistTheme, rollback]);

  const setTransition = useCallback(async (next: ThemeTransition): Promise<void> => {
    const previousTransition = transitionRef.current;
    commitTransition(next);
    try {
      await persistTransition(next);
    } catch (error) {
      if (transitionRef.current === next) commitTransition(previousTransition);
      throw error;
    }
  }, [commitTransition, persistTransition]);

  const setTitleMaterial = useCallback(async (next: TitleMaterial): Promise<void> => {
    const previousMaterial = titleMaterialRef.current;
    commitTitleMaterial(next);
    try {
      await persistTitleMaterial(next);
    } catch (error) {
      if (titleMaterialRef.current === next) commitTitleMaterial(previousMaterial);
      throw error;
    }
  }, [commitTitleMaterial, persistTitleMaterial]);

  const toggleTheme = useCallback(async (origin?: { x: number; y: number }): Promise<void> => {
    const currentEffective = resolveEffectiveTheme(preferenceRef.current);
    const previousPreference = preferenceRef.current;
    const previousEffective = effectiveRef.current;
    const nextPreference: ThemePreference = currentEffective === 'dark' ? 'light' : 'dark';
    const nextEffective: EffectiveTheme = nextPreference;

    const commitNext = () => {
      preferenceRef.current = nextPreference;
      effectiveRef.current = nextEffective;
      setPreferenceState(nextPreference);
      setEffectiveThemeState(nextEffective);
      applyThemeAttribute(nextEffective);
    };

    const useInk = transitionRef.current === 'ink';
    const canAnimate = useInk
      && typeof document !== 'undefined'
      && typeof document.startViewTransition === 'function'
      && !prefersReducedMotion()
      && !htmlPrefersReducedMotion();
    let cancelled = false;
    if (canAnimate) {
      const { width, height } = viewportSize();
      const x = origin?.x ?? width / 2;
      const y = origin?.y ?? height / 2;
      const radius = inkRadius(x, y, width, height);
      const rootStyle = document.documentElement.style;
      rootStyle.setProperty('--theme-ink-x', `${x}px`);
      rootStyle.setProperty('--theme-ink-y', `${y}px`);
      rootStyle.setProperty('--theme-ink-radius', `${radius}px`);
      try {
        const transition = document.startViewTransition(() => {
          if (!cancelled) commitNext();
        });
        const finish = () => clearInkVariables();
        void transition.finished.then(finish, finish);
      } catch {
        clearInkVariables();
        commitNext();
      }
    } else {
      commitNext();
    }

    try {
      await persistTheme(nextPreference);
    } catch (error) {
      cancelled = true;
      clearInkVariables();
      if (preferenceRef.current === nextPreference) rollback(previousPreference, previousEffective);
      throw error;
    }
  }, [persistTheme, rollback]);

  return useMemo(() => ({ preference, effectiveTheme, transition, titleMaterial, setPreference, setTransition, setTitleMaterial, toggleTheme }), [
    preference,
    effectiveTheme,
    transition,
    titleMaterial,
    setPreference,
    setTransition,
    setTitleMaterial,
    toggleTheme
  ]);
}

export function useOptionalTheme(): ThemeController | null {
  return useContext(ThemeContext);
}

export function useTheme(): ThemeController {
  const controller = useContext(ThemeContext);
  if (!controller) throw new Error('useTheme 必须在 ThemeProvider 内使用');
  return controller;
}

import type { MouseEvent as ReactMouseEvent, ReactElement } from 'react';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../theme/theme-state';
import { IconTooltipButton } from './icon-tooltip';

interface ThemeToggleProps {
  onError?: (message: string) => void;
}

/**
 * 顶栏主题切换：默认从点击位置水墨扩散；设置中可选择 Sun / Moon 图标轻切换。
 * 可访问名称、切换后的焦点与主题持久化行为保持不变。
 */
export function ThemeToggle({ onError }: ThemeToggleProps): ReactElement {
  const { effectiveTheme, toggleTheme } = useTheme();
  const nextLabel = effectiveTheme === 'light' ? '切换到深色主题' : '切换到浅色主题';
  const handleClick = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect();
    const keyboardTriggered = event.detail === 0 || (event.clientX === 0 && event.clientY === 0);
    const origin = {
      x: keyboardTriggered ? rect.left + rect.width / 2 : event.clientX,
      y: keyboardTriggered ? rect.top + rect.height / 2 : event.clientY
    };
    void toggleTheme(origin).catch(() => {
      onError?.('主题设置保存失败，请检查工作区写入权限后重试。');
    });
  };

  return (
    <IconTooltipButton
      className="theme-toggle"
      data-theme-toggle={effectiveTheme}
      label={nextLabel}
      onClick={handleClick}
    >
      <span key={effectiveTheme} className="theme-toggle-icon" data-theme-icon={effectiveTheme} aria-hidden="true">
        {effectiveTheme === 'light' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
      </span>
    </IconTooltipButton>
  );
}

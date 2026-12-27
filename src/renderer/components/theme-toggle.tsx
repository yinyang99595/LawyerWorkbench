import { type MouseEvent, type ReactElement } from 'react';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../theme/theme-state';

interface ThemeToggleProps {
  onError?: (message: string) => void;
}

/** 顶部工具栏集中式深浅色切换按钮：浅色显示太阳，深色显示月亮；点击后从点击位置扩散切换。 */
export function ThemeToggle({ onError }: ThemeToggleProps): ReactElement {
  const { effectiveTheme, toggleTheme } = useTheme();
  const nextLabel = effectiveTheme === 'light' ? '切换到深色主题' : '切换到浅色主题';

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const keyboardTriggered = event.detail === 0 || (event.clientX === 0 && event.clientY === 0);
    const x = keyboardTriggered ? rect.left + rect.width / 2 : event.clientX;
    const y = keyboardTriggered ? rect.top + rect.height / 2 : event.clientY;
    void toggleTheme({ x, y }).catch(() => {
      onError?.('主题设置保存失败，请检查工作区写入权限后重试。');
    });
  };

  return (
    <button
      type="button"
      className="theme-toggle"
      data-theme-toggle={effectiveTheme}
      aria-label={nextLabel}
      title={nextLabel}
      onClick={handleClick}
    >
      {effectiveTheme === 'light' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
    </button>
  );
}
import { type ReactElement, type ReactNode } from 'react';
import { ThemeContext, useThemeControllerState } from './theme-state';

export function ThemeProvider({ children }: { children: ReactNode }): ReactElement {
  const controller = useThemeControllerState();
  return <ThemeContext.Provider value={controller}>{children}</ThemeContext.Provider>;
}
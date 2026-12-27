import { createContext, useContext } from 'react';
import type { TocTheme, TocThemeColorKey, TocThemeColors } from './themeTypes';

export type ThemeContextValue = {
  /** Effective theme currently rendered (admin preview > user choice > league global). */
  theme: TocTheme;
  /** League-wide default theme from league_settings. */
  globalTheme: TocTheme;
  /** Admin local preview override (takes precedence while active). */
  previewTheme: TocTheme | null;
  /** Individual user's chosen theme, or null if following league default. */
  userTheme: TocTheme | null;
  /** Resolved 4 colors for the active theme (theme defaults + user custom overrides). */
  activeColors: TocThemeColors;
  /** True if the user has customized at least one of the 4 colors for the active theme. */
  hasCustomColors: boolean;
  loading: boolean;
  setUserTheme: (theme: TocTheme | null) => void;
  setUserColor: (key: TocThemeColorKey, hex: string) => void;
  resetUserColors: () => void;
  setPreviewTheme: (theme: TocTheme) => void;
  clearPreviewTheme: () => void;
  setGlobalThemeLocally: (theme: TocTheme) => void;
  refreshGlobalTheme: () => Promise<void>;
};

export const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used inside ThemeProvider');
  return context;
}

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { buildCustomColorVars, isLightHex, isValidHex, normalizeHex } from './colorUtils';
import {
  DEFAULT_THEME,
  getThemeDefinition,
  isTocTheme,
  THEME_STORAGE_KEY,
  USER_COLORS_STORAGE_KEY,
  USER_THEME_STORAGE_KEY,
  type TocCustomColorMap,
  type TocTheme,
  type TocThemeColorKey,
  type TocThemeColors,
} from './themeTypes';
import { ThemeContext, type ThemeContextValue } from './useTheme';

const FONT_LINK_ID = 'toc-theme-google-fonts';
const CUSTOM_VAR_KEYS = Object.keys(
  buildCustomColorVars({ bg: '#0D0D0D', surface: '#1A1A1A', accent: '#C62828', accent2: '#D4AF37' }),
);

function readStoredTheme(key: string): TocTheme | null {
  try {
    const raw = window.localStorage.getItem(key);
    return isTocTheme(raw) ? raw : null;
  } catch {
    return null;
  }
}

function readStoredCustomColors(): TocCustomColorMap {
  try {
    const raw = window.localStorage.getItem(USER_COLORS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Record<string, unknown>>;
    const result: TocCustomColorMap = {};
    for (const [themeKey, palette] of Object.entries(parsed)) {
      if (!isTocTheme(themeKey) || !palette || typeof palette !== 'object') continue;
      const clean: Partial<TocThemeColors> = {};
      if (isValidHex(palette.bg)) clean.bg = palette.bg.toUpperCase();
      if (isValidHex(palette.surface)) clean.surface = palette.surface.toUpperCase();
      if (isValidHex(palette.accent)) clean.accent = palette.accent.toUpperCase();
      if (isValidHex(palette.accent2)) clean.accent2 = palette.accent2.toUpperCase();
      if (Object.keys(clean).length > 0) {
        result[themeKey] = clean;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function persistCustomColors(map: TocCustomColorMap) {
  try {
    if (Object.keys(map).length === 0) {
      window.localStorage.removeItem(USER_COLORS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(USER_COLORS_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function syncThemeFonts(theme: TocTheme) {
  const def = getThemeDefinition(theme);
  const existing = document.getElementById(FONT_LINK_ID) as HTMLLinkElement | null;

  if (!def.googleFontsUrl) {
    existing?.remove();
    return;
  }

  if (existing) {
    if (existing.href !== def.googleFontsUrl) {
      existing.href = def.googleFontsUrl;
    }
    return;
  }

  const link = document.createElement('link');
  link.id = FONT_LINK_ID;
  link.rel = 'stylesheet';
  link.href = def.googleFontsUrl;
  document.head.appendChild(link);
}

function applyThemeToDocument(theme: TocTheme, customOverrides?: Partial<TocThemeColors>) {
  const root = document.documentElement;
  const def = getThemeDefinition(theme);
  root.setAttribute('data-theme', theme);
  syncThemeFonts(theme);

  const hasOverrides = Boolean(customOverrides && Object.keys(customOverrides).length > 0);
  if (hasOverrides) {
    const merged: TocThemeColors = {
      bg: normalizeHex(customOverrides?.bg ?? def.defaultColors.bg, def.defaultColors.bg),
      surface: normalizeHex(customOverrides?.surface ?? def.defaultColors.surface, def.defaultColors.surface),
      accent: normalizeHex(customOverrides?.accent ?? def.defaultColors.accent, def.defaultColors.accent),
      accent2: normalizeHex(customOverrides?.accent2 ?? def.defaultColors.accent2, def.defaultColors.accent2),
    };
    const vars = buildCustomColorVars(merged);
    for (const [prop, val] of Object.entries(vars)) {
      root.style.setProperty(prop, val);
    }
    root.setAttribute('data-theme-custom', 'true');
    root.style.colorScheme = isLightHex(merged.bg) ? 'light' : 'dark';
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    metaTheme?.setAttribute('content', merged.accent);
  } else {
    for (const prop of CUSTOM_VAR_KEYS) {
      root.style.removeProperty(prop);
    }
    root.removeAttribute('data-theme-custom');
    root.style.colorScheme = def.colorScheme;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    metaTheme?.setAttribute('content', def.defaultColors.accent);
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [globalTheme, setGlobalTheme] = useState<TocTheme>(DEFAULT_THEME);
  const [previewTheme, setPreviewThemeState] = useState<TocTheme | null>(() => readStoredTheme(THEME_STORAGE_KEY));
  const [userTheme, setUserThemeState] = useState<TocTheme | null>(() => readStoredTheme(USER_THEME_STORAGE_KEY));
  const [customColorsMap, setCustomColorsMap] = useState<TocCustomColorMap>(() => readStoredCustomColors());
  const [loading, setLoading] = useState(true);

  const theme: TocTheme = previewTheme ?? userTheme ?? globalTheme;

  const currentOverrides = customColorsMap[theme];
  const hasCustomColors = Boolean(currentOverrides && Object.keys(currentOverrides).length > 0);

  const activeColors = useMemo<TocThemeColors>(() => {
    const defaults = getThemeDefinition(theme).defaultColors;
    return {
      bg: currentOverrides?.bg ?? defaults.bg,
      surface: currentOverrides?.surface ?? defaults.surface,
      accent: currentOverrides?.accent ?? defaults.accent,
      accent2: currentOverrides?.accent2 ?? defaults.accent2,
    };
  }, [theme, currentOverrides]);

  const refreshGlobalTheme = useCallback(async () => {
    const { data, error } = await supabase
      .from('league_settings')
      .select('theme_name')
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error('[TOC theme] Failed to load league theme', error);
      setGlobalTheme(DEFAULT_THEME);
      return;
    }

    setGlobalTheme(isTocTheme(data?.theme_name) ? data.theme_name : DEFAULT_THEME);
  }, []);

  useEffect(() => {
    let mounted = true;

    // eslint-disable-next-line react-hooks/set-state-in-effect
    refreshGlobalTheme()
      .catch((error) => {
        console.error('[TOC theme] Unexpected theme load failure', error);
        setGlobalTheme(DEFAULT_THEME);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [refreshGlobalTheme]);

  useEffect(() => {
    applyThemeToDocument(theme, previewTheme ? undefined : currentOverrides);
  }, [theme, previewTheme, currentOverrides]);

  const setUserTheme = useCallback((nextTheme: TocTheme | null) => {
    setUserThemeState(nextTheme);
    try {
      if (nextTheme) {
        window.localStorage.setItem(USER_THEME_STORAGE_KEY, nextTheme);
      } else {
        window.localStorage.removeItem(USER_THEME_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const setUserColor = useCallback((key: TocThemeColorKey, hex: string) => {
    if (!isValidHex(hex)) return;
    const upper = hex.toUpperCase();
    setCustomColorsMap((prev) => {
      const next: TocCustomColorMap = {
        ...prev,
        [theme]: {
          ...prev[theme],
          [key]: upper,
        },
      };
      persistCustomColors(next);
      return next;
    });
  }, [theme]);

  const resetUserColors = useCallback(() => {
    setCustomColorsMap((prev) => {
      if (!prev[theme]) return prev;
      const next: TocCustomColorMap = { ...prev };
      delete next[theme];
      persistCustomColors(next);
      return next;
    });
  }, [theme]);

  const setPreviewTheme = useCallback((nextTheme: TocTheme) => {
    setPreviewThemeState(nextTheme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const clearPreviewTheme = useCallback(() => {
    setPreviewThemeState(null);
    try {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const setGlobalThemeLocally = useCallback((nextTheme: TocTheme) => {
    setGlobalTheme(nextTheme);
  }, []);

  const value = useMemo<ThemeContextValue>(() => ({
    theme,
    globalTheme,
    previewTheme,
    userTheme,
    activeColors,
    hasCustomColors,
    loading,
    setUserTheme,
    setUserColor,
    resetUserColors,
    setPreviewTheme,
    clearPreviewTheme,
    setGlobalThemeLocally,
    refreshGlobalTheme,
  }), [
    theme,
    globalTheme,
    previewTheme,
    userTheme,
    activeColors,
    hasCustomColors,
    loading,
    setUserTheme,
    setUserColor,
    resetUserColors,
    setPreviewTheme,
    clearPreviewTheme,
    setGlobalThemeLocally,
    refreshGlobalTheme,
  ]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

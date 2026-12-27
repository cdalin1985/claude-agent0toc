import type { TocThemeColors } from './themeTypes';

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function isValidHex(value: unknown): value is string {
  return typeof value === 'string' && HEX_RE.test(value.trim());
}

export function normalizeHex(value: string, fallback: string): string {
  const trimmed = value.trim();
  return HEX_RE.test(trimmed) ? trimmed.toUpperCase() : fallback.toUpperCase();
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  return {
    r: (n >> 16) & 255,
    g: (n >> 8) & 255,
    b: n & 255,
  };
}

export function rgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function mixHex(hexA: string, hexB: string, weightB: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const w = Math.min(1, Math.max(0, weightB));
  const r = Math.round(a.r * (1 - w) + b.r * w);
  const g = Math.round(a.g * (1 - w) + b.g * w);
  const bl = Math.round(a.b * (1 - w) + b.b * w);
  return `#${[r, g, bl].map((c) => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function isLightHex(hex: string): boolean {
  return relativeLuminance(hex) > 0.42;
}

export function getReadableInk(bgHex: string): string {
  return isLightHex(bgHex) ? '#111111' : '#F4F2EE';
}

export function getMutedInk(bgHex: string): string {
  return isLightHex(bgHex) ? '#525252' : '#A1A8B3';
}

/**
 * Computes full derived CSS custom properties from a user's 4 custom colors
 * so text contrast, borders, glass surfaces, and nav stay legible regardless
 * of which colors the user picks.
 */
export function buildCustomColorVars(colors: TocThemeColors): Record<string, string> {
  const lightCanvas = isLightHex(colors.bg);
  const text = getReadableInk(colors.bg);
  const muted = getMutedInk(colors.bg);
  const onAccent = getReadableInk(colors.accent);
  const surfaceHover = lightCanvas
    ? mixHex(colors.surface, '#000000', 0.06)
    : mixHex(colors.surface, '#FFFFFF', 0.08);
  const surfaceElevated = lightCanvas
    ? mixHex(colors.surface, '#000000', 0.1)
    : mixHex(colors.surface, '#FFFFFF', 0.14);
  const border = lightCanvas ? 'rgba(17, 17, 17, 0.16)' : 'rgba(255, 255, 255, 0.12)';
  const borderStrong = rgba(colors.accent, lightCanvas ? 0.55 : 0.48);

  return {
    '--toc-theme-bg': colors.bg,
    '--toc-theme-bg-soft': mixHex(colors.bg, colors.surface, 0.45),
    '--toc-theme-card': rgba(colors.surface, lightCanvas ? 0.96 : 0.84),
    '--toc-theme-card-strong': rgba(colors.surface, 0.96),
    '--toc-theme-surface': rgba(colors.surface, lightCanvas ? 0.98 : 0.88),
    '--toc-theme-border': border,
    '--toc-theme-border-strong': borderStrong,
    '--toc-theme-text': text,
    '--toc-theme-muted': muted,
    '--toc-theme-accent': colors.accent,
    '--toc-theme-accent-2': colors.accent2,
    '--toc-theme-on-accent': onAccent,
    '--toc-theme-glow': rgba(colors.accent, 0.4),
    '--toc-theme-glow-soft': rgba(colors.accent, 0.16),
    '--toc-nav-bg': rgba(colors.bg, 0.94),
    '--toc-nav-active-bg': `linear-gradient(135deg, ${colors.accent} 0%, ${mixHex(colors.accent, colors.accent2, 0.25)} 100%)`,
    '--toc-nav-active-shadow': `0 4px 14px ${rgba(colors.accent, 0.36)}`,
    '--toc-scrollbar-thumb': rgba(colors.accent, 0.42),
    '--toc-scrollbar-thumb-hover': rgba(colors.accent2, 0.68),

    /* Wire Tailwind @theme tokens */
    '--color-bg-primary': colors.bg,
    '--color-bg-surface': colors.surface,
    '--color-bg-surface-hover': surfaceHover,
    '--color-bg-surface-elevated': surfaceElevated,
    '--color-accent-primary': colors.accent,
    '--color-accent-primary-hover': colors.accent2,
    '--color-accent-gold': colors.accent2,
    '--color-text-primary': text,
    '--color-text-secondary': muted,
    '--color-text-tertiary': lightCanvas ? '#6B7280' : '#7A8390',
    '--color-border-default': border,
    '--color-border-accent': colors.accent,
  };
}

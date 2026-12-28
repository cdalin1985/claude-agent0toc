export const TOC_THEMES = [
  'classic',
  'neon-billiards',
  'obys-grids',
  'santioni-notturno',
  'lando-track',
  'era-residence',
] as const;

export type TocTheme = (typeof TOC_THEMES)[number];

export type TocThemeColorKey = 'bg' | 'surface' | 'accent' | 'accent2';

export type TocThemeColors = Record<TocThemeColorKey, string>;

export type TocCustomColorMap = Partial<Record<TocTheme, Partial<TocThemeColors>>>;

export type TocThemeDefinition = {
  value: TocTheme;
  label: string;
  tag: string;
  description: string;
  inspiration: string;
  colorScheme: 'dark' | 'light';
  defaultColors: TocThemeColors;
  googleFontsUrl?: string;
  previewClass: string;
};

export const DEFAULT_THEME: TocTheme = 'classic';
export const THEME_STORAGE_KEY = 'toc.theme.preview';
export const USER_THEME_STORAGE_KEY = 'toc.theme.user';
export const USER_COLORS_STORAGE_KEY = 'toc.theme.user.colors';

export const TOC_COLOR_SLOTS: Array<{
  key: TocThemeColorKey;
  label: string;
  hint: string;
}> = [
  { key: 'bg', label: 'Canvas', hint: 'Main page backdrop' },
  { key: 'surface', label: 'Cards', hint: 'Panels, cards & inputs' },
  { key: 'accent', label: 'Primary', hint: 'Buttons, active nav & badges' },
  { key: 'accent2', label: 'Highlight', hint: 'Gold, secondary accents & glows' },
];

export const TOC_THEME_DEFINITIONS: TocThemeDefinition[] = [
  {
    value: 'classic',
    label: 'Classic TOC',
    tag: 'Default',
    description: 'Matte charcoal glass, crimson accents, Bebas Neue & Barlow.',
    inspiration: 'Original TOC.Monster look',
    colorScheme: 'dark',
    defaultColors: {
      bg: '#0D0D0D',
      surface: '#1E1818',
      accent: '#C62828',
      accent2: '#D4AF37',
    },
    previewClass: 'toc-theme-preview toc-theme-preview--classic',
  },
  {
    value: 'neon-billiards',
    label: 'Neon Billiards',
    tag: 'Built-in',
    description: 'Deep teal glass panels with electric lime and cyan HUD glow.',
    inspiration: 'TOC Neon Billiards mode',
    colorScheme: 'dark',
    defaultColors: {
      bg: '#021015',
      surface: '#0A212B',
      accent: '#6DFF74',
      accent2: '#45D8FF',
    },
    previewClass: 'toc-theme-preview toc-theme-preview--neon',
  },
  {
    value: 'obys-grids',
    label: 'Grids (Obys)',
    tag: 'Nov 2026',
    description: 'Swiss 0px grid boxes, hard ink borders, curtain-wipe buttons, Inter & IBM Plex Mono.',
    inspiration: 'Grids by Obys · Awwwards SOTM Nov 2026',
    colorScheme: 'light',
    defaultColors: {
      bg: '#FFFFFF',
      surface: '#F7F7F5',
      accent: '#000000',
      accent2: '#ECD06F',
    },
    googleFontsUrl:
      'https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=Inter:wght@400;500;600;700;800&display=swap',
    previewClass: 'toc-theme-preview toc-theme-preview--obys',
  },
  {
    value: 'santioni-notturno',
    label: 'Santioni Notturno',
    tag: 'Oct 2026',
    description: 'Italic editorial serif, oxblood & vermilion velvet glass, rotating halo & sheen pills.',
    inspiration: 'Santioni Spirits · Active Theory · Awwwards SOTM Oct 2026',
    colorScheme: 'dark',
    defaultColors: {
      bg: '#0D0607',
      surface: '#301315',
      accent: '#C82924',
      accent2: '#E5B97E',
    },
    googleFontsUrl:
      'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;0,700;1,500;1,600&family=DM+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;600&display=swap',
    previewClass: 'toc-theme-preview toc-theme-preview--santioni',
  },
  {
    value: 'lando-track',
    label: 'Lando Track',
    tag: 'OFF+BRAND',
    description: 'Zero gradients, topo-map canvas, Instrument Serif + Space Grotesk + Space Mono, lime spot color.',
    inspiration: 'Lando Norris · OFF+BRAND · 2026 Benchmark',
    colorScheme: 'dark',
    defaultColors: {
      bg: '#111111',
      surface: '#1A1A1A',
      accent: '#D2FF00',
      accent2: '#F5F5F0',
    },
    googleFontsUrl:
      'https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Space+Grotesk:wght@400;500;600;700&family=Space+Mono:wght@400;700&display=swap',
    previewClass: 'toc-theme-preview toc-theme-preview--lando',
  },
  {
    value: 'era-residence',
    label: 'ERA Residence',
    tag: 'Aug 2026',
    description: 'Architectural serif & Manrope, mist-blue & dusk-rose twilight glass with smooth depth.',
    inspiration: 'ERA Residence · The First The Last · Awwwards SOTM Aug 2026',
    colorScheme: 'dark',
    defaultColors: {
      bg: '#0E1318',
      surface: '#1B2530',
      accent: '#B5CEDB',
      accent2: '#F8BBCB',
    },
    googleFontsUrl:
      'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=JetBrains+Mono:wght@400;600&family=Manrope:wght@400;500;600;700&display=swap',
    previewClass: 'toc-theme-preview toc-theme-preview--era',
  },
];

export function isTocTheme(value: unknown): value is TocTheme {
  return typeof value === 'string' && TOC_THEMES.includes(value as TocTheme);
}

export function getThemeDefinition(theme: TocTheme): TocThemeDefinition {
  return TOC_THEME_DEFINITIONS.find((item) => item.value === theme) ?? TOC_THEME_DEFINITIONS[0];
}

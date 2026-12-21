import type {
  AppearanceSettings,
  FontSansOption,
  FontScaleOption,
  FontSerifOption,
  ProfileSettings,
  ThemeMode,
  ThemePreset,
} from './types';

const APPEARANCE_STORAGE_KEY = 'atlas_appearance_v1';

export const DEFAULT_PROFILE: ProfileSettings = {
  display_name: 'Worldbuilder',
  role: 'Game Master',
  bio: '',
  avatar_color: '#3b5bdb',
};

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme_mode: 'light',
  theme_preset: 'default',
  custom_accent: '',
  custom_bg: '',
  custom_surface: '',
  custom_text: '',
  font_sans: 'inter',
  font_serif: 'newsreader',
  font_scale: 'normal',
};

interface PaletteTokens {
  bg: string;
  bgElev: string;
  bgMuted: string;
  bgHover: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
}

export const THEME_PRESET_META: Record<
  ThemePreset,
  { label: string; description: string; light: PaletteTokens; dark: PaletteTokens }
> = {
  default: {
    label: 'Atlas Stone',
    description: 'Warm stone light & crisp slate dark',
    light: {
      bg: '#faf9f7',
      bgElev: '#ffffff',
      bgMuted: '#f2f0ec',
      bgHover: '#eae6df',
      border: '#e4e0d8',
      text: '#1c1917',
      textMuted: '#6b655e',
      accent: '#3b5bdb',
    },
    dark: {
      bg: '#121316',
      bgElev: '#191b20',
      bgMuted: '#21242b',
      bgHover: '#2a2e38',
      border: '#2c303a',
      text: '#eceef2',
      textMuted: '#98a0b0',
      accent: '#6c8cff',
    },
  },
  sepia: {
    label: 'Cartographer Parchment',
    description: 'Aged parchment & warm sepia ink',
    light: {
      bg: '#f5efe4',
      bgElev: '#fbf8f1',
      bgMuted: '#ece3d2',
      bgHover: '#e3d7c1',
      border: '#d8cab2',
      text: '#2c2218',
      textMuted: '#6f5f4d',
      accent: '#9a5b25',
    },
    dark: {
      bg: '#191511',
      bgElev: '#221c17',
      bgMuted: '#2b241d',
      bgHover: '#352c23',
      border: '#3d3329',
      text: '#efe6d8',
      textMuted: '#a89882',
      accent: '#d69553',
    },
  },
  forest: {
    label: 'Moss & Pine',
    description: 'Muted sage paper & deep woodland dark',
    light: {
      bg: '#f4f7f4',
      bgElev: '#fcfdfc',
      bgMuted: '#e8efe8',
      bgHover: '#dde7dd',
      border: '#d0ddd0',
      text: '#19241c',
      textMuted: '#586c5e',
      accent: '#2b7a57',
    },
    dark: {
      bg: '#111815',
      bgElev: '#17211c',
      bgMuted: '#1e2b24',
      bgHover: '#26362e',
      border: '#2c3e35',
      text: '#e7f0ea',
      textMuted: '#93aa9b',
      accent: '#52b788',
    },
  },
  midnight: {
    label: 'Ink & Cobalt',
    description: 'Cool slate paper & deep indigo night',
    light: {
      bg: '#f4f6fa',
      bgElev: '#ffffff',
      bgMuted: '#e8edf6',
      bgHover: '#dde4f0',
      border: '#d2dbe9',
      text: '#151c2c',
      textMuted: '#5c6982',
      accent: '#2563eb',
    },
    dark: {
      bg: '#0e1320',
      bgElev: '#141b2d',
      bgMuted: '#1b243b',
      bgHover: '#232f4c',
      border: '#283657',
      text: '#e6ecf8',
      textMuted: '#93a2c4',
      accent: '#60a5fa',
    },
  },
  custom: {
    label: 'Custom Theme',
    description: 'Choose your own colors',
    light: {
      bg: '#faf9f7',
      bgElev: '#ffffff',
      bgMuted: '#f2f0ec',
      bgHover: '#eae6df',
      border: '#e4e0d8',
      text: '#1c1917',
      textMuted: '#6b655e',
      accent: '#3b5bdb',
    },
    dark: {
      bg: '#121316',
      bgElev: '#191b20',
      bgMuted: '#21242b',
      bgHover: '#2a2e38',
      border: '#2c303a',
      text: '#eceef2',
      textMuted: '#98a0b0',
      accent: '#6c8cff',
    },
  },
};

export const FONT_SANS_OPTIONS: Record<FontSansOption, { label: string; stack: string }> = {
  inter: {
    label: 'Inter / Modern Sans',
    stack: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  },
  system: {
    label: 'System UI',
    stack: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  },
  humanist: {
    label: 'Humanist Sans',
    stack: "'Trebuchet MS', 'Segoe UI', Candara, Optima, sans-serif",
  },
  mono: {
    label: 'Monospace',
    stack: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  },
};

export const FONT_SERIF_OPTIONS: Record<FontSerifOption, { label: string; stack: string }> = {
  newsreader: {
    label: 'Newsreader / Georgia',
    stack: "'Newsreader', Georgia, Cambria, 'Times New Roman', serif",
  },
  garamond: {
    label: 'Classic Garamond',
    stack: "'EB Garamond', Garamond, Baskerville, 'Times New Roman', serif",
  },
  palatino: {
    label: 'Palatino / Book',
    stack: "'Palatino Linotype', 'Book Antiqua', Palatino, Georgia, serif",
  },
  sans: {
    label: 'Match UI Sans',
    stack: 'var(--font-sans)',
  },
};

export const FONT_SCALE_OPTIONS: Record<FontScaleOption, { label: string; sizeCss: string }> = {
  compact: { label: 'Compact', sizeCss: 'clamp(13px, 0.82vw, 14.5px)' },
  normal: { label: 'Default', sizeCss: 'clamp(14px, 0.88vw, 16px)' },
  comfortable: { label: 'Large', sizeCss: 'clamp(15.5px, 0.96vw, 17.5px)' },
};

function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function mixHex(a: string, b: string, weightB: number): string {
  const rgbA = hexToRgb(a);
  const rgbB = hexToRgb(b);
  if (!rgbA || !rgbB) return a;
  const w = Math.max(0, Math.min(1, weightB));
  const r = Math.round(rgbA[0] * (1 - w) + rgbB[0] * w);
  const g = Math.round(rgbA[1] * (1 - w) + rgbB[1] * w);
  const bl = Math.round(rgbA[2] * (1 - w) + rgbB[2] * w);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`;
}

function accentSoft(hex: string, mode: ThemeMode): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return mode === 'dark' ? 'rgba(108, 140, 255, 0.14)' : '#eef2ff';
  const alpha = mode === 'dark' ? 0.18 : 0.12;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

export function loadCachedAppearance(): AppearanceSettings {
  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppearanceSettings>;
      return { ...DEFAULT_APPEARANCE, ...parsed };
    }
  } catch {
    // ignore malformed storage
  }
  const legacyTheme = localStorage.getItem('atlas_theme');
  return {
    ...DEFAULT_APPEARANCE,
    theme_mode: legacyTheme === 'dark' ? 'dark' : 'light',
  };
}

export function cacheAppearance(appearance: AppearanceSettings): void {
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(appearance));
    localStorage.setItem('atlas_theme', appearance.theme_mode);
  } catch {
    // ignore storage errors
  }
}

export function applyAppearanceToDocument(appearance: AppearanceSettings): void {
  const root = document.documentElement;
  const mode: ThemeMode = appearance.theme_mode === 'dark' ? 'dark' : 'light';
  const presetKey: ThemePreset =
    appearance.theme_preset in THEME_PRESET_META ? appearance.theme_preset : 'default';
  const basePalette = THEME_PRESET_META[presetKey][mode];

  root.setAttribute('data-theme', mode);
  root.setAttribute('data-theme-preset', presetKey);

  let bg = basePalette.bg;
  let bgElev = basePalette.bgElev;
  let bgMuted = basePalette.bgMuted;
  let bgHover = basePalette.bgHover;
  let border = basePalette.border;
  let text = basePalette.text;
  let textMuted = basePalette.textMuted;

  if (presetKey === 'custom') {
    if (hexToRgb(appearance.custom_bg)) bg = appearance.custom_bg;
    if (hexToRgb(appearance.custom_surface)) bgElev = appearance.custom_surface;
    if (hexToRgb(appearance.custom_text)) text = appearance.custom_text;
    const mixTarget = mode === 'dark' ? '#ffffff' : '#000000';
    bgMuted = mixHex(bg, text, mode === 'dark' ? 0.08 : 0.05);
    bgHover = mixHex(bgElev, mixTarget, mode === 'dark' ? 0.09 : 0.06);
    border = mixHex(bgElev, text, mode === 'dark' ? 0.16 : 0.13);
    textMuted = mixHex(text, bg, 0.42);
  }

  const presetMeta = THEME_PRESET_META[presetKey];
  const rawCustomAccent = (appearance.custom_accent || '').trim().toLowerCase();
  const matchesPresetDefault =
    presetKey !== 'custom' &&
    (rawCustomAccent === '' ||
      rawCustomAccent === presetMeta.light.accent.toLowerCase() ||
      rawCustomAccent === presetMeta.dark.accent.toLowerCase());

  const accent =
    !matchesPresetDefault && hexToRgb(appearance.custom_accent)
      ? appearance.custom_accent
      : basePalette.accent;

  root.style.setProperty('--bg', bg);
  root.style.setProperty('--bg-elev', bgElev);
  root.style.setProperty('--bg-muted', bgMuted);
  root.style.setProperty('--bg-hover', bgHover);
  root.style.setProperty('--border', border);
  root.style.setProperty('--text', text);
  root.style.setProperty('--text-muted', textMuted);
  root.style.setProperty('--accent', accent);
  root.style.setProperty('--accent-soft', accentSoft(accent, mode));

  const sansOpt = FONT_SANS_OPTIONS[appearance.font_sans] || FONT_SANS_OPTIONS.inter;
  const serifOpt = FONT_SERIF_OPTIONS[appearance.font_serif] || FONT_SERIF_OPTIONS.newsreader;
  const scaleOpt = FONT_SCALE_OPTIONS[appearance.font_scale] || FONT_SCALE_OPTIONS.normal;

  root.style.setProperty('--font-sans', sansOpt.stack);
  root.style.setProperty('--font-serif', serifOpt.stack);
  root.style.setProperty('--base-font-size', scaleOpt.sizeCss);

  // Sync PWA / mobile browser status-bar chrome color with active theme surface
  const themeColorMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeColorMeta) {
    themeColorMeta.content = bgElev;
  }
  const appleBarMeta = document.querySelector<HTMLMetaElement>(
    'meta[name="apple-mobile-web-app-status-bar-style"]'
  );
  if (appleBarMeta) {
    appleBarMeta.content = mode === 'dark' ? 'black-translucent' : 'default';
  }
}

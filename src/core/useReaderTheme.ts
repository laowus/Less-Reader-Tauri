import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { readerStyle, setReaderStyle } from "./useReader";
import { hexToRgba, colorLuminance } from "./color";

export interface ThemeItem {
  id: string;
  label: string;
  value: string;
  fg: string;
  darkBg: string;
  darkFg: string;
  primary: string;
  darkPrimary: string;
  custom?: boolean;
}

const BACKGROUNDS: ThemeItem[] = [
  { id: "default", label: "默认", value: "#ffffff", fg: "#171717", darkBg: "#222222", darkFg: "#e0e0e0", primary: "#0066cc", darkPrimary: "#77bbee" },
  { id: "gray", label: "素雅", value: "#e0e0e0", fg: "#222222", darkBg: "#444444", darkFg: "#c6c6c6", primary: "#4488cc", darkPrimary: "#88ccee" },
  { id: "sepia", label: "旧韵", value: "#f1e8d0", fg: "#5b4636", darkBg: "#342e25", darkFg: "#ffd595", primary: "#008b8b", darkPrimary: "#48d1cc" },
  { id: "grass", label: "青草", value: "#d7dbbd", fg: "#232c16", darkBg: "#333627", darkFg: "#d8deba", primary: "#177b4d", darkPrimary: "#a6d608" },
  { id: "cherry", label: "樱粉", value: "#f0d1d5", fg: "#4e1609", darkBg: "#462f32", darkFg: "#e5c4c8", primary: "#de3838", darkPrimary: "#ff646e" },
  { id: "sky", label: "天青", value: "#cedef5", fg: "#262d48", darkBg: "#282e47", darkFg: "#babee1", primary: "#2d53e5", darkPrimary: "#ff646e" },
  { id: "solarized", label: "日光", value: "#fdf6e3", fg: "#586e75", darkBg: "#002b36", darkFg: "#93a1a1", primary: "#268bd2", darkPrimary: "#268bd2" },
  { id: "gruvbox", label: "暖橘", value: "#fbf1c7", fg: "#3c3836", darkBg: "#282828", darkFg: "#ebdbb2", primary: "#076678", darkPrimary: "#83a598" },
  { id: "nord", label: "极光", value: "#eceff4", fg: "#2e3440", darkBg: "#2e3440", darkFg: "#d8dee9", primary: "#5e81ac", darkPrimary: "#88c0d0" },
  { id: "contrast", label: "对比", value: "#ffffff", fg: "#000000", darkBg: "#000000", darkFg: "#ffffff", primary: "#4488cc", darkPrimary: "#88ccee" },
  { id: "sunset", label: "日落", value: "#fff7f0", fg: "#423126", darkBg: "#3c2b25", darkFg: "#f6e1d7", primary: "#fe6b64", darkPrimary: "#ff9c94" },
];

const CUSTOM_THEME_KEY = "hreader:custom-theme";

interface CustomTheme {
  name: string;
  value: string;
  fg: string;
  darkBg: string;
  darkFg: string;
  primary: string;
  darkPrimary: string;
}

function readCustomTheme(): CustomTheme | null {
  try {
    const raw = localStorage.getItem(CUSTOM_THEME_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<CustomTheme>;
    if (!p.value || !p.fg) return null;
    return {
      name: p.name || "自定义",
      value: p.value,
      fg: p.fg,
      darkBg: p.darkBg || "#222222",
      darkFg: p.darkFg || "#e0e0e0",
      primary: p.primary || "#0066cc",
      darkPrimary: p.darkPrimary || "#77bbee",
    };
  } catch {
    return null;
  }
}

export function useReaderTheme() {
  const customTheme = ref<CustomTheme | null>(readCustomTheme());

  const allThemes = computed<ThemeItem[]>(() => {
    const base = BACKGROUNDS.slice();
    const c = customTheme.value;
    if (c) {
      base.push({
        id: "custom",
        label: c.name,
        value: c.value,
        fg: c.fg,
        darkBg: c.darkBg,
        darkFg: c.darkFg,
        primary: c.primary,
        darkPrimary: c.darkPrimary,
        custom: true,
      });
    }
    return base;
  });

  const customEditorOpen = ref(false);
  const customDraft = ref({
    name: "自定义",
    value: "#fbfaf6",
    fg: "#2b2b2b",
    darkBg: "#222222",
    darkFg: "#e0e0e0",
  });

  function applyBackground(item: ThemeItem) {
    setReaderStyle(themeForMode(item));
  }

  function openCustomEditor() {
    const cur = customTheme.value;
    customDraft.value = {
      name: cur?.name ?? "自定义",
      value: cur?.value ?? readerStyle.value.background,
      fg: cur?.fg ?? readerStyle.value.fontColor,
      darkBg: cur?.darkBg ?? "#222222",
      darkFg: cur?.darkFg ?? "#e0e0e0",
    };
    customEditorOpen.value = true;
  }

  function saveCustomTheme() {
    const d = customDraft.value;
    const theme: CustomTheme = {
      name: d.name.trim() || "自定义",
      value: d.value,
      fg: d.fg,
      darkBg: d.darkBg,
      darkFg: d.darkFg,
      primary: customTheme.value?.primary ?? "#0066cc",
      darkPrimary: customTheme.value?.darkPrimary ?? "#77bbee",
    };
    customTheme.value = theme;
    localStorage.setItem(CUSTOM_THEME_KEY, JSON.stringify(theme));
    customEditorOpen.value = false;
    const item = allThemes.value.find((t) => t.id === "custom");
    if (item) applyBackground(item);
  }

  function removeCustomTheme() {
    customTheme.value = null;
    localStorage.removeItem(CUSTOM_THEME_KEY);
    customEditorOpen.value = false;
  }

  const systemPrefersDark = ref(false);
  let systemDarkQuery: MediaQueryList | null = null;

  function syncSystemPrefersDark() {
    systemPrefersDark.value = !!systemDarkQuery?.matches;
  }

  onMounted(() => {
    systemDarkQuery = window.matchMedia("(prefers-color-scheme: dark)");
    syncSystemPrefersDark();
    systemDarkQuery.addEventListener("change", syncSystemPrefersDark);
  });

  onBeforeUnmount(() => {
    systemDarkQuery?.removeEventListener("change", syncSystemPrefersDark);
  });

  const resolvedDark = computed(() => {
    const mode = readerStyle.value.themeMode;
    if (mode === "dark") return true;
    if (mode === "light") return false;
    return systemPrefersDark.value;
  });

  const activeTheme = computed(() => {
    const bg = readerStyle.value.background.toLowerCase();
    return allThemes.value.find((b) => b.value.toLowerCase() === bg || b.darkBg.toLowerCase() === bg);
  });

  const themeForMode = (item: ThemeItem) =>
    resolvedDark.value ? { background: item.darkBg, fontColor: item.darkFg } : { background: item.value, fontColor: item.fg };

  const accentForMode = (item?: ThemeItem) => (resolvedDark.value ? item?.darkPrimary : item?.primary);

  function setThemeMode(mode: "light" | "dark" | "system") {
    const cur = activeTheme.value ?? allThemes.value[0];
    const next = mode === "dark" || (mode === "system" && systemPrefersDark.value);
    const colors = next ? { background: cur.darkBg, fontColor: cur.darkFg } : { background: cur.value, fontColor: cur.fg };
    setReaderStyle({ themeMode: mode, ...colors });
  }

  function isThemeActive(item: ThemeItem) {
    return activeTheme.value?.id === item.id;
  }

  const uiDark = computed(() => colorLuminance(readerStyle.value.background) < 0.45);

  const themeVars = computed(() => {
    const bg = readerStyle.value.background;
    const bgDark = colorLuminance(bg) < 0.45;
    const dark = bgDark;
    const accent = accentForMode(activeTheme.value) ?? (dark ? "#a9c8ff" : "#2f6feb");
    return {
      "--ui-bg": bg,
      "--ui-fg": dark ? "#e6e6e4" : "#3a3a3a",
      "--ui-fg-strong": dark ? "#f5f5f3" : "#1e1e1e",
      "--ui-fg-muted": dark ? "rgba(230, 230, 228, 0.66)" : "rgba(58, 58, 58, 0.6)",
      "--ui-hover": dark ? "rgba(255, 255, 255, 0.12)" : hexToRgba(activeTheme.value?.fg ?? "#000000", 0.07),
      "--ui-active-bg": hexToRgba(accent, dark ? 0.22 : 0.13),
      "--ui-active-border": hexToRgba(accent, dark ? 0.55 : 0.45),
      "--ui-active-fg": accent,
      "--ui-panel": dark ? hexToRgba("#14161a", 0.9) : hexToRgba(bg, 0.92),
      "--ui-panel-fg": dark ? "#e8e8e6" : "#2b2b2b",
      "--ui-border": dark ? "rgba(255, 255, 255, 0.14)" : hexToRgba("#000000", 0.12),
      "--ui-input-bg": dark ? "rgba(255, 255, 255, 0.08)" : hexToRgba("#ffffff", 0.72),
      "--ui-sep": dark ? "rgba(255, 255, 255, 0.16)" : hexToRgba("#000000", 0.1),
      "--ui-shadow": hexToRgba(bg, dark ? 0.5 : 0.16),
      "--ui-pill": hexToRgba(bg, 0.85),
    } as Record<string, string>;
  });

  const viewerBackground = computed(() => readerStyle.value.background);

  return {
    allThemes,
    customTheme,
    customEditorOpen,
    customDraft,
    resolvedDark,
    activeTheme,
    uiDark,
    themeVars,
    viewerBackground,
    applyBackground,
    setThemeMode,
    isThemeActive,
    openCustomEditor,
    saveCustomTheme,
    removeCustomTheme,
  };
}
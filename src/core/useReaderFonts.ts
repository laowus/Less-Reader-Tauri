import { computed, ref } from "vue";
import { READER_FONT_FAMILIES } from "./reader";
import { loadSystemFonts, type SystemFontEntry } from "./fonts";
import { readerStyle, setReaderStyle } from "./useReader";

const BASE_FONTS: { label: string; value: string; desc: string }[] = [
  { label: "系统默认", value: `"${READER_FONT_FAMILIES.sans}", "Segoe UI", "Microsoft YaHei", sans-serif`, desc: "Aa" },
  { label: "衬线", value: `"${READER_FONT_FAMILIES.serif}", Georgia, "Songti SC", "SimSun", serif`, desc: "Aa" },
  { label: "宋体", value: `"${READER_FONT_FAMILIES.songti}", "SimSun", "Songti SC", serif`, desc: "宋" },
  { label: "黑体", value: `"${READER_FONT_FAMILIES.heiti}", "Microsoft YaHei", "PingFang SC", sans-serif`, desc: "黑" },
  { label: "楷体", value: `"${READER_FONT_FAMILIES.kaiti}", "KaiTi", "STKaiti", serif`, desc: "楷" },
  { label: "等宽", value: `"${READER_FONT_FAMILIES.mono}", "Consolas", "Menlo", monospace`, desc: "等" },
];

const FONT_SIZES = [80, 90, 100, 115, 130, 150, 175, 200];
const LINE_HEIGHTS = [
  { label: "紧凑", value: 1.4 },
  { label: "标准", value: 1.7 },
  { label: "宽松", value: 2 },
];
const LETTER_SPACINGS = [
  { label: "标准", value: 0 },
  { label: "微宽", value: 0.5 },
  { label: "较宽", value: 1 },
  { label: "宽松", value: 1.8 },
];
const PARA_SPACINGS = [
  { label: "紧凑", value: 0.2 },
  { label: "标准", value: 0.6 },
  { label: "宽松", value: 1 },
];
const INDENTS = [
  { label: "无缩进", value: 0 },
  { label: "1 字", value: 1 },
  { label: "2 字", value: 2 },
];
const COLUMNS = [
  { label: "单列", value: 1 },
  { label: "双列", value: 2 },
];
const MARGIN_VERTICAL = [
  { label: "紧凑", value: 24 },
  { label: "适中", value: 48 },
  { label: "宽松", value: 72 },
  { label: "很宽", value: 96 },
];
const MARGIN_HORIZONTAL = [
  { label: "紧凑", value: 20 },
  { label: "适中", value: 40 },
  { label: "宽松", value: 64 },
  { label: "很宽", value: 88 },
];

export function useReaderFonts() {
  const systemFonts = ref<SystemFontEntry[]>([]);
  const fontsLoading = ref(false);

  const currentFontValue = computed(() => {
    const cur = readerStyle.value.fontFamily;
    const inBase = BASE_FONTS.some((f) => f.value === cur);
    if (inBase) return cur;
    const hit = systemFonts.value.find((f) => f.value === cur);
    return hit ? hit.value : cur;
  });

  const currentFontLabel = computed(() => {
    const cur = readerStyle.value.fontFamily;
    const base = BASE_FONTS.find((f) => f.value === cur);
    if (base) return base.label;
    const sys = systemFonts.value.find((f) => f.value === cur);
    return sys ? sys.label : "选择字体";
  });

  function onFontSelectChange(e: Event) {
    const v = (e.target as HTMLSelectElement).value;
    if (!v) return;
    setReaderStyle({ fontFamily: v });
  }

  async function refreshSystemFonts() {
    fontsLoading.value = true;
    try {
      systemFonts.value = await loadSystemFonts();
    } finally {
      fontsLoading.value = false;
    }
  }

  function applyFontSize(percent: number) {
    setReaderStyle({ fontSize: percent });
  }

  function stepFontSize(dir: number) {
    const cur = readerStyle.value.fontSize;
    const exact = FONT_SIZES.indexOf(cur);
    let next: number;
    if (exact >= 0) {
      next = FONT_SIZES[Math.min(FONT_SIZES.length - 1, Math.max(0, exact + dir))];
    } else {
      const lower = FONT_SIZES.filter((v) => v < cur);
      const upper = FONT_SIZES.filter((v) => v > cur);
      next = dir > 0 ? (upper[0] ?? FONT_SIZES[FONT_SIZES.length - 1]) : (lower[lower.length - 1] ?? FONT_SIZES[0]);
    }
    applyFontSize(next);
  }

  return {
    BASE_FONTS,
    FONT_SIZES,
    LINE_HEIGHTS,
    LETTER_SPACINGS,
    PARA_SPACINGS,
    INDENTS,
    COLUMNS,
    MARGIN_VERTICAL,
    MARGIN_HORIZONTAL,
    systemFonts,
    fontsLoading,
    currentFontValue,
    currentFontLabel,
    onFontSelectChange,
    refreshSystemFonts,
    applyFontSize,
    stepFontSize,
  };
}
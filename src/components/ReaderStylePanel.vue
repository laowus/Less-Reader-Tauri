<script setup lang="ts">
import { useReaderTheme } from '../core/useReaderTheme'
import { useReaderFonts } from '../core/useReaderFonts'
import { pdfMode, readerStyle, setReaderStyle, resetReaderStyle } from '../core/useReader'

defineProps<{
  styleTab: 'theme' | 'layout'
}>()

const emit = defineEmits<{
  (e: 'update:styleTab', value: 'theme' | 'layout'): void
}>()

const {
  allThemes,
  customTheme,
  customEditorOpen,
  customDraft,
  resolvedDark,
  applyBackground,
  setThemeMode,
  isThemeActive,
  openCustomEditor,
  saveCustomTheme,
  removeCustomTheme,
} = useReaderTheme()

const {
  BASE_FONTS,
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
  stepFontSize,
} = useReaderFonts()

function setTab(tab: 'theme' | 'layout') {
  emit('update:styleTab', tab)
}
</script>

<template>
  <div class="style-panel" @click.stop>
    <div class="sp-head">
      <div class="sp-tabs">
        <button class="sp-tab" :class="{ active: styleTab === 'theme' }" @click="setTab('theme')">主题</button>
        <button class="sp-tab" :class="{ active: styleTab === 'layout' }" @click="setTab('layout')">排版</button>
      </div>
      <button class="sp-reset" title="恢复默认" @click="resetReaderStyle()">恢复默认</button>
    </div>

    <div v-if="styleTab === 'theme'" class="sp-body">
      <div class="sp-row">
        <span class="sp-label">模式</span>
        <div class="sp-seg">
          <button class="sp-seg-btn" :class="{ active: readerStyle.themeMode === 'light' }" @click="setThemeMode('light')">白天</button>
          <button class="sp-seg-btn" :class="{ active: readerStyle.themeMode === 'dark' }" @click="setThemeMode('dark')">夜间</button>
          <button class="sp-seg-btn" :class="{ active: readerStyle.themeMode === 'system' }" @click="setThemeMode('system')">跟随</button>
        </div>
      </div>

      <div class="sp-row sp-row-themes">
        <span class="sp-label">主题</span>
        <div class="sp-themes">
          <button v-for="b in allThemes" :key="b.id" class="sp-theme-card" :class="{ active: isThemeActive(b) }" :style="{ background: resolvedDark ? b.darkBg : b.value, color: resolvedDark ? b.darkFg : b.fg }" @click="applyBackground(b)">
            <span class="sp-theme-aa">Aa</span>
            <span class="sp-theme-name">{{ b.label }}</span>
          </button>
          <button class="sp-theme-card sp-theme-add" @click="openCustomEditor">
            <span class="sp-theme-plus">＋</span>
            <span class="sp-theme-name">自定义</span>
          </button>
        </div>
      </div>

      <div v-if="customEditorOpen" class="sp-custom" @click.stop>
        <div class="sp-custom-head">
          <span>自定义主题</span>
          <button class="sp-custom-close" @click="customEditorOpen = false">×</button>
        </div>
        <label class="sp-custom-row">
          <span>名称</span>
          <input v-model="customDraft.name" class="sp-custom-input" maxlength="8" />
        </label>
        <label class="sp-custom-row">
          <span>白天背景</span>
          <input v-model="customDraft.value" type="color" class="sp-custom-color" />
        </label>
        <label class="sp-custom-row">
          <span>白天文字</span>
          <input v-model="customDraft.fg" type="color" class="sp-custom-color" />
        </label>
        <label class="sp-custom-row">
          <span>夜间背景</span>
          <input v-model="customDraft.darkBg" type="color" class="sp-custom-color" />
        </label>
        <label class="sp-custom-row">
          <span>夜间文字</span>
          <input v-model="customDraft.darkFg" type="color" class="sp-custom-color" />
        </label>
        <div class="sp-custom-actions">
          <button v-if="customTheme" class="sp-custom-btn danger" @click="removeCustomTheme">删除</button>
          <button class="sp-custom-btn" @click="customEditorOpen = false">取消</button>
          <button class="sp-custom-btn primary" @click="saveCustomTheme">保存</button>
        </div>
      </div>
    </div>

    <div v-else-if="pdfMode" class="sp-body">
      <p class="sp-pdf-hint">PDF 为固定版式文档，字体、字号、分栏等排版设置不可用；可在「主题」中切换背景色。</p>
    </div>
    <div v-else class="sp-body">
      <div class="sp-row sp-row-fonts">
        <span class="sp-label">字体</span>
        <select class="sp-select" :value="currentFontValue" :disabled="fontsLoading" @change="onFontSelectChange">
          <option value="" disabled>{{ fontsLoading ? '读取中…' : currentFontLabel }}</option>
          <optgroup label="常用">
            <option v-for="f in BASE_FONTS" :key="f.label" :value="f.value">{{ f.label }}</option>
          </optgroup>
          <optgroup v-if="!fontsLoading && !systemFonts.length" label="系统字体">
            <option value="" disabled>未检测到可用系统字体</option>
          </optgroup>
          <optgroup v-else label="系统字体">
            <option v-for="f in systemFonts" :key="f.value" :value="f.value">{{ f.label }}</option>
          </optgroup>
        </select>
      </div>
      <div class="sp-row">
        <span class="sp-label">字号</span>
        <div class="sp-seg">
          <button class="sp-step" title="缩小字号" @click="stepFontSize(-1)">A−</button>
          <span class="sp-value">{{ readerStyle.fontSize }}%</span>
          <button class="sp-step" title="放大字号" @click="stepFontSize(1)">A+</button>
        </div>
      </div>

      <div class="sp-row">
        <span class="sp-label">行距</span>
        <div class="sp-seg">
          <button v-for="lh in LINE_HEIGHTS" :key="lh.value" class="sp-seg-btn" :class="{ active: Math.abs(readerStyle.lineHeight - lh.value) < 0.01 }" @click="setReaderStyle({ lineHeight: lh.value })">{{ lh.label }}</button>
        </div>
      </div>

      <div class="sp-row">
        <span class="sp-label">字重</span>
        <div class="sp-seg">
          <button class="sp-seg-btn" :class="{ active: readerStyle.fontWeight <= 400 }" @click="setReaderStyle({ fontWeight: 400 })">常规</button>
          <button class="sp-seg-btn" :class="{ active: readerStyle.fontWeight >= 500 }" @click="setReaderStyle({ fontWeight: 500 })">粗体</button>
        </div>
      </div>

      <div class="sp-row">
        <span class="sp-label">字间距</span>
        <div class="sp-seg">
          <button v-for="ls in LETTER_SPACINGS" :key="ls.value" class="sp-seg-btn sp-seg-sm" :class="{ active: Math.abs(readerStyle.letterSpacing - ls.value) < 0.01 }" @click="setReaderStyle({ letterSpacing: ls.value })">{{ ls.label }}</button>
        </div>
      </div>

      <div class="sp-row">
        <span class="sp-label">段间距</span>
        <div class="sp-seg">
          <button v-for="ps in PARA_SPACINGS" :key="ps.value" class="sp-seg-btn" :class="{ active: Math.abs(readerStyle.paragraphSpacing - ps.value) < 0.01 }" @click="setReaderStyle({ paragraphSpacing: ps.value })">{{ ps.label }}</button>
        </div>
      </div>

      <div class="sp-row">
        <span class="sp-label">缩进</span>
        <div class="sp-seg">
          <button v-for="ind in INDENTS" :key="ind.value" class="sp-seg-btn" :class="{ active: readerStyle.textIndent === ind.value }" @click="setReaderStyle({ textIndent: ind.value })">{{ ind.label }}</button>
        </div>
      </div>

      <div class="sp-row">
        <span class="sp-label">分栏</span>
        <div class="sp-seg">
          <button v-for="c in COLUMNS" :key="c.value" class="sp-seg-btn" :class="{ active: readerStyle.columns === c.value }" @click="setReaderStyle({ columns: c.value })">{{ c.label }}</button>
        </div>
      </div>

      <div class="sp-row">
        <span class="sp-label">上下边距</span>
        <div class="sp-seg">
          <button v-for="m in MARGIN_VERTICAL" :key="m.value" class="sp-seg-btn" :class="{ active: readerStyle.marginTop === m.value }" @click="setReaderStyle({ marginTop: m.value })">{{ m.label }}</button>
        </div>
      </div>

      <div class="sp-row">
        <span class="sp-label">左右边距</span>
        <div class="sp-seg">
          <button v-for="m in MARGIN_HORIZONTAL" :key="m.value" class="sp-seg-btn" :class="{ active: readerStyle.marginLeft === m.value }" @click="setReaderStyle({ marginLeft: m.value })">{{ m.label }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.style-panel {
  position: absolute;
  top: 58px;
  left: 12px;
  z-index: 890;
  width: 316px;
  max-height: calc(100vh - 82px);
  overflow-y: auto;
  box-sizing: border-box;
  padding: 12px 14px 14px;
  border-radius: 14px;
  background: var(--ui-panel, rgba(250, 250, 248, 0.97));
  backdrop-filter: blur(12px);
  box-shadow:
    0 8px 28px var(--ui-shadow, rgba(0, 0, 0, 0.16)),
    0 1px 2px rgba(0, 0, 0, 0.08);
  display: flex;
  flex-direction: column;
  gap: 10px;
  user-select: none;
  transition: background 0.2s ease;
}
.sp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.sp-tabs {
  display: flex;
  gap: 4px;
  padding: 3px;
  border-radius: 9px;
  background: var(--ui-hover, rgba(0, 0, 0, 0.05));
}
.sp-tab {
  padding: 4px 14px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ui-fg-muted, #6b675d);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.sp-tab:hover {
  color: var(--ui-fg, #3a3a3a);
}
.sp-tab.active {
  background: var(--ui-active-bg, #e7effd);
  color: var(--ui-active-fg, #2f6feb);
}
.sp-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.sp-pdf-hint {
  margin: 4px 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--ui-fg-muted, #6b675d);
}
.sp-reset {
  padding: 3px 9px;
  border: 1px solid var(--ui-border, #dcdad2);
  border-radius: 7px;
  background: transparent;
  color: var(--ui-fg-muted, #6b675d);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.sp-reset:hover {
  background: var(--ui-hover, #f0eee8);
  color: var(--ui-fg, #3a3a3a);
}
.sp-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.sp-label {
  flex: 0 0 40px;
  font-size: 13px;
  font-weight: 700;
  color: var(--ui-fg-muted, #5a564c);
}
.sp-step {
  width: 44px;
  height: 32px;
  border: 1px solid var(--ui-border, #dcdad2);
  border-radius: 8px;
  background: var(--ui-input-bg, #fff);
  color: var(--ui-panel-fg, #2b2b2b);
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  transition: background 0.15s ease;
}
.sp-step:hover {
  background: var(--ui-hover, #f1f0ec);
}
.sp-value {
  flex: 1;
  text-align: center;
  font-size: 14px;
  font-weight: 700;
  color: var(--ui-panel-fg, #2b2b2b);
  font-variant-numeric: tabular-nums;
}
.sp-seg {
  flex: 1;
  display: flex;
  gap: 4px;
}
.sp-seg-btn {
  flex: 1;
  height: 32px;
  border: 1px solid var(--ui-border, #dcdad2);
  border-radius: 8px;
  background: var(--ui-input-bg, #fff);
  color: var(--ui-fg, #3a3a3a);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background 0.15s ease,
    color 0.15s ease,
    border-color 0.15s ease;
}
.sp-seg-btn:hover {
  background: var(--ui-hover, #f1f0ec);
}
.sp-seg-btn.active {
  border-color: var(--ui-active-border, #2f6feb);
  background: var(--ui-active-bg, #e7effd);
  color: var(--ui-active-fg, #2f6feb);
}
.sp-seg-sm {
  padding: 0 2px;
  font-size: 12px;
  font-weight: 600;
}
.sp-row-fonts {
  align-items: center;
}
.sp-select {
  flex: 1;
  min-width: 0;
  height: 34px;
  padding: 0 28px 0 10px;
  border: 1px solid var(--ui-border, #dcdad2);
  border-radius: 8px;
  background: var(--ui-input-bg, #fff);
  color: var(--ui-fg, #3a3a3a);
  font-size: 13px;
  appearance: none;
  background-image: linear-gradient(45deg, transparent 50%, var(--ui-fg-muted, #999) 50%), linear-gradient(135deg, var(--ui-fg-muted, #999) 50%, transparent 50%);
  background-position:
    calc(100% - 16px) 50%,
    calc(100% - 11px) 50%;
  background-size:
    5px 5px,
    5px 5px;
  background-repeat: no-repeat;
  cursor: pointer;
}
.sp-select:focus {
  outline: none;
  border-color: var(--ui-active-border, #2f6feb);
}
.sp-select:disabled {
  opacity: 0.65;
  cursor: default;
}
.sp-row-themes {
  align-items: flex-start;
}
.sp-themes {
  flex: 1;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}
.sp-theme-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 62px;
  padding: 0;
  border: 1px solid rgba(0, 0, 0, 0.1);
  border-radius: 10px;
  cursor: pointer;
  transition:
    transform 0.12s ease,
    box-shadow 0.12s ease;
}
.sp-theme-card:hover {
  transform: translateY(-1px);
}
.sp-theme-card.active {
  box-shadow:
    0 0 0 2px var(--ui-panel, #fff),
    0 0 0 4px var(--ui-active-fg, #2f6feb);
}
.sp-theme-add {
  border-style: dashed;
  border-color: var(--ui-border, #dcdad2);
  background: transparent;
  color: var(--ui-fg-muted, #6b675d);
}
.sp-theme-add:hover {
  border-color: var(--ui-active-fg, #2f6feb);
  color: var(--ui-active-fg, #2f6feb);
}
.sp-theme-plus {
  font-size: 20px;
  line-height: 1;
}
.sp-custom {
  padding: 10px;
  border: 1px solid var(--ui-border, #dcdad2);
  border-radius: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sp-custom-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 700;
  color: var(--ui-panel-fg, #2b2b2b);
}
.sp-custom-close {
  border: none;
  background: transparent;
  color: var(--ui-fg-muted, #6b675d);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.sp-custom-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
  color: var(--ui-fg-muted, #6b675d);
}
.sp-custom-input {
  width: 116px;
  padding: 4px 8px;
  box-sizing: border-box;
  border: 1px solid var(--ui-border, #dcdad2);
  border-radius: 7px;
  background: var(--ui-input-bg, #fff);
  color: var(--ui-fg, #3a3a3a);
  font-size: 12px;
  text-align: right;
  outline: none;
}
.sp-custom-color {
  width: 116px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--ui-border, #dcdad2);
  border-radius: 7px;
  background: transparent;
  cursor: pointer;
}
.sp-custom-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 2px;
}
.sp-custom-btn {
  padding: 4px 12px;
  border: 1px solid var(--ui-border, #dcdad2);
  border-radius: 7px;
  background: transparent;
  color: var(--ui-fg, #3a3a3a);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.sp-custom-btn:hover {
  background: var(--ui-hover, rgba(0, 0, 0, 0.05));
}
.sp-custom-btn.primary {
  border-color: var(--ui-active-fg, #2f6feb);
  background: var(--ui-active-fg, #2f6feb);
  color: #fff;
}
.sp-custom-btn.danger {
  margin-right: auto;
  border-color: #d9534f;
  color: #d9534f;
}
.sp-custom-btn.danger:hover {
  background: rgba(217, 83, 79, 0.1);
}
.sp-theme-aa {
  font-size: 17px;
  font-weight: 600;
  line-height: 1;
}
.sp-theme-name {
  font-size: 11px;
  line-height: 1;
  opacity: 0.85;
}
</style>
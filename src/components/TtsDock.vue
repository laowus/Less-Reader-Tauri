<script setup lang="ts">
import { ref } from 'vue'
import { Pause, Play, Settings, SkipBack, SkipForward, Square, TriangleAlert } from 'lucide-vue-next'
import type { TtsVoice } from '../core/useTts'

const props = defineProps<{
  readerReady: boolean
  panelOpen: boolean
  voiceOpen: boolean
  errorOpen: boolean
  rateIndex: number
  voiceLabel: string
  voices: TtsVoice[]
  voice: string
  speaking: boolean
  playing: boolean
  error: string
  currentText: string
  progress: { done: number; total: number; section: number }
  showFab: boolean
}>()

const emit = defineEmits<{
  (e: 'update:voiceOpen', value: boolean): void
  (e: 'update:errorOpen', value: boolean): void
  (e: 'update:panelOpen', value: boolean): void
  (e: 'rate-input', value: Event): void
  (e: 'voice-click', value: string): void
  (e: 'speak-from-block', dir: 1 | -1): void
  (e: 'start'): void
  (e: 'pause'): void
  (e: 'stop'): void
}>()

const fabHover = ref(false)
const settingsOpen = ref(false)

function toggleSettings() {
  settingsOpen.value = !settingsOpen.value
  if (!settingsOpen.value && props.voiceOpen) emit('update:voiceOpen', false)
}
</script>

<template>
  <transition name="tts-slide">
    <div v-if="panelOpen && readerReady" class="tts-dock">
      <div class="tts-bar tts-bar-controls" :class="{ speaking: playing }">
        <button class="tts-ctl" title="朗读上一句" aria-label="朗读上一句" @click="emit('speak-from-block', -1)">
          <SkipBack :size="15" />
        </button>
        <button class="tts-play" :class="{ playing }" :title="playing ? '暂停朗读' : '继续朗读'" :aria-label="playing ? '暂停朗读' : '继续朗读'" @click="speaking ? emit('pause') : emit('start')">
          <Pause v-if="speaking" :size="15" />
          <Play v-else :size="15" />
        </button>
        <button class="tts-ctl" title="朗读下一句" aria-label="朗读下一句" @click="emit('speak-from-block', 1)">
          <SkipForward :size="15" />
        </button>
        <button class="tts-ctl" title="停止朗读" aria-label="停止朗读" @click="emit('stop')">
          <Square :size="13" />
        </button>
        <button class="tts-ctl tts-settings" :class="{ active: settingsOpen }" :title="`朗读设置（声音：${voiceLabel}）`" aria-label="朗读设置" @click.stop="toggleSettings">
          <Settings :size="14" />
        </button>
        <button v-if="error" class="tts-error-btn" title="查看提示" @click.stop="emit('update:errorOpen', !errorOpen)">
          <TriangleAlert :size="14" />
        </button>
      </div>
      <transition name="tts-pop">
        <div v-if="settingsOpen" class="tts-settings-pop" @click.stop>
          <div class="tts-pop-row">
            <span class="tts-pop-label">速度</span>
            <div class="tts-rate-row">
              <input class="tts-rate-range" type="range" min="0" max="6" step="1" :value="rateIndex" aria-label="朗读速度" @input="emit('rate-input', $event)" />
              <div class="tts-ticks">
                <span>慢</span>
                <span>1.0</span>
                <span>1.5</span>
                <span>2.0</span>
                <span>快</span>
              </div>
            </div>
          </div>
          <div class="tts-pop-row tts-pop-col">
            <span class="tts-pop-label">声音</span>
            <div class="tts-voice-list">
              <button v-for="v in voices" :key="v.short" class="tts-voice-item" :class="{ active: v.short === voice }" @click="emit('voice-click', v.short)">
                {{ v.label }}
              </button>
            </div>
          </div>
        </div>
      </transition>
      <transition name="tts-tip">
        <div v-if="error && errorOpen" class="tts-error-tip" @click.stop="emit('update:errorOpen', false)" @mouseleave="emit('update:errorOpen', false)">
          {{ error }}
        </div>
      </transition>
    </div>
  </transition>

  <div v-if="readerReady && showFab" class="tts-fab-wrap">
    <transition name="tts-tip">
      <div v-if="speaking && currentText && fabHover" class="tts-fab-hovertip">
        <div class="tts-fab-hovertip-text">{{ currentText }}</div>
      </div>
    </transition>
    <button class="tts-fab tts-fab-float" :class="{ speaking: playing, paused: !playing, active: panelOpen }" :title="panelOpen ? '收起朗读控制' : '展开朗读控制'" :aria-label="panelOpen ? '收起朗读控制' : '展开朗读控制'" @mouseenter="fabHover = true" @mouseleave="fabHover = false" @click="emit('update:voiceOpen', false), emit('update:panelOpen', !panelOpen)">
      <span
        v-if="speaking && progress.total"
        class="tts-fab-fill"
        :style="{ height: `${Math.min(100, Math.round((progress.done / progress.total) * 100))}%` }"
        aria-hidden="true"
      />
      <span class="tts-fab-badge" :class="{ idle: !(speaking && progress.total), running: speaking && playing, paused: speaking && !playing }">
        <template v-if="speaking && progress.total">
          <span class="tts-fab-num">{{ progress.done }}</span>
          <span class="tts-fab-sep" aria-hidden="true">/</span>
          <span class="tts-fab-total">{{ progress.total }}</span>
        </template>
        <span v-else class="tts-fab-idle">朗读</span>
      </span>
    </button>
  </div>
</template>

<style scoped>
.tts-dock {
  position: absolute;
  right: 40px;
  bottom: 104px;
  z-index: 870;
  width: max-content;
  max-width: calc(100% - 32px);
  box-sizing: border-box;
  padding: 4px;
  border-radius: 11px;
  background: color-mix(in srgb, var(--ui-pill, var(--ui-panel, rgba(232, 232, 230, 0.97))) 94%, transparent);
  backdrop-filter: blur(10px) saturate(1.05);
  border: 1px solid var(--ui-border, transparent);
  box-shadow:
    0 6px 24px var(--ui-shadow, rgba(0, 0, 0, 0.16)),
    0 1px 2px rgba(0, 0, 0, 0.08);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.tts-bar {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 34px;
  padding: 0 4px;
  border-radius: 8px;
  background: transparent;
  box-sizing: border-box;
}
.tts-rate-row {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.tts-rate-range {
  width: 100%;
  height: 18px;
  margin: 0;
  padding: 0 6px;
  box-sizing: border-box;
  background: transparent;
  cursor: pointer;
  accent-color: var(--ui-fg-strong, #1a1a1a);
}
.tts-ticks {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 6px;
  font-size: 10px;
  color: var(--ui-fg-muted, #6d6d6d);
  font-variant-numeric: tabular-nums;
}
.tts-bar-controls {
  justify-content: center;
  gap: 4px;
  padding: 0 4px;
}
.tts-settings {
  margin-left: 2px;
}
.tts-ctl,
.tts-play {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--ui-fg, #2a2a2a);
  cursor: pointer;
  transition:
    background 0.15s ease,
    color 0.15s ease,
    transform 0.15s ease;
}
.tts-ctl {
  width: 26px;
  height: 26px;
  border-radius: 6px;
}
.tts-ctl:hover {
  background: var(--ui-hover, #f0f0ed);
}
.tts-play {
  width: 32px;
  height: 32px;
  margin: 0 4px;
  border-radius: 50%;
  background: var(--ui-active-fg, #1d6ff2);
  color: var(--ui-bg, #fff);
  box-shadow: 0 2px 6px color-mix(in srgb, var(--ui-active-fg, #1d6ff2) 35%, transparent);
  transition:
    background 0.15s ease,
    color 0.15s ease,
    box-shadow 0.15s ease,
    filter 0.15s ease;
}
.tts-play:hover {
  background: color-mix(in srgb, var(--ui-active-fg, #1d6ff2) 88%, #000);
  box-shadow: 0 3px 8px color-mix(in srgb, var(--ui-active-fg, #1d6ff2) 45%, transparent);
}
.tts-play:active {
  filter: brightness(0.92);
  box-shadow: 0 1px 4px color-mix(in srgb, var(--ui-active-fg, #1d6ff2) 30%, transparent);
}
.tts-settings.active {
  background: var(--ui-active-bg, #e4eefd);
  color: var(--ui-active-fg, #1d6ff2);
}
.tts-settings-pop {
  position: absolute;
  right: 0;
  bottom: calc(100% + 6px);
  width: 216px;
  max-width: 60vw;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: 10px;
  background: var(--ui-panel, rgba(232, 232, 230, 0.98));
  backdrop-filter: blur(14px);
  border: 1px solid var(--ui-border, transparent);
  box-shadow:
    0 8px 24px var(--ui-shadow, rgba(0, 0, 0, 0.2)),
    0 1px 2px rgba(0, 0, 0, 0.08);
  z-index: 40;
}
.tts-pop-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.tts-pop-col {
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
}
.tts-pop-label {
  flex: 0 0 auto;
  font-size: 11px;
  color: var(--ui-fg-muted, #6d6d6d);
}
.tts-voice-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  max-height: 168px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: 2px;
}
.tts-voice-list::-webkit-scrollbar {
  width: 4px;
}
.tts-voice-list::-webkit-scrollbar-thumb {
  border-radius: 2px;
  background: var(--ui-border, rgba(0, 0, 0, 0.16));
}
.tts-voice-item {
  padding: 4px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ui-fg, #333);
  font-size: 12px;
  line-height: 1.35;
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
}
.tts-voice-item:hover {
  background: var(--ui-hover, #f2f2ef);
}
.tts-voice-item.active {
  background: var(--ui-active-bg, #e4eefd);
  color: var(--ui-active-fg, #1d6ff2);
}
.tts-fab-wrap {
  position: absolute;
  right: 22px;
  bottom: 60px;
  z-index: 880;
}
.tts-fab-hovertip {
  position: absolute;
  right: 0;
  bottom: calc(100% + 6px);
  width: 260px;
  max-width: 60vw;
  box-sizing: border-box;
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--ui-panel, rgba(232, 232, 230, 0.97));
  backdrop-filter: blur(12px);
  border: 1px solid var(--ui-border, transparent);
  box-shadow: 0 6px 20px var(--ui-shadow, rgba(0, 0, 0, 0.16));
  pointer-events: none;
}
.tts-fab-badge {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0;
  box-sizing: border-box;
  padding: 4px 0;
  line-height: 1;
  color: #fff;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
.tts-fab-num,
.tts-fab-total,
.tts-fab-idle {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
}
.tts-fab-num {
  font-size: 13px;
  font-weight: 700;
  line-height: 1.1;
  letter-spacing: 0.1px;
  color: var(--ui-fg-strong, #1e1e1e);
}
.tts-fab-sep {
  display: none;
}
.tts-fab-total {
  font-size: 9px;
  font-weight: 600;
  line-height: 1.1;
  color: var(--ui-fg-muted, rgba(58, 58, 58, 0.6));
  letter-spacing: 0.1px;
}
.tts-fab-idle {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.8px;
}
.tts-fab-badge.running {
  animation: tts-num-breathe 2s ease-in-out infinite;
}
.tts-fab-badge.paused {
  opacity: 0.72;
}
.tts-fab-fill {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 0;
  background: var(--ui-active-bg, rgba(29, 111, 242, 0.13));
  transition: height 0.5s cubic-bezier(0.22, 0.61, 0.36, 1);
  pointer-events: none;
}
.tts-fab-hovertip-text {
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 12px;
  line-height: 1.55;
  color: var(--ui-fg, #333);
  word-break: break-word;
}
.tts-fab {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0;
  flex: 0 0 auto;
  width: 36px;
  height: 36px;
  padding: 0;
  box-sizing: border-box;
  border: 1px solid var(--ui-border, transparent);
  border-radius: 50%;
  background: var(--ui-panel, rgba(255, 255, 255, 0.9));
  color: var(--ui-fg-strong, #1e1e1e);
  cursor: pointer;
  overflow: hidden;
  backdrop-filter: blur(14px) saturate(1.1);
  -webkit-backdrop-filter: blur(14px) saturate(1.1);
  box-shadow: 0 3px 10px var(--ui-shadow, rgba(0, 0, 0, 0.16));
  transition:
    box-shadow 0.15s ease,
    filter 0.15s ease;
}
.tts-fab:hover {
  box-shadow: 0 5px 14px var(--ui-shadow, rgba(0, 0, 0, 0.2));
  filter: brightness(1.04);
}
.tts-fab:active {
  box-shadow: 0 2px 7px var(--ui-shadow, rgba(0, 0, 0, 0.16));
  filter: brightness(0.96);
}
.tts-fab.speaking {
  animation: tts-fab-pulse 1.8s ease-in-out infinite;
}
.tts-fab.paused {
  opacity: 0.86;
}
.tts-fab-float {
  width: 42px;
  height: 42px;
  padding: 0;
  border-radius: 50%;
}
.tts-fab.active {
  box-shadow:
    0 0 0 2px var(--ui-active-border, rgba(29, 111, 242, 0.35)),
    0 3px 10px var(--ui-shadow, rgba(0, 0, 0, 0.16));
}
@keyframes tts-fab-pulse {
  0%,
  100% {
    box-shadow:
      0 3px 10px var(--ui-shadow, rgba(0, 0, 0, 0.16)),
      0 0 0 0 color-mix(in srgb, var(--ui-active-fg, #2f6feb) 40%, transparent);
  }
  50% {
    box-shadow:
      0 3px 10px var(--ui-shadow, rgba(0, 0, 0, 0.16)),
      0 0 0 7px color-mix(in srgb, var(--ui-active-fg, #2f6feb) 0%, transparent);
  }
}
@keyframes tts-num-breathe {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.58;
  }
}
.tts-error-btn {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 8px;
  background: #fdecea;
  color: #c0392b;
  cursor: pointer;
}
.tts-error-btn:hover {
  background: #fadbd8;
}
.tts-error-tip {
  position: absolute;
  right: 0;
  bottom: calc(100% + 8px);
  max-width: 260px;
  padding: 8px 12px;
  border-radius: 8px;
  background: #c0392b;
  color: #fff;
  font-size: 12px;
  line-height: 1.5;
  white-space: normal;
  word-break: break-word;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
  z-index: 30;
  cursor: pointer;
}
.tts-tip-enter-active,
.tts-tip-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s ease;
}
.tts-tip-enter-from,
.tts-tip-leave-to {
  opacity: 0;
  transform: translateY(4px);
}
.tts-pop-enter-active,
.tts-pop-leave-active {
  transform-origin: right bottom;
  transition:
    opacity 0.16s ease,
    transform 0.16s ease;
}
.tts-pop-enter-from,
.tts-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.96);
}
.tts-slide-enter-active,
.tts-slide-leave-active {
  transform-origin: right bottom;
  transition:
    opacity 0.16s ease,
    transform 0.16s ease;
}
.tts-slide-enter-from,
.tts-slide-leave-to {
  opacity: 0;
  transform: translateY(4px) scale(0.97);
}
</style>
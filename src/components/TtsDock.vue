<script setup lang="ts">
import { Pause, Play, SkipBack, SkipForward, Square, TriangleAlert, Volume2 } from 'lucide-vue-next'
import type { TtsVoice } from '../core/useTts'

defineProps<{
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
  progress: { done: number; total: number }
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
</script>

<template>
  <transition name="tts-slide">
    <div v-if="panelOpen && readerReady" class="tts-dock">
      <div class="tts-bar tts-bar-rate" :class="{ speaking: playing }" @click.stop>
        <div class="tts-wave" title="朗读状态">
          <span v-for="i in 7" :key="i" class="wave-bar" />
        </div>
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
      <div class="tts-bar tts-bar-controls" @click.stop>
        <button class="tts-ctl" title="从上一段开始朗读" aria-label="从上一段开始朗读" @click="emit('speak-from-block', -1)">
          <SkipBack :size="18" />
        </button>
        <button class="tts-play" :class="{ playing }" :title="playing ? '暂停朗读' : '继续朗读'" :aria-label="playing ? '暂停朗读' : '继续朗读'" @click="speaking ? emit('pause') : emit('start')">
          <Pause v-if="speaking" :size="18" />
          <Play v-else :size="18" />
        </button>
        <button class="tts-ctl" title="从下一段开始朗读" aria-label="从下一段开始朗读" @click="emit('speak-from-block', 1)">
          <SkipForward :size="18" />
        </button>
        <button class="tts-ctl" title="停止朗读" aria-label="停止朗读" @click="emit('stop')">
          <Square :size="16" />
        </button>
        <button class="tts-voice" :class="{ active: voiceOpen }" :title="`声音：${voiceLabel}`" :aria-label="`声音：${voiceLabel}`" @click="emit('update:voiceOpen', !voiceOpen)">
          <Volume2 :size="18" />
        </button>
        <button v-if="error" class="tts-error-btn" title="查看提示" @click.stop="emit('update:errorOpen', !errorOpen)">
          <TriangleAlert :size="16" />
        </button>
        <span v-else-if="speaking && currentText" class="tts-current" :title="currentText">
          <span v-if="progress.total" class="tts-count"> {{ progress.done }}/{{ progress.total }} </span>
          {{ currentText }}
        </span>
      </div>
      <transition name="tts-tip">
        <div v-if="error && errorOpen" class="tts-error-tip" @click.stop="emit('update:errorOpen', false)" @mouseleave="emit('update:errorOpen', false)">
          {{ error }}
        </div>
      </transition>
      <div v-if="voiceOpen" class="tts-voice-panel" @click.stop>
        <button v-for="v in voices" :key="v.short" class="tts-voice-item" :class="{ active: v.short === voice }" @click="emit('voice-click', v.short)">
          {{ v.label }}
        </button>
      </div>
    </div>
  </transition>

  <button v-if="readerReady && showFab" class="tts-fab" :class="{ speaking: playing, paused: !playing }" :title="panelOpen ? '收起朗读控制' : '朗读'" :aria-label="panelOpen ? '收起朗读控制' : '朗读'" @click="emit('update:voiceOpen', false), emit('update:panelOpen', !panelOpen)">
    <span class="fab-wave" aria-hidden="true">
      <span v-for="i in 4" :key="i" class="wave-bar" />
    </span>
  </button>
</template>

<style scoped>
.tts-dock {
  position: absolute;
  right: 16px;
  bottom: 105px;
  z-index: 870;
  width: 340px;
  max-width: calc(100% - 32px);
  box-sizing: border-box;
  padding: 10px 12px 12px;
  border-radius: 14px;
  background: var(--ui-panel, rgba(232, 232, 230, 0.97));
  backdrop-filter: blur(12px);
  border: 1px solid var(--ui-border, transparent);
  box-shadow:
    0 6px 24px var(--ui-shadow, rgba(0, 0, 0, 0.16)),
    0 1px 2px rgba(0, 0, 0, 0.08);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tts-bar {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding: 0 12px;
  border-radius: 10px;
  background: var(--ui-input-bg, #fff);
  box-sizing: border-box;
}
.tts-wave {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: var(--ui-hover, #f1f1ef);
}
.wave-bar {
  width: 2px;
  height: 14px;
  border-radius: 1px;
  background: var(--ui-fg, #4b4b4b);
  transform-origin: center;
}
.tts-bar-rate.speaking .wave-bar {
  animation: tts-wave 0.9s ease-in-out infinite;
}
.tts-bar-rate.speaking .wave-bar:nth-child(2) {
  animation-duration: 0.62s;
  animation-delay: -0.1s;
}
.tts-bar-rate.speaking .wave-bar:nth-child(3) {
  animation-duration: 1.14s;
  animation-delay: -0.28s;
}
.tts-bar-rate.speaking .wave-bar:nth-child(4) {
  animation-duration: 0.7s;
  animation-delay: -0.42s;
}
.tts-bar-rate.speaking .wave-bar:nth-child(5) {
  animation-duration: 1.02s;
  animation-delay: -0.18s;
}
.tts-bar-rate.speaking .wave-bar:nth-child(6) {
  animation-duration: 0.84s;
  animation-delay: -0.34s;
}
.tts-bar-rate.speaking .wave-bar:nth-child(7) {
  animation-duration: 1.2s;
  animation-delay: -0.06s;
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
  height: 22px;
  margin: 0;
  padding: 0 9px;
  box-sizing: border-box;
  background: transparent;
  cursor: pointer;
  accent-color: var(--ui-fg-strong, #1a1a1a);
}
.tts-ticks {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 9px;
  font-size: 11px;
  color: var(--ui-fg-muted, #6d6d6d);
  font-variant-numeric: tabular-nums;
}
.tts-bar-controls {
  justify-content: center;
  gap: 8px;
  padding-right: 8px;
}
.tts-ctl,
.tts-play,
.tts-voice {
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
  width: 34px;
  height: 34px;
  border-radius: 8px;
}
.tts-ctl:hover {
  background: var(--ui-hover, #f0f0ed);
}
.tts-play {
  width: 40px;
  height: 40px;
  margin: 0 8px;
  border-radius: 50%;
  background: #1d6ff2;
  color: #fff;
  box-shadow: 0 2px 6px rgba(29, 111, 242, 0.35);
}
.tts-play:hover {
  background: #1660d8;
}
.tts-play:active {
  transform: scale(0.94);
}
.tts-voice {
  width: 38px;
  height: 34px;
  margin-left: 4px;
  border-radius: 8px;
}
.tts-voice:hover {
  background: var(--ui-hover, #f0f0ed);
}
.tts-voice.active {
  background: var(--ui-active-bg, #e4eefd);
  color: var(--ui-active-fg, #1d6ff2);
}
.tts-voice-panel {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 240px;
  padding: 6px;
  border-radius: 10px;
  background: var(--ui-input-bg, #fff);
  overflow-y: auto;
}
.tts-voice-item {
  padding: 7px 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ui-fg, #333);
  font-size: 12.5px;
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
.tts-fab {
  position: absolute;
  right: 30px;
  bottom: 55px;
  z-index: 880;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border: none;
  border-radius: 50%;
  background: linear-gradient(160deg, #23b591 0%, #16a2af 100%);
  color: #fff;
  cursor: pointer;
  box-shadow: 0 4px 12px rgba(22, 162, 175, 0.35);
  transition:
    transform 0.15s ease,
    box-shadow 0.15s ease;
}
.tts-fab:hover {
  transform: translateY(-1px);
  box-shadow: 0 6px 16px rgba(22, 162, 175, 0.42);
}
.tts-fab:active {
  transform: scale(0.95);
}
.tts-fab.speaking {
  animation: tts-fab-pulse 1.8s ease-in-out infinite;
}
.tts-fab.paused {
  background: linear-gradient(160deg, #7fc9b6 0%, #6fb9be 100%);
}
.fab-wave {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  width: 26px;
  height: 26px;
}
.fab-wave .wave-bar {
  width: 3px;
  height: 18px;
  border-radius: 2px;
  background: #fff;
  transform-origin: center;
}
.tts-fab.speaking .fab-wave .wave-bar {
  animation: tts-wave 0.85s ease-in-out infinite;
}
.tts-fab.speaking .fab-wave .wave-bar:nth-child(2) {
  animation-duration: 0.6s;
  animation-delay: -0.12s;
}
.tts-fab.speaking .fab-wave .wave-bar:nth-child(3) {
  animation-duration: 1.05s;
  animation-delay: -0.3s;
}
.tts-fab.speaking .fab-wave .wave-bar:nth-child(4) {
  animation-duration: 0.72s;
  animation-delay: -0.2s;
}
@keyframes tts-fab-pulse {
  0%,
  100% {
    box-shadow:
      0 4px 12px rgba(22, 162, 175, 0.35),
      0 0 0 0 rgba(35, 181, 145, 0.45);
  }
  50% {
    box-shadow:
      0 4px 12px rgba(22, 162, 175, 0.35),
      0 0 0 9px rgba(35, 181, 145, 0);
  }
}
@keyframes tts-wave {
  0%,
  100% {
    transform: scaleY(0.4);
  }
  50% {
    transform: scaleY(1);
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
.tts-current {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12px;
  color: #2f6feb;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  animation: tts-pulse 1.6s ease-in-out infinite;
}
.tts-count {
  margin-right: 6px;
  padding: 1px 5px;
  border-radius: 6px;
  background: #e7effd;
  color: #3a6bc4;
  font-size: 11px;
}
@keyframes tts-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.55;
  }
}
</style>
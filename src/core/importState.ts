import { computed, reactive } from "vue";

export type ImportStage = "queued" | "reading" | "converting" | "writing" | "done" | "failed";

export interface ImportTask {
  id: string;
  name: string;
  stage: ImportStage;
  percent: number;
}

const STAGE_LABEL: Record<ImportStage, string> = {
  queued: "排队中",
  reading: "读取原文件",
  converting: "转换格式",
  writing: "写入缓存",
  done: "已完成",
  failed: "导入失败",
};

const STAGE_BASE: Record<ImportStage, number> = {
  queued: 0,
  reading: 8,
  converting: 20,
  writing: 85,
  done: 100,
  failed: 100,
};

const tasks = reactive(new Map<string, ImportTask>());

export const importTasks = computed(() => Array.from(tasks.values()));

export const activeImports = computed(() => {
  return importTasks.value.filter((t) => t.stage !== "done" && t.stage !== "failed");
});

export const importingCount = computed(() => activeImports.value.length);

export const importBusy = computed(() => importingCount.value > 0);

export const importOverallPercent = computed(() => {
  const list = activeImports.value;
  if (!list.length) return 100;
  const total = list.reduce((sum, t) => sum + t.percent, 0);
  return Math.round(total / list.length);
});

export function stageLabel(stage: ImportStage): string {
  return STAGE_LABEL[stage];
}

export function startImport(id: string, name: string): void {
  tasks.set(id, { id, name, stage: "queued", percent: 0 });
}

export function updateImport(id: string, stage: ImportStage, ratio = 0): void {
  const task = tasks.get(id);
  if (!task) return;
  const base = STAGE_BASE[stage];
  const safeRatio = Number.isFinite(ratio) ? Math.min(Math.max(ratio, 0), 1) : 0;
  const next = Math.max(task.percent, base + safeRatio * 5);
  task.stage = stage;
  task.percent = Math.min(next, 99);
}

export function finishImport(id: string, ok: boolean): void {
  const task = tasks.get(id);
  if (!task) return;
  task.stage = ok ? "done" : "failed";
  task.percent = 100;
  window.setTimeout(() => {
    if (tasks.get(id) === task) tasks.delete(id);
  }, ok ? 600 : 4000);
}
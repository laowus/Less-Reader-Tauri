<script setup lang="ts">
import { onBeforeUnmount, onMounted } from "vue";
import { getCurrentWindow } from "@tauri-apps/api/window";
import LibraryView from "./components/LibraryView.vue";
import { addBooks, enrichBookMeta, enrichMissingMeta, listenFileDrop, prepareMissingCache, reloadBooks, stopListenFileDrop, type BookItem } from "./core/useLibrary";
import { importBusy } from "./core/importState";
import { chooseBookFiles } from "./core/reader";
import { openEditorWindow, openReaderWindow } from "./core/windows";

function parseMetaInBackground(items: BookItem[]) {
  for (const item of items) void enrichBookMeta(item);
}

async function onPick() {
  if (importBusy.value) return;
  const paths = await chooseBookFiles();
  if (!paths.length) return;
  const added = addBooks(paths);
  if (!added.length) return;
  parseMetaInBackground(added);
}

async function onOpenBook(path: string, id: string) {
  await openReaderWindow(path, id);
}

async function onEditBook(path: string, id: string, title: string) {
  await openEditorWindow(path, id, title);
}

let unlistenLibrary: (() => void) | null = null;
let unlistenFocus: (() => void) | null = null;

onMounted(() => {
  enrichMissingMeta();
  prepareMissingCache();
  void listenFileDrop((paths) => {
    if (importBusy.value) return;
    const added = addBooks(paths);
    parseMetaInBackground(added);
  });
  void getCurrentWindow()
    .listen("hreader:library-changed", () => reloadBooks())
    .then((un) => {
      unlistenLibrary = un;
    });
  void getCurrentWindow()
    .onFocusChanged(({ payload }) => {
      if (payload) reloadBooks();
    })
    .then((un) => {
      unlistenFocus = un;
    });
});

onBeforeUnmount(() => {
  stopListenFileDrop();
  unlistenLibrary?.();
  unlistenFocus?.();
});
</script>

<template>
  <div class="app">
    <LibraryView @open="onOpenBook" @edit="onEditBook" @pick="onPick" />
  </div>
</template>

<style scoped>
.app {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: #f2f1ed;
  color: #222;
  font-family: "Segoe UI", "Microsoft YaHei", Inter, Arial, sans-serif;
}
</style>
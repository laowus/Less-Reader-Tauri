import { createApp } from 'vue'
import App from './App.vue'
import ReaderApp from './ReaderApp.vue'
import BookEditorApp from './BookEditorApp.vue'
import { editorBookParams, readerBookParams } from './core/windows'

const root = editorBookParams() ? BookEditorApp : readerBookParams() ? ReaderApp : App
createApp(root).mount('#app')
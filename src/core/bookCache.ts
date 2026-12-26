import { invoke } from '@tauri-apps/api/core'
import { openPath } from '@tauri-apps/plugin-opener'
import { openEpubInTauri, releaseOpenedFile } from './reader'
import { makeTxtEpubFile } from './txt'
import { updateImport } from './importState'

export const CACHEABLE_EXT = ['txt', 'epub', 'mobi', 'azw', 'azw3', 'fb2', 'fbz', 'cbz']

export function isCacheablePath(path: string): boolean {
  const name = path.split(/[\\/]/).pop() ?? path
  const i = name.lastIndexOf('.')
  if (i < 0) return false
  return CACHEABLE_EXT.includes(name.slice(i + 1).toLowerCase())
}

function baseNameOf(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

function stemOf(name: string): string {
  return name.replace(/\.[^.]+$/, '')
}

function cacheExtOf(source: string, isTxt: boolean): string {
  if (isTxt) return 'epub'
  const name = baseNameOf(source)
  const i = name.lastIndexOf('.')
  if (i < 0) return 'epub'
  const ext = name.slice(i + 1).toLowerCase()
  return ext || 'epub'
}

async function writeCache(source: string, key: string, bytes: Uint8Array, ext: string): Promise<string | null> {
  try {
    return (await invoke<string>('import_book', { source, key, ext, bytes })) || null
  } catch {
    return null
  }
}

export async function existingBookCache(key: string): Promise<string | null> {
  try {
    return (await invoke<string | null>('book_cache_of', { key })) ?? null
  } catch {
    return null
  }
}

export async function dropBookCache(key: string): Promise<void> {
  try {
    await invoke("remove_book_cache", { key });
  } catch {
    /* 清理失败时忽略 */
  }
}

export async function openBooksCacheDir(): Promise<{ ok: boolean; error?: string }> {
  try {
    await invoke("open_books_cache_dir");
    return { ok: true };
  } catch (e) {
    const message = String(e ?? "");
    try {
      const dir = await invoke<string>("books_cache_dir");
      await openPath(dir);
      return { ok: true };
    } catch (e2) {
      const fallback = String(e2 ?? "");
      return { ok: false, error: fallback || message || "打开缓存目录失败" };
    }
  }
}

export interface CacheDirRelocateResult {
  moved: number
  skipped: number
  failed: number
}

export async function currentBooksCacheDir(): Promise<string> {
  try {
    return await invoke<string>('books_cache_dir')
  } catch {
    return ''
  }
}

export async function defaultBooksCacheDir(): Promise<string> {
  try {
    return await invoke<string>('default_books_cache_dir_of')
  } catch {
    return ''
  }
}

export async function setBooksCacheDir(dir: string): Promise<CacheDirRelocateResult> {
  return await invoke<CacheDirRelocateResult>('set_books_cache_dir', { dir })
}

export async function moveBooksCacheToDefault(): Promise<CacheDirRelocateResult> {
  return await invoke<CacheDirRelocateResult>('move_books_cache_to_default')
}

async function readOriginalBytes(source: string): Promise<Uint8Array | null> {
  const token = `cache-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  try {
    const file = await openEpubInTauri(source, token)
    return new Uint8Array(await file.arrayBuffer())
  } catch {
    return null
  } finally {
    void releaseOpenedFile(token)
  }
}

export function cacheKeyOf(path: string, id: string): string {
  return id ? `${id}-${stemOf(baseNameOf(path))}` : stemOf(baseNameOf(path))
}

const building = new Map<string, Promise<string | null>>()

async function buildCache(source: string, key: string, taskId?: string): Promise<string | null> {
  const mark = (stage: 'reading' | 'converting' | 'writing', ratio = 0) => {
    if (taskId) updateImport(taskId, stage, ratio)
  }
  const isTxt = /\.txt$/i.test(source)
  const ext = cacheExtOf(source, isTxt)
  mark('reading')
  const bytes = await readOriginalBytes(source)
  if (!bytes) {
    try {
      const path = await invoke<string>('import_book', { source, key, ext })
      mark('writing', 1)
      return path
    } catch {
      return null
    }
  }
  if (isTxt) {
    try {
      mark('converting')
      const file = new File([bytes as BlobPart], baseNameOf(source), { type: 'text/plain' })
      const epub = await makeTxtEpubFile(file, baseNameOf(source))
      mark('converting', 1)
      const converted = new Uint8Array(await epub.arrayBuffer())
      mark('writing')
      return await writeCache(source, key, converted, ext)
    } catch {
      return null
    }
  }
  mark('writing')
  return await writeCache(source, key, bytes, ext)
}

export async function ensureBookCache(source: string, key: string, taskId?: string): Promise<string | null> {
  if (!source || !key) return null
  const cached = await existingBookCache(key)
  if (cached) return cached
  const running = building.get(key)
  if (running) return running
  const task = buildCache(source, key, taskId).finally(() => {
    building.delete(key)
  })
  building.set(key, task)
  return task
}

export async function rebuildBookCache(source: string, key: string, taskId?: string): Promise<string | null> {
  if (!source || !key) return null
  await dropBookCache(key)
  return ensureBookCache(source, key, taskId)
}
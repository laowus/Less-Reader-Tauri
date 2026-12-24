import { invoke } from '@tauri-apps/api/core'
import { makeTxtEpubFile } from './txt'

export function isTxtSource(path: string): boolean {
  return /\.txt$/i.test(path)
}

let ensureInFlight: Promise<string | null> | null = null
let ensureForSource = ''

export async function existingDerivedEpub(source: string): Promise<string | null> {
  try {
    return (await invoke<string | null>('derived_epub_of', { source })) ?? null
  } catch {
    return null
  }
}

async function convertAndPersist(source: string, file: File): Promise<string | null> {
  const name = source.split(/[\\/]/).pop() ?? source
  const epub = await makeTxtEpubFile(file, name)
  const bytes = new Uint8Array(await epub.arrayBuffer())
  const path = await invoke<string>('write_derived_epub', { source, bytes })
  return path || null
}

export async function ensureDerivedEpub(source: string, file: File): Promise<string | null> {
  if (!isTxtSource(source)) return null
  const cached = await existingDerivedEpub(source)
  if (cached) return cached
  if (ensureInFlight && ensureForSource === source) return ensureInFlight
  ensureForSource = source
  ensureInFlight = convertAndPersist(source, file).finally(() => {
    ensureInFlight = null
    ensureForSource = ''
  })
  return ensureInFlight
}

export async function saveDerivedEpub(source: string, bytes: Uint8Array): Promise<string | null> {
  try {
    return (await invoke<string>('write_derived_epub', { source, bytes })) || null
  } catch {
    return null
  }
}

export async function dropDerivedEpub(source: string): Promise<void> {
  try {
    await invoke('remove_derived_epub', { source })
  } catch {
    /* 清理失败时忽略 */
  }
}
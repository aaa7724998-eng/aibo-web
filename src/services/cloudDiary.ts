import type { ReadingLog } from '../types/aibo'

export interface CloudDiaryPayload {
  version: number
  updatedAt: string
  entries: ReadingLog[]
}

const RAW_DIARY_URL =
  'https://raw.githubusercontent.com/aaa7724998-eng/aibo-web/main/public/autonomous-diary.json'

async function tryFetchDiary(url: string, timeoutMs = 6000): Promise<CloudDiaryPayload | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal, cache: 'no-store' })
    if (!res.ok) return null
    const json = (await res.json()) as Partial<CloudDiaryPayload>
    if (!Array.isArray(json.entries)) return null
    return {
      version: typeof json.version === 'number' ? json.version : 1,
      updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : '',
      entries: json.entries as ReadingLog[],
    }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Fetches Aibo's public GitHub Actions cloud autonomous diary (privacy-safe one-way sync).
 * Reads directly from raw.githubusercontent.com (CORS-open, updates within seconds of Action commit),
 * falling back to local ./autonomous-diary.json if offline.
 */
export async function fetchCloudDiary(): Promise<ReadingLog[]> {
  const remote = await tryFetchDiary(`${RAW_DIARY_URL}?t=${Date.now()}`)
  if (remote) return remote.entries

  const local = await tryFetchDiary(`./autonomous-diary.json?t=${Date.now()}`)
  return local?.entries ?? []
}

/**
 * Filters out cloud diary entries already present in local readingLogs (by id or sourceUrl).
 */
export function filterNewCloudEntries(
  cloudEntries: ReadingLog[],
  existingLogs: ReadingLog[]
): ReadingLog[] {
  if (cloudEntries.length === 0) return []
  const existingIds = new Set(existingLogs.map((l) => l.id))
  const existingUrls = new Set(
    existingLogs.map((l) => (l.sourceUrl || '').trim().toLowerCase()).filter(Boolean)
  )

  return cloudEntries.filter((entry) => {
    if (!entry?.id || !entry.title || !entry.reflection) return false
    if (existingIds.has(entry.id)) return false
    const urlKey = (entry.sourceUrl || '').trim().toLowerCase()
    if (urlKey && existingUrls.has(urlKey)) return false
    return true
  })
}

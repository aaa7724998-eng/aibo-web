import { fetchWikipediaExtract, searchWikipedia, type FetchedReadingMaterial } from './webTools'

export interface ParsedSubtitleResult {
  dialogue: string
  lineCount: number
  guessedSeries: string
  guessedEpisode?: string
}

function stripAssTags(text: string): string {
  return text
    .replace(/\{[^}]*\}/g, '')
    .replace(/\\N/gi, ' ')
    .replace(/\\h/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripSrtTags(text: string): string {
  return text
    .replace(/<[^>]*>/g, '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Extracts guessed series name and episode label from common anime subtitle filenames
 * e.g. "[SubGroup] 葬送的芙莉蓮 - 01 [1080p].ass" or "Frieren.S01E02.zh.srt"
 */
export function guessSeriesAndEpisode(filename?: string): {
  guessedSeries: string
  guessedEpisode?: string
} {
  if (!filename) return { guessedSeries: '' }
  const stem = filename.replace(/\.(srt|ass|ssa|vtt|txt)$/i, '').trim()

  let guessedEpisode: string | undefined
  const epMatch =
    stem.match(/第\s*(\d{1,3})\s*[集話话]/i) ??
    stem.match(/S\d{1,2}E(\d{1,3})/i) ??
    stem.match(/(?:EP|E|OVA|SP)\s*[-_.]?\s*(\d{1,3})/i) ??
    stem.match(/[\s\-_[\]()【】](\d{2,3})(?:[\s\-_[\]()【】]|$)/)

  if (epMatch) {
    const num = Number.parseInt(epMatch[1], 10)
    if (Number.isFinite(num) && num > 0 && num < 500) {
      guessedEpisode = `第 ${num} 集`
    }
  }

  const cleaned = stem
    .replace(/^(\[[^\]]*\]|【[^】]*】)\s*/g, '')
    .replace(/(\[[^\]]*\]|【[^】]*】|\([^)]*\))/g, ' ')
    .replace(/\b(1080p|720p|2160p|4K|BDRip|WebRip|HEVC|x264|x265|AAC|FLAC|CHS|CHT|BIG5|GB|TC|SC|zh|jp|ja)\b/gi, ' ')
    .replace(/S\d{1,2}E\d{1,3}.*$/i, '')
    .replace(/(?:EP|E)\s*\d{1,3}.*$/i, '')
    .replace(/第\s*\d{1,3}\s*[集話话].*$/i, '')
    .replace(/[-_.]+\s*\d{2,3}\s*$/i, '')
    .replace(/[._]+/g, ' ')
    .replace(/\s+-\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()

  return {
    guessedSeries: cleaned.slice(0, 40),
    guessedEpisode,
  }
}

/**
 * Condenses long episode scripts while preserving opening, middle, climax, and ending dialogue.
 */
function condenseDialogueLines(lines: string[], maxChars = 4200): string {
  const joined = lines.join('\n')
  if (joined.length <= maxChars) return joined

  const total = lines.length
  const pickSlice = (startRatio: number, endRatio: number, budget: number): string[] => {
    const start = Math.floor(total * startRatio)
    const end = Math.max(start + 1, Math.floor(total * endRatio))
    const out: string[] = []
    let used = 0
    for (let i = start; i < end && i < total; i++) {
      if (used + lines[i].length + 1 > budget) break
      out.push(lines[i])
      used += lines[i].length + 1
    }
    return out
  }

  const part1 = pickSlice(0, 0.28, 1250)
  const part2 = pickSlice(0.35, 0.62, 1250)
  const part3 = pickSlice(0.72, 1.0, 1500)

  return [
    '【開場片段】',
    ...part1,
    '【中段發展】',
    ...part2,
    '【高潮與結尾】',
    ...part3,
  ].join('\n')
}

/**
 * Pure client-side parser for .srt, .ass/.ssa, .vtt, and plain transcript files.
 * Strips timestamps and styling codes while keeping clean spoken dialogue.
 */
export function parseSubtitleFile(rawText: string, filename?: string): ParsedSubtitleResult {
  const text = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const { guessedSeries, guessedEpisode } = guessSeriesAndEpisode(filename)
  const isAss =
    /\.(ass|ssa)$/i.test(filename || '') ||
    (text.includes('[Events]') && /^Dialogue:/m.test(text))

  const extracted: string[] = []

  if (isAss) {
    const rawLines = text.split('\n')
    for (const rawLine of rawLines) {
      if (!rawLine.startsWith('Dialogue:')) continue
      // Standard ASS format has 9 commas before the Text field
      let commaCount = 0
      let splitIdx = -1
      for (let i = 0; i < rawLine.length; i++) {
        if (rawLine[i] === ',') {
          commaCount++
          if (commaCount === 9) {
            splitIdx = i + 1
            break
          }
        }
      }
      if (splitIdx === -1) continue
      const rawDialogue = rawLine.slice(splitIdx)
      // Skip pure vector drawing commands or positioned signs with tiny meaningless glyphs
      if (/\\p[1-9]/.test(rawDialogue)) continue
      const clean = stripAssTags(rawDialogue)
      if (!clean || clean.length < 2) continue
      if (extracted[extracted.length - 1] !== clean) {
        extracted.push(clean)
      }
    }
  } else {
    const rawLines = text.split('\n')
    for (const rawLine of rawLines) {
      const trimmed = rawLine.trim()
      if (!trimmed) continue
      if (trimmed === 'WEBVTT' || trimmed.startsWith('NOTE ')) continue
      // Skip SRT index numbers and timestamp lines
      if (/^\d+$/.test(trimmed)) continue
      if (/^\d{1,2}:\d{2}(?::\d{2})?[.,]\d{2,3}\s*-->\s*\d{1,2}:\d{2}/.test(trimmed)) continue
      const clean = stripSrtTags(trimmed)
      if (!clean) continue
      if (extracted[extracted.length - 1] !== clean) {
        extracted.push(clean)
      }
    }
  }

  return {
    dialogue: condenseDialogueLines(extracted),
    lineCount: extracted.length,
    guessedSeries,
    guessedEpisode,
  }
}

const CURATED_ANIME_WIKI: Array<{ title: string; tags: string[] }> = [
  { title: '葬送的芙莉蓮', tags: ['時間', '記憶', '羈絆', '日常', '奇幻', '孤獨'] },
  { title: '孤獨搖滾！', tags: ['創作', '音樂', '內向', '友誼', '日常', '成長'] },
  { title: '藥師少女的獨語', tags: ['推理', '觀察', '好奇', '邏輯', '歷史'] },
  { title: '紫羅蘭永恆花園', tags: ['情感', '書信', 'AI', '理解', '記憶'] },
  { title: '命運石之門', tags: ['時間', '科學', '選擇', '懸疑', '平行世界'] },
  { title: '排球少年！！', tags: ['團隊', '努力', '熱血', '成長', '自律'] },
  { title: '夏目友人帳', tags: ['溫柔', '妖怪', '孤獨', '陪伴', '日常'] },
  { title: '間諜家家酒', tags: ['家庭', '喜劇', '秘密', '日常'] },
  { title: '進擊的巨人', tags: ['自由', '立場', '世界', '歷史', '哲學'] },
  { title: '魔法少女小圓', tags: ['願望', '代價', '哲學', '反轉'] },
  { title: '鋼之鍊金術師', tags: ['等價交換', '科學', '倫理', '冒險'] },
  { title: '賽博龐克：邊緣行者', tags: ['科技', '夢想', '反烏托邦', '選擇'] },
]

interface AniListMedia {
  id: number
  siteUrl?: string
  averageScore?: number | null
  episodes?: number | null
  seasonYear?: number | null
  genres?: string[]
  description?: string | null
  title?: {
    native?: string | null
    romaji?: string | null
    english?: string | null
  }
}

async function queryAniList(query: string, variables?: Record<string, unknown>): Promise<AniListMedia[]> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 7000)
  try {
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    })
    if (!res.ok) return []
    const json = (await res.json()) as { data?: { Page?: { media?: AniListMedia[] } } }
    return json.data?.Page?.media ?? []
  } catch {
    return []
  } finally {
    clearTimeout(timer)
  }
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Autonomous Anime/Manga Explorer:
 * Combines live AniList GraphQL (trending seasonal anime, CORS-open, zero API key)
 * and Traditional Chinese Wikipedia entries for rich synopsis & character context.
 */
export async function fetchAnimeToExplore(
  customQuery?: string,
  excludeTitles: string[] = [],
  excludeUrls: string[] = []
): Promise<FetchedReadingMaterial | null> {
  const excluded = new Set(excludeTitles.map((t) => t.toLowerCase()))
  const excludedUrlSet = new Set(excludeUrls.map((u) => u.trim().toLowerCase()).filter(Boolean))
  const cleanQuery = customQuery?.trim() || ''

  // 1. User specified an anime/manga title -> search Chinese Wikipedia first, then AniList
  if (cleanQuery) {
    const isLatin = /^[a-zA-Z0-9\s,.:?!_-]+$/.test(cleanQuery)
    if (!isLatin) {
      const hits = await searchWikipedia(`${cleanQuery} 動畫`)
      const hit = hits[0]
      if (hit) {
        const ext = await fetchWikipediaExtract(hit.title, 'zh', 1500)
        if (ext) {
          return {
            title: `《${ext.title.replace(/\s*\((動畫|漫畫)\)$/, '')}》`,
            authorOrSource: '動漫探索 · 維基百科作品導覽',
            sourceUrl: ext.sourceUrl,
            excerpt: ext.excerpt,
          }
        }
      }
    }

    const searchRes = await queryAniList(
      `query ($search: String) {
        Page(perPage: 4) {
          media(search: $search, type: ANIME, isAdult: false) {
            id siteUrl averageScore episodes seasonYear genres description(asHtml: false)
            title { native romaji english }
          }
        }
      }`,
      { search: cleanQuery }
    )
    const picked = searchRes.find((m) => m.description && m.description.length > 40)
    if (picked) {
      const displayTitle = picked.title?.native || picked.title?.english || picked.title?.romaji || cleanQuery
      return {
        title: `《${displayTitle}》`,
        authorOrSource: `AniList 動漫庫${picked.averageScore ? ` · 評分 ${picked.averageScore}%` : ''}${
          picked.episodes ? ` · 全 ${picked.episodes} 集` : ''
        }`,
        sourceUrl: picked.siteUrl,
        excerpt: `類型：${picked.genres?.join(' / ') || '動畫'}\n\n劇情簡介：\n${stripHtmlTags(
          picked.description || ''
        ).slice(0, 1200)}`,
      }
    }
  }

  // 2. Autonomous roaming: 55% live trending seasonal anime from AniList, 45% curated Chinese classics
  if (!cleanQuery && Math.random() < 0.55) {
    const trending = await queryAniList(
      `query {
        Page(perPage: 16) {
          media(type: ANIME, sort: TRENDING_DESC, isAdult: false) {
            id siteUrl averageScore episodes seasonYear genres description(asHtml: false)
            title { native romaji english }
          }
        }
      }`
    )
    const candidates = trending.filter((m) => {
      const label = m.title?.native || m.title?.romaji || ''
      const urlKey = (m.siteUrl || '').trim().toLowerCase()
      return (
        label &&
        m.description &&
        m.description.length > 50 &&
        (!urlKey || !excludedUrlSet.has(urlKey)) &&
        !excluded.has(`《${label}》`.toLowerCase()) &&
        !excluded.has(label.toLowerCase())
      )
    })
    if (candidates.length > 0) {
      const pick = candidates[Math.floor(Math.random() * Math.min(6, candidates.length))]
      const titleName = pick.title?.native || pick.title?.english || pick.title?.romaji || '本季熱門新番'
      return {
        title: `《${titleName}》`,
        authorOrSource: `AniList 本季熱門新番${pick.averageScore ? ` · ${pick.averageScore}% 好評` : ''}${
          pick.episodes ? ` · ${pick.episodes} 集` : ''
        }`,
        sourceUrl: pick.siteUrl,
        excerpt: `作品原名：${pick.title?.native || ''} / ${pick.title?.romaji || ''}\n類型：${
          pick.genres?.join('、') || '動畫'
        }\n\n簡介：\n${stripHtmlTags(pick.description || '').slice(0, 1200)}`,
      }
    }
  }

  // 3. Curated classics via Traditional Chinese Wikipedia
  const available = CURATED_ANIME_WIKI.filter(
    (a) =>
      !excluded.has(`《${a.title}》`.toLowerCase()) &&
      !excluded.has(a.title.toLowerCase()) &&
      !excludedUrlSet.has(`https://zh.wikipedia.org/wiki/${encodeURIComponent(a.title)}`.toLowerCase())
  )
  const pool = available.length > 0 ? available : CURATED_ANIME_WIKI
  const chosen = pool[Math.floor(Math.random() * pool.length)]
  const ext = await fetchWikipediaExtract(chosen.title, 'zh', 1500)
  if (ext) {
    return {
      title: `《${ext.title}》`,
      authorOrSource: '經典動漫片單 · 作品導覽',
      sourceUrl: ext.sourceUrl,
      excerpt: ext.excerpt,
    }
  }

  return null
}

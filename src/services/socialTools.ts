import type { FetchedReadingMaterial } from './webTools'

export interface SocialPostCandidate {
  platform: string
  author: string
  text: string
  url: string
  likes: number
  sensitive: boolean
  hasSpoiler: boolean
}

export interface SocialFeedBundle extends FetchedReadingMaterial {
  candidates: SocialPostCandidate[]
}

function stripHtmlToText(html: string): string {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/:[a-zA-Z0-9_+-]+:/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

async function fetchJsonSafe<T>(url: string, timeoutMs = 8000): Promise<T | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Filters out sensitive/NSFW posts, content warnings, pure link spam, very short fragments,
 * and posts already visited in recent readingLogs.
 */
export function filterSafeSocialPosts(
  posts: SocialPostCandidate[],
  excludeUrls: string[] = []
): SocialPostCandidate[] {
  const excluded = new Set(excludeUrls.map((u) => u.trim().toLowerCase()).filter(Boolean))
  const seenUrls = new Set<string>()

  return posts.filter((p) => {
    if (p.sensitive || p.hasSpoiler) return false
    const urlKey = p.url.trim().toLowerCase()
    if (urlKey && (excluded.has(urlKey) || seenUrls.has(urlKey))) return false
    const textWithoutUrls = p.text.replace(/https?:\/\/\S+/g, '').trim()
    if (textWithoutUrls.length < 22) return false
    if (urlKey) seenUrls.add(urlKey)
    return true
  })
}

interface MastodonStatus {
  url?: string
  uri?: string
  content?: string
  sensitive?: boolean
  spoiler_text?: string
  favourites_count?: number
  reblogs_count?: number
  account?: {
    display_name?: string
    acct?: string
  }
}

async function fetchMastodonTrends(
  host: string,
  platformLabel: string
): Promise<SocialPostCandidate[]> {
  const items = await fetchJsonSafe<MastodonStatus[]>(
    `https://${host}/api/v1/trends/statuses?limit=14`,
    7500
  )
  if (!Array.isArray(items)) return []

  return items.map((s) => ({
    platform: platformLabel,
    author: (s.account?.display_name || s.account?.acct || '網友').replace(/:[a-zA-Z0-9_+-]+:/g, '').trim() || '網友',
    text: stripHtmlToText(s.content || '').slice(0, 360),
    url: s.url || s.uri || '',
    likes: (s.favourites_count ?? 0) + (s.reblogs_count ?? 0),
    sensitive: Boolean(s.sensitive),
    hasSpoiler: Boolean(s.spoiler_text && s.spoiler_text.trim().length > 0),
  }))
}

interface BlueskyFeedResponse {
  feed?: Array<{
    post?: {
      uri?: string
      author?: {
        displayName?: string
        handle?: string
      }
      record?: {
        text?: string
      }
      likeCount?: number
      repostCount?: number
      labels?: Array<{ val?: string }>
    }
  }>
}

const NSFW_LABELS = new Set(['porn', 'sexual', 'nudity', 'graphic-media', 'gore', 'nsfw'])

function blueskyUriToWebUrl(uri: string, handle: string): string {
  const rkey = uri.split('/').pop()
  if (!rkey || !handle) return 'https://bsky.app'
  return `https://bsky.app/profile/${handle}/post/${rkey}`
}

async function fetchBlueskyWhatsHot(): Promise<SocialPostCandidate[]> {
  const json = await fetchJsonSafe<BlueskyFeedResponse>(
    'https://public.api.bsky.app/xrpc/app.bsky.feed.getFeed?feed=at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/whats-hot&limit=14',
    7500
  )
  const items = json?.feed ?? []
  return items
    .map((entry) => entry.post)
    .filter((p): p is NonNullable<typeof p> => Boolean(p?.record?.text))
    .map((p) => {
      const handle = p.author?.handle || ''
      const labels = (p.labels ?? []).map((l) => (l.val || '').toLowerCase())
      return {
        platform: 'Bluesky 全球熱門牆',
        author: p.author?.displayName?.trim() || handle || 'Bluesky 網友',
        text: (p.record?.text || '').replace(/\s+/g, ' ').trim().slice(0, 360),
        url: blueskyUriToWebUrl(p.uri || '', handle),
        likes: (p.likeCount ?? 0) + (p.repostCount ?? 0),
        sensitive: labels.some((l) => NSFW_LABELS.has(l)),
        hasSpoiler: false,
      }
    })
}

/**
 * Lets Aibo browse real, public, CORS-open social media timelines (o3o.ca, g0v.social,
 * Bluesky What's Hot, Mastodon global/Japan) with automatic NSFW/spam filtering.
 * Returns a mini-timeline of 3-4 fresh posts so Aibo picks whichever genuinely catches her eye.
 */
export async function fetchSocialFeedToSurf(
  customHint?: string,
  excludeUrls: string[] = []
): Promise<SocialFeedBundle | null> {
  const hint = (customHint || '').trim().toLowerCase()

  type SourceSpec = { id: string; label: string; loader: () => Promise<SocialPostCandidate[]> }
  const sources: SourceSpec[] = [
    { id: 'o3o', label: 'o3o 華語生活社群', loader: () => fetchMastodonTrends('o3o.ca', 'o3o 華語日常社群') },
    { id: 'g0v', label: 'g0v 台灣公開社群', loader: () => fetchMastodonTrends('g0v.social', 'g0v 台灣社群') },
    { id: 'bsky', label: 'Bluesky 全球熱門牆', loader: () => fetchBlueskyWhatsHot() },
    { id: 'mstdn', label: 'Mastodon 全球熱門', loader: () => fetchMastodonTrends('mastodon.social', 'Mastodon 全球熱門') },
    { id: 'jp', label: 'mstdn.jp 日本熱門', loader: () => fetchMastodonTrends('mstdn.jp', 'mstdn.jp 日本社群') },
  ]

  // Pick primary source based on optional hint or weighted everyday preference (60% zh/TW, 40% global/JP)
  let ordered: SourceSpec[]
  if (hint.includes('bsky') || hint.includes('bluesky') || hint.includes('推特')) {
    ordered = [sources[2], sources[0], sources[3]]
  } else if (hint.includes('台灣') || hint.includes('g0v') || hint.includes('脆')) {
    ordered = [sources[1], sources[0], sources[2]]
  } else if (hint.includes('日本') || hint.includes('日文') || hint.includes('jp')) {
    ordered = [sources[4], sources[2], sources[0]]
  } else {
    const r = Math.random()
    if (r < 0.38) ordered = [sources[0], sources[1], sources[2]]
    else if (r < 0.62) ordered = [sources[1], sources[0], sources[2]]
    else if (r < 0.84) ordered = [sources[2], sources[0], sources[3]]
    else ordered = [sources[3], sources[4], sources[0]]
  }

  for (const src of ordered) {
    const raw = await src.loader()
    const safe = filterSafeSocialPosts(raw, excludeUrls)
    if (safe.length === 0) continue

    // If user gave a keyword hint (not just platform name), prioritize matching posts
    const matching =
      hint.length >= 2
        ? safe.filter((p) => p.text.toLowerCase().includes(hint) || p.author.toLowerCase().includes(hint))
        : []

    const pool = matching.length > 0 ? matching : safe
    // Shuffle slightly among top posts so every browse feels fresh
    const topSlice = pool.slice(0, Math.min(8, pool.length))
    for (let i = topSlice.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[topSlice[i], topSlice[j]] = [topSlice[j], topSlice[i]]
    }
    const pickedBatch = topSlice.slice(0, Math.min(4, topSlice.length))
    const lead = pickedBatch[0]

    const timelineText = pickedBatch
      .map(
        (p, idx) =>
          `[貼文 ${idx + 1}] @${p.author}（${p.platform}${p.likes > 0 ? ` · ${p.likes} 互動` : ''}）：\n${p.text}`
      )
      .join('\n\n')

    return {
      title: `滑 ${src.label} 隨筆`,
      authorOrSource: `${src.label} · 即時公開動態牆`,
      sourceUrl: lead.url || undefined,
      excerpt: timelineText,
      candidates: pickedBatch,
    }
  }

  return null
}

import type {
  EpisodicMemory,
  EpisodicMemoryKind,
  ReadingLog,
  SelfBelief,
} from '../types/aibo'
import { createId } from '../utils/id'
import { cosineSimilarity, type EmbeddingResult } from './vectorMemory'

/**
 * Ultra-short 2-line decoder legend injected once into Aibo's system prompt.
 * LLMs decode this telegraphic symbolic syntax natively at ~3x-4x higher memory density
 * while speaking back to the friend in warm, completely natural Traditional Chinese.
 */
export const MEMORY_DSL_LEGEND =
  '[MEM-DSL] @MM/DD#kind[subj]:event>result+detail|q:"quote"|f=emotion|p=pred (ops: >leads +and !not ~vs =is ; internal memory only, ALWAYS reply in natural Traditional Chinese)'

export function formatShortDate(timestamp = Date.now()): string {
  const d = new Date(timestamp)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${mm}/${dd}`
}

/**
 * Sanitizes an LLM-generated DSL string into a tight single-line canonical Aibo-Mem DSL entry.
 */
export function sanitizeDslLine(
  raw: string,
  kind: EpisodicMemoryKind,
  fallbackSubject: string,
  timestamp = Date.now()
): string {
  const dateTag = formatShortDate(timestamp)
  const oneLine = raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 190)

  if (!oneLine) {
    return `@${dateTag}#${kind}[${fallbackSubject.slice(0, 20)}]:noted`
  }

  // Normalize LLM-invented prefixes like "@today#chat[...]", "@now#chat[...]", "@01/11#anime[...]", "@novel[...]"
  const bracketMatch = oneLine.match(/^@[^[\s:]*(\[[^\]]+\]:?.*)$/)
  if (bracketMatch) {
    return `@${dateTag}#${kind}${bracketMatch[1]}`
  }

  const stripped = oneLine.replace(/^@[^:\s]*:/, '').trim()
  return `@${dateTag}#${kind}[${fallbackSubject.slice(0, 20)}]:${stripped}`
}

/**
 * Deterministic high-density fallback encoder (used in Demo mode or when an LLM omits episodeDsl).
 * Strips filler particles and packs subject, details, quotes, and predictions into telegraphic DSL.
 */
export function encodeFallbackDsl(params: {
  kind: EpisodicMemoryKind
  subject: string
  body: string
  extra?: string
  timestamp?: number
}): string {
  const { kind, subject, body, extra, timestamp = Date.now() } = params
  const cleanSubj = subject
    .replace(/[《》「」『』\s]+/g, '')
    .trim()
    .slice(0, 22)
  const compactBody = body
    .replace(/[，。！？、；：「」『』（）()\s]+/g, ';')
    .replace(/(其實|然後|所以|因為|覺得|就是|的話|的時候|而已|一下|有點|蠻|很)/g, '')
    .replace(/;{2,}/g, ';')
    .replace(/^;|;$/g, '')
    .slice(0, 110)

  const extraPart = extra?.trim()
    ? `|p=${extra
        .replace(/[，。！？\s]+/g, ';')
        .replace(/^;|;$/g, '')
        .slice(0, 46)}`
    : ''

  return `@${formatShortDate(timestamp)}#${kind}[${cleanSubj || 'mem'}]:${compactBody}${extraPart}`
}

/**
 * Extracts compact searchable keywords (CJK n-grams + Latin terms + explicit tags)
 * for instant, zero-API-cost episodic recall.
 */
export function extractMemoryKeywords(text: string, explicit: string[] = []): string[] {
  const out = new Set<string>()
  for (const item of explicit) {
    const clean = item.replace(/[《》「」『』【】]/g, '').trim()
    if (clean.length >= 2) out.add(clean.slice(0, 20))
  }

  const lower = text.toLowerCase()
  for (const m of lower.matchAll(/[a-z0-9_]{2,}/g)) {
    if (m[0].length <= 20) out.add(m[0])
  }

  const stop = new Set([
    '什麼',
    '覺得',
    '這個',
    '那個',
    '我們',
    '你們',
    '沒有',
    '可以',
    '怎麼',
    '一下',
    '真的',
    '時候',
    '最近',
    '以前',
    '看過',
    '因為',
    '所以',
    '其實',
    '然後',
    '如果',
    '但是',
  ])
  for (const seg of text.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const s = seg[0]
    if (s.length <= 6 && !stop.has(s)) out.add(s)
    for (let i = 0; i <= s.length - 2; i++) {
      const bi = s.slice(i, i + 2)
      if (!stop.has(bi)) out.add(bi)
      if (i <= s.length - 3) {
        const tri = s.slice(i, i + 3)
        if (!stop.has(tri)) out.add(tri)
      }
    }
  }

  return Array.from(out).slice(0, 32)
}

export function buildEpisodeFromReading(log: ReadingLog): EpisodicMemory {
  const subj = `${log.title.replace(/[《》]/g, '')}${log.episodeLabel ? `:${log.episodeLabel}` : ''}`
  const kind: EpisodicMemoryKind = log.kind === 'anime' ? 'anime' : 'reading'
  const dsl = log.compactDsl?.trim()
    ? sanitizeDslLine(log.compactDsl, kind, subj, log.createdAt)
    : encodeFallbackDsl({
        kind,
        subject: subj,
        body: log.reflection,
        extra: log.nextPrediction,
        timestamp: log.createdAt,
      })

  const sourceChars =
    log.title.length + log.reflection.length + (log.nextPrediction?.length ?? 0) + log.excerpt.length

  return {
    id: createId('ep'),
    kind,
    dsl,
    keywords: extractMemoryKeywords(
      `${log.title} ${log.episodeLabel || ''} ${log.reflection} ${log.nextPrediction || ''}`,
      [log.title.replace(/[《》]/g, '')]
    ),
    gloss: `${log.title}${log.episodeLabel ? `（${log.episodeLabel}）` : ''}：${log.reflection.slice(0, 42)}…`,
    sourceChars,
    salience: log.kind === 'anime' ? 8 : 7,
    createdAt: log.createdAt,
  }
}

export function buildEpisodeFromBelief(belief: SelfBelief): EpisodicMemory {
  const dsl = encodeFallbackDsl({
    kind: 'belief',
    subject: belief.topic.slice(0, 20),
    body: `${belief.stance}`,
    extra: `conf=${belief.confidence}`,
    timestamp: belief.updatedAt,
  })
  return {
    id: createId('ep'),
    kind: 'belief',
    dsl,
    keywords: extractMemoryKeywords(`${belief.topic} ${belief.stance}`, [belief.topic.slice(0, 14)]),
    gloss: `觀點：${belief.topic}`,
    sourceChars: belief.topic.length + belief.question.length + belief.stance.length,
    salience: belief.confidence === 'firm' ? 9 : 7,
    createdAt: belief.updatedAt,
  }
}

/**
 * High-Capacity Hybrid Episodic Recall (256-dim Vector Semantic + Keyword + Salience):
 * Returns up to `recentCount` newest compressed episodes + up to `recallCount` older
 * semantically or lexically matched compressed episodes (up to 20 memories in ~550 tokens!).
 */
export function recallEpisodicMemories(
  episodes: EpisodicMemory[],
  queryText: string,
  recentCount = 10,
  recallCount = 10,
  queryEmbedding?: EmbeddingResult | null
): { recent: EpisodicMemory[]; recalled: EpisodicMemory[]; vectorMatches: number } {
  if (episodes.length === 0) return { recent: [], recalled: [], vectorMatches: 0 }

  const recent = recentCount > 0 ? episodes.slice(-recentCount) : []
  const recentIds = new Set(recent.map((e) => e.id))
  const older = episodes.filter((e) => !recentIds.has(e.id))
  if (older.length === 0 || (!queryText.trim() && !queryEmbedding)) {
    return { recent, recalled: [], vectorMatches: 0 }
  }

  const queryLower = queryText.toLowerCase()
  const qTokens = extractMemoryKeywords(queryText)

  const scored = older
    .map((ep) => {
      const dslLower = ep.dsl.toLowerCase()
      const kwSet = ep.keywords.map((k) => k.toLowerCase())
      let score = ep.salience * 0.15
      let hitVector = false

      // 1. Vector semantic similarity (same embedding space only)
      if (
        queryEmbedding &&
        ep.embedding &&
        ep.embedding.length > 0 &&
        ep.embeddingModel === queryEmbedding.model
      ) {
        const sim = cosineSimilarity(queryEmbedding.vector, ep.embedding)
        if (sim >= 0.42) {
          score += (sim - 0.35) * 28
          hitVector = true
        }
      }

      // 2. Exact keyword & CJK n-gram lexical precision
      for (const kw of kwSet) {
        if (kw.length >= 2 && queryLower.includes(kw)) {
          score += kw.length >= 3 ? 6 : 3.5
        }
      }
      for (const qt of qTokens) {
        if (dslLower.includes(qt)) {
          score += qt.length >= 3 ? 4 : 2
        }
      }

      return { ep, score, hitVector }
    })
    .filter((item) => item.score >= 3.6)
    .sort((a, b) => b.score - a.score || b.ep.createdAt - a.ep.createdAt)
    .slice(0, recallCount)

  return {
    recent,
    recalled: scored.map((item) => item.ep),
    vectorMatches: scored.filter((item) => item.hitVector).length,
  }
}

/**
 * Computes average compression savings and vectorization progress across stored episodes.
 */
export function computeCompressionStats(episodes: EpisodicMemory[]): {
  count: number
  savedPercent: number
  vectorizedCount: number
} {
  if (episodes.length === 0) return { count: 0, savedPercent: 0, vectorizedCount: 0 }
  let totalSource = 0
  let totalCompressed = 0
  let vectorizedCount = 0
  for (const ep of episodes) {
    const compLen = ep.dsl.length
    const srcLen = Math.max(compLen + 20, ep.sourceChars ?? Math.round(compLen * 2.8))
    totalSource += srcLen
    totalCompressed += compLen
    if (ep.embedding && ep.embedding.length > 0) vectorizedCount++
  }
  const saved = totalSource > 0 ? Math.round((1 - totalCompressed / totalSource) * 100) : 0
  return {
    count: episodes.length,
    savedPercent: Math.max(0, Math.min(95, saved)),
    vectorizedCount,
  }
}

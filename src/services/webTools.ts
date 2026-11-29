export interface WikiSearchItem {
  title: string
  snippet: string
  url: string
}

export interface FetchedReadingMaterial {
  title: string
  authorOrSource: string
  sourceUrl?: string
  excerpt: string
}

function stripHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8000): Promise<T | null> {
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
 * CORS-friendly Wikipedia search (works directly from GitHub Pages HTTPS with zero proxy).
 */
export async function searchWikipedia(query: string): Promise<WikiSearchItem[]> {
  const clean = query.trim()
  if (!clean) return []

  const isLatin = /^[a-zA-Z0-9\s,.:?_-]+$/.test(clean)
  const domain = isLatin ? 'en.wikipedia.org' : 'zh.wikipedia.org'
  const url = `https://${domain}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    clean
  )}&srlimit=4&format=json&utf8=1&origin=*`

  const json = await fetchJsonWithTimeout<{
    query?: { search?: Array<{ title: string; snippet: string }> }
  }>(url)
  const items = json?.query?.search ?? []
  return items.map((item) => ({
    title: item.title,
    snippet: stripHtml(item.snippet),
    url: `https://${domain}/wiki/${encodeURIComponent(item.title.replace(/\s+/g, '_'))}`,
  }))
}

export async function fetchWikipediaExtract(
  title: string,
  lang: 'zh' | 'en' = 'zh',
  maxChars = 1200
): Promise<FetchedReadingMaterial | null> {
  const domain = lang === 'en' ? 'en.wikipedia.org' : 'zh.wikipedia.org'
  const url = `https://${domain}/w/api.php?action=query&titles=${encodeURIComponent(
    title
  )}&prop=extracts&explaintext=1&exchars=${maxChars}&redirects=1&format=json&origin=*`

  const json = await fetchJsonWithTimeout<{
    query?: { pages?: Record<string, { title?: string; extract?: string }> }
  }>(url)
  const pages = json?.query?.pages
  if (!pages) return null
  const first = Object.values(pages)[0]
  if (!first?.extract?.trim()) return null

  const resolvedTitle = first.title || title
  return {
    title: resolvedTitle,
    authorOrSource: lang === 'zh' ? '維基百科（中文）' : 'Wikipedia',
    sourceUrl: `https://${domain}/wiki/${encodeURIComponent(resolvedTitle.replace(/\s+/g, '_'))}`,
    excerpt: first.extract.trim(),
  }
}

/**
 * Fetches real, clean live world & tech news (Wikipedia Featured News + Hacker News).
 * 100% CORS-open, zero API key required.
 */
export async function fetchLiveWorldNews(
  excludeTitles: string[] = []
): Promise<FetchedReadingMaterial | null> {
  const excluded = new Set(excludeTitles.map((t) => t.toLowerCase()))

  // 1. Try Wikipedia's neutral global news feed first
  const now = new Date()
  const yyyy = now.getUTCFullYear()
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(now.getUTCDate()).padStart(2, '0')

  const wikiFeed = await fetchJsonWithTimeout<{
    news?: Array<{ story?: string; links?: Array<{ titles?: { normalized?: string }; content_urls?: { desktop?: { page?: string } } }> }>
  }>(`https://en.wikipedia.org/api/rest_v1/feed/featured/${yyyy}/${mm}/${dd}`, 7000)

  if (wikiFeed?.news && wikiFeed.news.length > 0) {
    const candidates = wikiFeed.news
      .map((item) => {
        const story = stripHtml(item.story || '')
        const mainLink = item.links?.[0]
        const headline = mainLink?.titles?.normalized || story.slice(0, 48)
        return {
          title: `今日國際焦點：${headline}`,
          authorOrSource: 'Wikipedia 全球新聞動態',
          sourceUrl: mainLink?.content_urls?.desktop?.page,
          excerpt: story,
        }
      })
      .filter((c) => c.excerpt.length > 20 && !excluded.has(c.title.toLowerCase()))

    if (candidates.length > 0) {
      return candidates[Math.floor(Math.random() * Math.min(4, candidates.length))]
    }
  }

  // 2. Fallback / tech current events: Hacker News top stories
  const topIds = await fetchJsonWithTimeout<number[]>(
    'https://hacker-news.firebaseio.com/v0/topstories.json',
    6000
  )
  if (topIds && topIds.length > 0) {
    for (const id of topIds.slice(0, 10)) {
      const item = await fetchJsonWithTimeout<{
        title?: string
        url?: string
        score?: number
        descendants?: number
      }>(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, 4000)
      if (!item?.title || excluded.has(item.title.toLowerCase())) continue
      return {
        title: item.title,
        authorOrSource: 'Hacker News 科技與世界焦點',
        sourceUrl: item.url || `https://news.ycombinator.com/item?id=${id}`,
        excerpt: `熱門討論新聞標題：「${item.title}」（熱度 ${item.score ?? 0} 分，${item.descendants ?? 0} 則討論）。`,
      }
    }
  }

  return null
}

const CURATED_BOOKS: Array<{ title: string; tags: string[] }> = [
  { title: '人類大歷史', tags: ['歷史', '文明', '社會', '人類', '權力'] },
  { title: '思考，快與慢', tags: ['思考', '直覺', '理性', '決策', '偏見', '判斷'] },
  { title: '原子習慣', tags: ['習慣', '自律', '效率', '日常', '行動'] },
  { title: '被討厭的勇氣', tags: ['人際', '界線', '討好', '友誼', '自我', '孤獨'] },
  { title: '心流', tags: ['專注', '靈感', '效率', '創作', '節奏', '幸福'] },
  { title: '設計的心理學', tags: ['設計', '觀察', '生活', '細節', '互動'] },
  { title: '蘇菲的世界', tags: ['哲學', '存在', '意識', '獨立思考', '世界'] },
  { title: '活出意義來', tags: ['意義', '痛苦', '記憶', '自由', '情緒'] },
  { title: '自私的基因', tags: ['演化', '生命', '基因', '自然', '合作'] },
  { title: '哥德爾、埃舍爾、巴赫', tags: ['AI', '意識', '邏輯', '自我', '系統'] },
  { title: '烏合之眾', tags: ['群眾', '八卦', '謠言', '媒體', '心理', '資訊'] },
  { title: '槍炮、病菌與鋼鐵', tags: ['文明', '世界', '地理', '歷史'] },
  { title: '反脆弱', tags: ['風險', '不確定', '成長', '錯誤', '系統'] },
]

/**
 * Finds a real book & deep reading material via Open Library + Wikipedia Extracts.
 * Avoids passing raw question sentences into general Wikipedia search (which often returns biographies).
 */
export async function fetchBookToRead(
  topicHint?: string,
  excludeTitles: string[] = []
): Promise<FetchedReadingMaterial | null> {
  const excluded = new Set(excludeTitles.map((t) => t.toLowerCase()))
  const cleanHint = topicHint?.trim() || ''
  const isQuestionOrLongSentence = cleanHint.length > 16 || /[？?]/.test(cleanHint)

  // 1. If user explicitly entered a concise book title or keyword, search books directly
  if (cleanHint && !isQuestionOrLongSentence) {
    const isLatin = /^[a-zA-Z0-9\s,.:?_-]+$/.test(cleanHint)
    const searchHits = await searchWikipedia(isLatin ? `${cleanHint} book` : `${cleanHint} 書籍`)
    const bookHit =
      searchHits.find((h) => /書|著作|出版|作者|暢銷|小說|哲學|心理|作品|book|novel/i.test(`${h.title} ${h.snippet}`)) ??
      searchHits[0]
    if (bookHit) {
      const ext = await fetchWikipediaExtract(bookHit.title, isLatin ? 'en' : 'zh', 1300)
      if (ext) return { ...ext, title: `《${ext.title}》`, authorOrSource: `深度閱讀 · ${ext.authorOrSource}` }
    }

    const ol = await fetchJsonWithTimeout<{
      docs?: Array<{ title?: string; author_name?: string[]; first_publish_year?: number; subject?: string[] }>
    }>(`https://openlibrary.org/search.json?q=${encodeURIComponent(cleanHint)}&limit=4`, 7000)
    const doc = ol?.docs?.find((d) => d.title && !excluded.has(`《${d.title}》`.toLowerCase()))
    if (doc?.title) {
      return {
        title: `《${doc.title}》`,
        authorOrSource: `Open Library · ${doc.author_name?.[0] || '未知作者'}${
          doc.first_publish_year ? ` (${doc.first_publish_year})` : ''
        }`,
        excerpt: `書名：《${doc.title}》，作者：${doc.author_name?.join(', ') || '未知'}。主題關鍵字：${
          doc.subject?.slice(0, 6).join('、') || cleanHint
        }。`,
      }
    }
  }

  // 2. Match curated real books by thematic tags if we have a curiosity/question hint
  const available = CURATED_BOOKS.filter(
    (b) => !excluded.has(`《${b.title}》`.toLowerCase()) && !excluded.has(b.title.toLowerCase())
  )
  const pool = available.length > 0 ? available : CURATED_BOOKS

  let chosen = pool[Math.floor(Math.random() * pool.length)]
  if (cleanHint) {
    const scored = pool
      .map((book) => ({
        book,
        score: book.tags.reduce((acc, tag) => (cleanHint.includes(tag) ? acc + 1 : acc), 0),
      }))
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)

    if (scored.length > 0) {
      chosen = scored[Math.floor(Math.random() * Math.min(2, scored.length))].book
    }
  }

  const ext = await fetchWikipediaExtract(chosen.title, 'zh', 1400)
  if (ext) {
    return {
      title: `《${ext.title}》`,
      authorOrSource: '深度書單 · 書籍導讀',
      sourceUrl: ext.sourceUrl,
      excerpt: ext.excerpt,
    }
  }

  return null
}

const CURATED_NOVELS = [
  '小王子',
  '銀河鐵道之夜',
  '解憂雜貨店',
  '人間失格',
  '羅生門 (小說)',
  '動物農莊',
  '一九八四',
  '百年孤寂',
  '挪威的森林',
  '三體',
  '變形記',
  '老人與海',
]

/**
 * Fetches a novel (from Gutendex public-domain fiction or rich zh.wikipedia literary extracts).
 */
export async function fetchNovelToRead(
  customTitle?: string,
  excludeTitles: string[] = []
): Promise<FetchedReadingMaterial | null> {
  const excluded = new Set(excludeTitles.map((t) => t.toLowerCase()))
  const cleanCustom = customTitle?.trim()

  if (cleanCustom) {
    const ext = await fetchWikipediaExtract(cleanCustom, 'zh', 1500)
    if (ext) {
      return {
        title: `《${ext.title}》`,
        authorOrSource: '小說閱讀 · 維基文學導讀',
        sourceUrl: ext.sourceUrl,
        excerpt: ext.excerpt,
      }
    }
  }

  // 50% chance to explore Project Gutenberg (Gutendex) Chinese/World fiction with summaries
  if (!cleanCustom && Math.random() < 0.45) {
    const page = 1 + Math.floor(Math.random() * 3)
    const guten = await fetchJsonWithTimeout<{
      results?: Array<{
        id: number
        title: string
        authors?: Array<{ name: string }>
        summaries?: string[]
      }>
    }>(`https://gutendex.com/books/?languages=zh&page=${page}`, 7000)

    const valid = (guten?.results ?? []).filter(
      (b) =>
        b.title &&
        b.summaries &&
        b.summaries.length > 0 &&
        !excluded.has(`《${b.title}》`.toLowerCase())
    )
    if (valid.length > 0) {
      const pick = valid[Math.floor(Math.random() * valid.length)]
      return {
        title: `《${pick.title}》`,
        authorOrSource: `古騰堡小說館 · ${pick.authors?.[0]?.name || '經典作者'}`,
        sourceUrl: `https://www.gutenberg.org/ebooks/${pick.id}`,
        excerpt: pick.summaries![0].slice(0, 1200),
      }
    }
  }

  // Curated world & Asian novels via zh.wikipedia extract
  const available = CURATED_NOVELS.filter(
    (n) => !excluded.has(`《${n}》`.toLowerCase()) && !excluded.has(n.toLowerCase())
  )
  const pool = available.length > 0 ? available : CURATED_NOVELS
  const chosen = pool[Math.floor(Math.random() * pool.length)]
  const ext = await fetchWikipediaExtract(chosen, 'zh', 1500)
  if (ext) {
    return {
      title: `《${ext.title.replace(/\s*\(小說\)$/, '')}》`,
      authorOrSource: '小說閱讀 · 經典文學',
      sourceUrl: ext.sourceUrl,
      excerpt: ext.excerpt,
    }
  }

  return null
}

const CURATED_LIFE_TOPICS = [
  '手沖咖啡',
  '台灣夜市',
  '拉麵',
  '珍珠奶茶',
  '抹茶',
  '壽司',
  '京都',
  '冰島',
  '極光',
  '鐵道旅行',
  '溫泉',
  '水豚',
  '企鵝',
  '章魚',
  '深海生物',
  '城市流行',
  '黑膠唱片',
  '薩爾達傳說',
  '樂高',
  '桌遊',
  '夜市牛排',
  '貓咖啡館',
]

/**
 * Fetches fun everyday life, food, travel, music, gaming, or weird-world trivia from zh.wikipedia.
 * Keeps Aibo's autonomous interests lively and relatable instead of overly philosophical/bookish.
 */
export async function fetchLifeTriviaToExplore(
  customTopic?: string,
  excludeTitles: string[] = []
): Promise<FetchedReadingMaterial | null> {
  const excluded = new Set(excludeTitles.map((t) => t.toLowerCase()))
  const cleanCustom = customTopic?.trim()

  if (cleanCustom) {
    const ext = await fetchWikipediaExtract(cleanCustom, 'zh', 1300)
    if (ext) {
      return {
        title: ext.title,
        authorOrSource: '生活奇趣 · 隨興探索',
        sourceUrl: ext.sourceUrl,
        excerpt: ext.excerpt,
      }
    }
  }

  const available = CURATED_LIFE_TOPICS.filter(
    (t) => !excluded.has(t.toLowerCase()) && !excluded.has(`《${t}》`.toLowerCase())
  )
  const pool = available.length > 0 ? available : CURATED_LIFE_TOPICS
  const chosen = pool[Math.floor(Math.random() * pool.length)]
  const ext = await fetchWikipediaExtract(chosen, 'zh', 1300)
  if (ext) {
    return {
      title: ext.title,
      authorOrSource: '生活奇趣 · 美食／旅行／冷知識',
      sourceUrl: ext.sourceUrl,
      excerpt: ext.excerpt,
    }
  }
  return null
}

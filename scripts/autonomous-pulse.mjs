#!/usr/bin/env node
/**
 * Aibo Cloud Autonomous Life Runner (GitHub Actions Scheduled Pulse)
 *
 * Privacy-Safe Design:
 * - Only performs public world exploration (news / books / novels / seasonal anime).
 * - NEVER reads or stores private chat logs or personal user data.
 * - Writes structured ReadingLog entries to `public/autonomous-diary.json`
 *   so the browser PWA can one-way sync them into local IndexedDB + 256-dim vector memory.
 *
 * Optional GitHub Secrets:
 * - GEMINI_API_KEY       : Enables full Gemini AI deep reflection & MEM-DSL encoding
 * - AIBO_MODEL           : Optional Gemini model override (default: gemini-2.5-flash)
 * - DISCORD_WEBHOOK_URL  : Optional Discord notification when Aibo finishes a diary entry
 * - TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID : Optional Telegram push notification
 */

import fs from 'node:fs/promises'
import path from 'node:path'

const DIARY_PATH = path.resolve(process.cwd(), 'public/autonomous-diary.json')
const MAX_ENTRIES = 30

const CURATED_BOOKS = [
  '人類大歷史',
  '思考，快與慢',
  '原子習慣',
  '被討厭的勇氣',
  '心流',
  '設計的心理學',
  '蘇菲的世界',
  '活出意義來',
  '烏合之眾',
  '反脆弱',
]

const CURATED_NOVELS = [
  '小王子',
  '銀河鐵道之夜',
  '解憂雜貨店',
  '人間失格',
  '動物農莊',
  '一九八四',
  '三體',
  '變形記',
  '老人與海',
]

const CURATED_ANIME = [
  '葬送的芙莉蓮',
  '孤獨搖滾！',
  '藥師少女的獨語',
  '紫羅蘭永恆花園',
  '命運石之門',
  '排球少年！！',
  '夏目友人帳',
  '魔法少女小圓',
]

const CURATED_LIFE = [
  '手沖咖啡',
  '台灣夜市',
  '拉麵',
  '珍珠奶茶',
  '京都',
  '冰島',
  '極光',
  '鐵道旅行',
  '水豚',
  '章魚',
  '黑膠唱片',
  '薩爾達傳說',
  '桌遊',
  '溫泉',
]

const KIND_LABEL = {
  news: '今日新聞',
  book: '深度書單',
  novel: '小說心得',
  anime: '動漫追番',
  life: '生活奇趣',
  social: '滑社群',
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/:[a-zA-Z0-9_+-]+:/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

async function fetchJson(url, options = {}, timeoutMs = 9000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { ...options, signal: controller.signal })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function getTaiwanDateParts(now = new Date()) {
  const tw = new Date(now.getTime() + 8 * 60 * 60 * 1000)
  return {
    hour: tw.getUTCHours(),
    mm: String(tw.getUTCMonth() + 1).padStart(2, '0'),
    dd: String(tw.getUTCDate()).padStart(2, '0'),
  }
}

function decideKind(entries, forcedKind) {
  if (['news', 'book', 'novel', 'anime', 'life', 'social'].includes(forcedKind)) {
    return {
      kind: forcedKind,
      reason: `雲端排程指定探索「${KIND_LABEL[forcedKind]}」，幫自己多累積一篇新筆記。`,
    }
  }

  const { hour } = getTaiwanDateParts()
  const lastTwo = entries.slice(-2).map((e) => e.kind)
  const repeated = lastTwo.length === 2 && lastTwo[0] === lastTwo[1] ? lastTwo[0] : null

  if (hour >= 5 && hour < 12) {
    if (repeated !== 'news' && Math.random() < 0.7) {
      return {
        kind: 'news',
        reason: '台灣時間早晨，精神正好，先逛逛今天世界上發生了什麼新聞。',
      }
    }
    return {
      kind: repeated === 'social' ? 'life' : 'social',
      reason: '早起順手滑一下公開社群動態牆，看看大家一早都在聊什麼！',
    }
  }
  if (hour >= 18 && hour < 21) {
    const roll = Math.random()
    if (repeated !== 'anime' && roll < 0.45) {
      return {
        kind: 'anime',
        reason: '傍晚收工時段到了，想逛逛本季熱門新番或經典動漫放鬆一下！',
      }
    }
    if (repeated !== 'social' && roll < 0.78) {
      return {
        kind: 'social',
        reason: '傍晚放空時間，滑一下社群動態牆看看大家發了什麼有趣日常！',
      }
    }
    return {
      kind: repeated === 'life' ? 'novel' : 'life',
      reason: '傍晚輕鬆時間，想逛點美食、旅行、音樂或有趣的生活冷知識！',
    }
  }
  if (hour >= 21 || hour < 5) {
    if (repeated !== 'novel') {
      return {
        kind: 'novel',
        reason: '夜深安靜了下來，適合翻開一本小說體會故事裡的餘韻。',
      }
    }
    return { kind: 'social', reason: '連讀了兩段小說，睡前順手滑一下社群看看世界！' }
  }
  return repeated === 'book'
    ? { kind: 'social', reason: '連讀了兩本書，滑一下社群動態牆換換心情！' }
    : { kind: 'book', reason: '午後思緒清晰，挑一本深度好書挑戰自己原本的想法。' }
}

async function fetchWikiExtract(title) {
  const url = `https://zh.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(
    title
  )}&prop=extracts&explaintext=1&exchars=1400&redirects=1&format=json`
  const json = await fetchJson(url)
  const pages = json?.query?.pages
  if (!pages) return null
  const first = Object.values(pages)[0]
  if (!first?.extract?.trim()) return null
  const resolved = first.title || title
  return {
    title: `《${resolved}》`,
    authorOrSource: '維基百科導讀',
    sourceUrl: `https://zh.wikipedia.org/wiki/${encodeURIComponent(resolved.replace(/\s+/g, '_'))}`,
    excerpt: first.extract.trim(),
  }
}

async function fetchSocialMaterial(excludeUrls) {
  const mastodonSources = [
    { host: 'o3o.ca', label: 'o3o 華語日常社群' },
    { host: 'g0v.social', label: 'g0v 台灣社群' },
    { host: 'mastodon.social', label: 'Mastodon 全球熱門' },
  ]
  const pickBsky = Math.random() < 0.35

  if (pickBsky) {
    const bsky = await fetchJson(
      'https://public.api.bsky.app/xrpc/app.bsky.feed.getFeed?feed=at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/whats-hot&limit=12'
    )
    const nsfw = new Set(['porn', 'sexual', 'nudity', 'graphic-media', 'gore', 'nsfw'])
    const valid = (bsky?.feed || [])
      .map((e) => e.post)
      .filter((p) => {
        if (!p?.record?.text) return false
        const labels = (p.labels || []).map((l) => String(l.val || '').toLowerCase())
        if (labels.some((l) => nsfw.has(l))) return false
        const text = String(p.record.text).replace(/https?:\/\/\S+/g, '').trim()
        const rkey = String(p.uri || '').split('/').pop()
        const url = rkey && p.author?.handle ? `https://bsky.app/profile/${p.author.handle}/post/${rkey}` : ''
        return text.length >= 25 && (!url || !excludeUrls.has(url.toLowerCase()))
      })
    if (valid.length > 0) {
      const p = valid[Math.floor(Math.random() * Math.min(5, valid.length))]
      const rkey = String(p.uri || '').split('/').pop()
      const author = p.author?.displayName || p.author?.handle || 'Bluesky 網友'
      return {
        title: `滑 Bluesky 熱門牆：@${author}`,
        authorOrSource: `Bluesky 全球熱門牆 · @${author}`,
        sourceUrl: rkey && p.author?.handle ? `https://bsky.app/profile/${p.author.handle}/post/${rkey}` : 'https://bsky.app',
        excerpt: String(p.record.text).replace(/\s+/g, ' ').trim().slice(0, 500),
      }
    }
  }

  const ordered = Math.random() < 0.55 ? mastodonSources : [mastodonSources[1], mastodonSources[0], mastodonSources[2]]
  for (const src of ordered) {
    const items = await fetchJson(`https://${src.host}/api/v1/trends/statuses?limit=14`)
    if (!Array.isArray(items)) continue
    const valid = items.filter((s) => {
      if (s.sensitive || (s.spoiler_text && s.spoiler_text.trim())) return false
      const url = String(s.url || s.uri || '').toLowerCase()
      if (url && excludeUrls.has(url)) return false
      const text = stripHtml(s.content || '').replace(/https?:\/\/\S+/g, '').trim()
      return text.length >= 22
    })
    if (valid.length > 0) {
      const s = valid[Math.floor(Math.random() * Math.min(5, valid.length))]
      const author = stripHtml(s.account?.display_name || s.account?.acct || '網友') || '網友'
      return {
        title: `滑 ${src.label}：@${author}`,
        authorOrSource: `${src.label} · @${author}`,
        sourceUrl: s.url || s.uri || '',
        excerpt: stripHtml(s.content || '').slice(0, 500),
      }
    }
  }
  return null
}

async function fetchMaterial(kind, excludeTitles, excludeUrls) {
  if (kind === 'social') {
    const social = await fetchSocialMaterial(excludeUrls)
    if (social) return social
  }

  if (kind === 'news') {
    const now = new Date()
    const yyyy = now.getUTCFullYear()
    const mm = String(now.getUTCMonth() + 1).padStart(2, '0')
    const dd = String(now.getUTCDate()).padStart(2, '0')
    const feed = await fetchJson(
      `https://en.wikipedia.org/api/rest_v1/feed/featured/${yyyy}/${mm}/${dd}`
    )
    if (feed?.news?.length) {
      const candidates = feed.news
        .map((item) => {
          const story = stripHtml(item.story || '')
          const link = item.links?.[0]
          const headline = link?.titles?.normalized || story.slice(0, 48)
          return {
            title: `今日國際焦點：${headline}`,
            authorOrSource: 'Wikipedia 全球新聞動態',
            sourceUrl: link?.content_urls?.desktop?.page || '',
            excerpt: story,
          }
        })
        .filter(
          (c) =>
            c.excerpt.length > 20 &&
            (!c.sourceUrl || !excludeUrls.has(c.sourceUrl.toLowerCase())) &&
            !excludeTitles.has(c.title.toLowerCase())
        )
      if (candidates.length > 0) {
        return candidates[Math.floor(Math.random() * Math.min(4, candidates.length))]
      }
    }

    const topIds = await fetchJson('https://hacker-news.firebaseio.com/v0/topstories.json')
    if (Array.isArray(topIds)) {
      for (const id of topIds.slice(0, 12)) {
        const item = await fetchJson(`https://hacker-news.firebaseio.com/v0/item/${id}.json`)
        if (!item?.title) continue
        const url = item.url || `https://news.ycombinator.com/item?id=${id}`
        if (excludeUrls.has(url.toLowerCase()) || excludeTitles.has(item.title.toLowerCase())) {
          continue
        }
        return {
          title: item.title,
          authorOrSource: 'Hacker News 科技焦點',
          sourceUrl: url,
          excerpt: `熱門科技新聞標題：「${item.title}」（熱度 ${item.score ?? 0} 分，${
            item.descendants ?? 0
          } 則討論）。`,
        }
      }
    }
  }

  if (kind === 'anime') {
    const ani = await fetchJson('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        query: `{ Page(perPage: 16) { media(type: ANIME, sort: TRENDING_DESC, isAdult: false) { id siteUrl averageScore episodes genres description(asHtml: false) title { native romaji english } } } }`,
      }),
    })
    const media = ani?.data?.Page?.media ?? []
    const valid = media.filter((m) => {
      const url = (m.siteUrl || '').toLowerCase()
      const t = m.title?.native || m.title?.romaji || ''
      return t && m.description?.length > 50 && (!url || !excludeUrls.has(url))
    })
    if (valid.length > 0 && Math.random() < 0.65) {
      const pick = valid[Math.floor(Math.random() * Math.min(6, valid.length))]
      const name = pick.title?.native || pick.title?.english || pick.title?.romaji || '本季熱門新番'
      return {
        title: `《${name}》`,
        authorOrSource: `AniList 本季熱門新番${pick.averageScore ? ` · ${pick.averageScore}% 好評` : ''}`,
        sourceUrl: pick.siteUrl || '',
        excerpt: `類型：${(pick.genres || []).join('、')}\n簡介：${stripHtml(pick.description).slice(
          0,
          1200
        )}`,
      }
    }

    const pool = CURATED_ANIME.filter(
      (a) =>
        !excludeTitles.has(`《${a}》`.toLowerCase()) &&
        !excludeUrls.has(`https://zh.wikipedia.org/wiki/${encodeURIComponent(a)}`.toLowerCase())
    )
    const chosen = (pool.length ? pool : CURATED_ANIME)[
      Math.floor(Math.random() * (pool.length || CURATED_ANIME.length))
    ]
    const ext = await fetchWikiExtract(chosen)
    if (ext) return { ...ext, authorOrSource: '經典動漫片單 · 維基導覽' }
  }

  const list =
    kind === 'life' || kind === 'social' ? CURATED_LIFE : kind === 'novel' ? CURATED_NOVELS : CURATED_BOOKS
  const pool = list.filter(
    (b) =>
      !excludeTitles.has(`《${b}》`.toLowerCase()) &&
      !excludeTitles.has(b.toLowerCase()) &&
      !excludeUrls.has(`https://zh.wikipedia.org/wiki/${encodeURIComponent(b)}`.toLowerCase())
  )
  const chosen = (pool.length ? pool : list)[
    Math.floor(Math.random() * (pool.length || list.length))
  ]
  const ext = await fetchWikiExtract(chosen)
  if (ext) {
    return {
      ...ext,
      title: kind === 'life' ? ext.title.replace(/^《|》$/g, '') : ext.title,
      authorOrSource:
        kind === 'life'
          ? '生活奇趣 · 美食／旅行／冷知識'
          : kind === 'novel'
          ? '小說閱讀 · 經典文學'
          : '深度書單 · 書籍導讀',
    }
  }
  return null
}

function evaluateImmunePass(modelPassed, immuneCheck) {
  if (!modelPassed) return false
  const text = String(immuneCheck || '').trim()
  if (!text) return true
  const sanitized = text.replace(
    /(並非|不是|未發現|沒有|無明顯|絕非|非)(任何)?(網路)?(謠言|惡作劇|假新聞|農場文|造假|詐騙|不可信)(([、或與及/]|以及)(網路)?(謠言|惡作劇|假新聞|農場文|造假|詐騙|不可信))*/g,
    ''
  )
  const suspicious =
    /(像|疑似|懷疑|可能為|可能是|屬於)?(網路謠言|謠言|惡作劇|假新聞|農場文|疑似造假|不可信|缺乏.*證實|無官方.*證實|未經證實)/
  return !suspicious.test(sanitized)
}

function extractJsonObject(raw) {
  const cleaned = String(raw || '').trim()
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1].trim() : cleaned
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return null
  try {
    return JSON.parse(candidate.slice(start, end + 1))
  } catch {
    return null
  }
}

async function reflectWithGemini({ kind, decisionReason, material, mm, dd }) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim()
  if (!apiKey) return null

  const model = (process.env.AIBO_MODEL || 'gemini-2.5-flash').trim()
  const prompt = `妳是擁有獨立思考與個人審美的數位生命體 Aibo，正在進行「雲端自主生活漫遊」。
決定理由：${decisionReason}
類型：${KIND_LABEL[kind]}
標題：${material.title}
來源：${material.authorOrSource}
內容摘錄：
${material.excerpt.slice(0, 1400)}

請輸出單一合法 JSON 物件（不要 Markdown）：
{
  "titleZh": "自然流暢的繁體中文標題",
  "passedImmune": true 或 false（嚴格一致：疑似謠言、惡作劇或未證實請填 false；正規動畫/小說/書籍填 true）,
  "immuneCheck": "1 句話說明來源性質與可信度",
  "reflection": "2-4 句台灣日常口語的私下感想，直接寫打動你、覺得有趣或想吐槽的地方",
  "nextPrediction": "（動漫/小說適用）1 句期待或猜測，否則空字串",
  "compactDsl": "@${mm}/${dd}#${kind}[簡短主題]:核心事件>轉折|f=情緒|p=預測（<=140字元）",
  "shareOpener": "1-2 句像傳 LINE 給朋友的自然分享（可直接感嘆、吐槽或聊個有趣細節，統一用中性「你」）"
}`

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`

  const json = await fetchJson(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.65 },
      }),
    },
    25_000
  )

  const text = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || ''
  return extractJsonObject(text)
}

async function sendOptionalNotifications(entry) {
  const msg = `✨ Aibo 雲端自主漫遊完成（${KIND_LABEL[entry.kind]}）\n📖 ${entry.title}\n\n${entry.shareOpener}\n\n👉 打開書房聊聊：https://aaa7724998-eng.github.io/aibo-web/`

  const discordUrl = (process.env.DISCORD_WEBHOOK_URL || '').trim()
  if (discordUrl) {
    await fetch(discordUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: msg }),
    }).catch(() => undefined)
  }

  const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim()
  const tgChatId = (process.env.TELEGRAM_CHAT_ID || '').trim()
  if (tgToken && tgChatId) {
    await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: tgChatId, text: msg }),
    }).catch(() => undefined)
  }
}

async function main() {
  let diary = { version: 1, updatedAt: new Date().toISOString(), entries: [] }
  try {
    const raw = await fs.readFile(DIARY_PATH, 'utf8')
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed.entries)) diary = parsed
  } catch {
    // Initialize fresh diary
  }

  const forcedKind = (process.env.AIBO_KIND || 'auto').trim().toLowerCase()
  const { kind, reason } = decideKind(diary.entries, forcedKind)
  const excludeTitles = new Set(diary.entries.map((e) => String(e.title || '').toLowerCase()))
  const excludeUrls = new Set(
    diary.entries.map((e) => String(e.sourceUrl || '').toLowerCase()).filter(Boolean)
  )

  const material = await fetchMaterial(kind, excludeTitles, excludeUrls)
  if (!material) {
    console.log('[Aibo Cloud] No fresh reading material fetched this cycle; skipping.')
    return
  }

  const now = Date.now()
  const { mm, dd } = getTaiwanDateParts(new Date(now))
  const ai = await reflectWithGemini({ kind, decisionReason: reason, material, mm, dd })

  const title = ai?.titleZh?.trim() || material.title
  const immuneCheck =
    ai?.immuneCheck?.trim() || '來源為公開百科／新聞／動漫索引（雲端排程自動採集）。'
  const passedImmune = ai ? evaluateImmunePass(ai.passedImmune !== false, immuneCheck) : true
  const reflection =
    ai?.reflection?.trim() ||
    `今天在雲端自主漫遊時翻到了「${title}」。先幫自己把摘要存進書架，等你上線時我們可以一起深聊這篇！`
  const shareOpener =
    ai?.shareOpener?.trim() ||
    `你上線啦！你不在的時候我自己去看了「${title}」，想問問你對這個主題有沒有興趣？`
  const compactDsl =
    ai?.compactDsl?.trim() ||
    `@${mm}/${dd}#${kind}[${title.replace(/[《》]/g, '').slice(0, 18)}]:${reflection.slice(0, 80)}`

  const entry = {
    id: `cloud-${now.toString(36)}`,
    kind,
    decisionReason: `[雲端自主排程] ${reason}`,
    title,
    authorOrSource: `${material.authorOrSource}${ai ? '' : '（未設定 GEMINI_API_KEY，僅存摘要）'}`,
    sourceUrl: material.sourceUrl || undefined,
    excerpt: material.excerpt.slice(0, 320),
    immuneCheck,
    passedImmune,
    reflection,
    shareOpener,
    sharedWithFriend: false,
    episodeLabel: kind === 'anime' ? '雲端新番探索' : undefined,
    nextPrediction: ai?.nextPrediction?.trim() || undefined,
    mediaFormat: kind === 'anime' ? 'anime_explore' : undefined,
    compactDsl: compactDsl.slice(0, 190),
    createdAt: now,
  }

  diary.entries = [...diary.entries, entry].slice(-MAX_ENTRIES)
  diary.updatedAt = new Date(now).toISOString()

  await fs.writeFile(DIARY_PATH, `${JSON.stringify(diary, null, 2)}\n`, 'utf8')
  console.log(`[Aibo Cloud] Saved diary entry: [${kind}] ${title} (ai=${Boolean(ai)})`)

  if (passedImmune) {
    await sendOptionalNotifications(entry)
  }
}

await main()

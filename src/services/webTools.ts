export interface WikiSearchItem {
  title: string
  snippet: string
  url: string
}

/**
 * CORS-friendly Wikipedia search (works directly from GitHub Pages HTTPS with zero proxy!).
 */
export async function searchWikipedia(query: string): Promise<WikiSearchItem[]> {
  const clean = query.trim()
  if (!clean) return []

  const isLatin = /^[a-zA-Z0-9\s,.:?_-]+$/.test(clean)
  const domain = isLatin ? 'en.wikipedia.org' : 'zh.wikipedia.org'
  const url = `https://${domain}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    clean
  )}&srlimit=4&format=json&utf8=1&origin=*`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)

  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) return []
    const json = (await res.json()) as {
      query?: { search?: Array<{ title: string; snippet: string }> }
    }
    const items = json.query?.search ?? []
    return items.map((item) => ({
      title: item.title,
      snippet: item.snippet.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim(),
      url: `https://${domain}/wiki/${encodeURIComponent(item.title.replace(/\s+/g, '_'))}`,
    }))
  } catch {
    return []
  } finally {
    clearTimeout(timer)
  }
}

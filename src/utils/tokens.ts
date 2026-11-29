const CJK_REGEX = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/g

export function estimateTokens(text: string): number {
  if (!text) return 0
  const cjkMatches = text.match(CJK_REGEX)
  const cjkCount = cjkMatches ? cjkMatches.length : 0
  const nonCjkCount = Math.max(0, text.length - cjkCount)
  return Math.ceil(cjkCount * 1.5 + nonCjkCount * 0.28)
}

export function formatCompactNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`
  if (n >= 1_000) return `${(n / 1_000).toFixed(2)}K`
  return String(n)
}

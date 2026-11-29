import { PROVIDERS } from '../config/providers'
import type { AppSettings, EpisodicMemory } from '../types/aibo'
import { shouldUseDemoMode } from './aiClient'

export const VECTOR_DIMENSIONS = 256

export interface EmbeddingResult {
  vector: number[]
  model: string
}

function normalizeBaseUrl(raw: string, fallback: string): string {
  const clean = (raw || fallback).trim().replace(/\/+$/, '')
  return clean || fallback
}

/**
 * L2-normalizes a vector and rounds to 4 decimals (~1 KB per 256-dim vector).
 */
export function normalizeVector(raw: number[]): number[] {
  let normSq = 0
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i]
    if (Number.isFinite(v)) normSq += v * v
  }
  const norm = Math.sqrt(normSq)
  if (norm === 0) return raw.map(() => 0)
  return raw.map((v) => Math.round((v / norm) * 10_000) / 10_000)
}

/**
 * Exact cosine similarity between two equal-length vectors (-1..1).
 * Runs in <0.002ms per pair in browser JS.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let magA = 0
  let magB = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    magA += a[i] * a[i]
    magB += b[i] * b[i]
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB)
  return denom > 0 ? dot / denom : 0
}

/**
 * Resolves which provider will supply embeddings (prefers active provider if Gemini/OpenAI,
 * otherwise falls back to whichever of Gemini or OpenAI has an API key configured).
 */
export function getAvailableEmbeddingProvider(
  settings: AppSettings
): 'gemini' | 'openai' | null {
  if (settings.demoMode) return null
  if (settings.activeProvider === 'gemini' && settings.providers.gemini.apiKey.trim()) {
    return 'gemini'
  }
  if (settings.activeProvider === 'openai' && settings.providers.openai.apiKey.trim()) {
    return 'openai'
  }
  if (settings.providers.gemini.apiKey.trim()) return 'gemini'
  if (settings.providers.openai.apiKey.trim()) return 'openai'
  return null
}

async function fetchGeminiEmbedding(
  text: string,
  apiKey: string,
  baseUrl: string,
  taskType: 'query' | 'document',
  signal: AbortSignal
): Promise<EmbeddingResult | null> {
  const models = ['gemini-embedding-001', 'text-embedding-004']
  for (const model of models) {
    try {
      const endpoint = `${baseUrl}/v1beta/models/${model}:embedContent?key=${encodeURIComponent(
        apiKey
      )}`
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          content: { parts: [{ text }] },
          taskType: taskType === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT',
          outputDimensionality: VECTOR_DIMENSIONS,
        }),
      })
      if (!res.ok) {
        if (res.status === 404) continue
        return null
      }
      const json = (await res.json()) as { embedding?: { values?: number[] } }
      const values = json?.embedding?.values
      if (Array.isArray(values) && values.length > 0) {
        return {
          vector: normalizeVector(values),
          model: `gemini:${model}`,
        }
      }
    } catch {
      return null
    }
  }
  return null
}

async function fetchOpenAiEmbedding(
  text: string,
  apiKey: string,
  baseUrl: string,
  signal: AbortSignal
): Promise<EmbeddingResult | null> {
  const model = 'text-embedding-3-small'
  try {
    const res = await fetch(`${baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal,
      body: JSON.stringify({
        model,
        input: text,
        dimensions: VECTOR_DIMENSIONS,
      }),
    })
    if (!res.ok) return null
    const json = (await res.json()) as { data?: Array<{ embedding?: number[] }> }
    const values = json?.data?.[0]?.embedding
    if (Array.isArray(values) && values.length > 0) {
      return {
        vector: normalizeVector(values),
        model: `openai:${model}`,
      }
    }
    return null
  } catch {
    return null
  }
}

/**
 * Generates a compact 256-dim semantic vector using the user's configured Gemini or OpenAI API key.
 * Gracefully returns null in Demo mode, offline, or when only Claude is configured.
 */
export async function embedText(
  text: string,
  settings: AppSettings,
  taskType: 'query' | 'document' = 'document',
  timeoutMs = taskType === 'query' ? 3500 : 8000
): Promise<EmbeddingResult | null> {
  const clean = text.trim().slice(0, 1200)
  if (!clean || shouldUseDemoMode(settings)) return null

  const provider = getAvailableEmbeddingProvider(settings)
  if (!provider) return null

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    if (provider === 'gemini') {
      const cfg = settings.providers.gemini
      const baseUrl = normalizeBaseUrl(cfg.baseUrl, PROVIDERS.gemini.defaultBaseUrl)
      return await fetchGeminiEmbedding(clean, cfg.apiKey.trim(), baseUrl, taskType, controller.signal)
    }

    const cfg = settings.providers.openai
    const baseUrl = normalizeBaseUrl(cfg.baseUrl, PROVIDERS.openai.defaultBaseUrl)
    return await fetchOpenAiEmbedding(clean, cfg.apiKey.trim(), baseUrl, controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Builds rich semantic text for embedding an EpisodicMemory (combines human gloss + DSL).
 */
export function buildEpisodeEmbeddingText(ep: EpisodicMemory): string {
  return [ep.gloss, ep.dsl, ep.keywords.slice(0, 10).join(' ')].filter(Boolean).join('\n')
}

import { useCallback, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { PersistedBrainState } from '../services/storage'
import {
  buildEpisodeEmbeddingText,
  embedText,
  embedTextDetailed,
  getAvailableEmbeddingProvider,
} from '../services/vectorMemory'
import type { AppSettings, EpisodicMemory, MindLogEntry } from '../types/aibo'

interface UseVectorBackfillOptions {
  settings: AppSettings
  brainRef: MutableRefObject<PersistedBrainState>
  setBrain: Dispatch<SetStateAction<PersistedBrainState>>
  pushMindLog: (kind: MindLogEntry['kind'], tag: string, content: string) => void
}

/**
 * Encapsulates background 256-dim vectorization of newly created episodes
 * and one-click backfill for unvectorized historical memories.
 */
export function useVectorBackfill({
  settings,
  brainRef,
  setBrain,
  pushMindLog,
}: UseVectorBackfillOptions) {
  const [isBackfillingVectors, setIsBackfillingVectors] = useState(false)
  const [vectorNotice, setVectorNotice] = useState<string | null>(null)

  const attachEmbeddingToEpisode = useCallback(
    (episode: EpisodicMemory) => {
      if (!getAvailableEmbeddingProvider(settings)) return
      void embedText(buildEpisodeEmbeddingText(episode), settings, 'document').then((res) => {
        if (!res) return
        setBrain((prev) => ({
          ...prev,
          episodes: prev.episodes.map((ep) =>
            ep.id === episode.id
              ? { ...ep, embedding: res.vector, embeddingModel: res.model }
              : ep
          ),
        }))
      })
    },
    [setBrain, settings]
  )

  const handleBackfillVectors = useCallback(async () => {
    if (isBackfillingVectors) return
    if (!getAvailableEmbeddingProvider(settings)) {
      setVectorNotice('請先在設定中填入 Gemini 或 OpenAI API Key（非體驗模式）。')
      return
    }
    const pending = brainRef.current.episodes.filter(
      (ep) => !ep.embedding || ep.embedding.length === 0
    )
    if (pending.length === 0) {
      setVectorNotice('所有記憶都已經完成 256 維向量化！')
      return
    }

    setIsBackfillingVectors(true)
    setVectorNotice(`正在補算 ${Math.min(40, pending.length)} 條記憶的 256 維向量…`)
    let done = 0
    let lastErr = ''
    for (const ep of pending.slice(0, 40)) {
      const { result, error } = await embedTextDetailed(
        buildEpisodeEmbeddingText(ep),
        settings,
        'document',
        9000
      )
      if (!result) {
        if (error) lastErr = error
        continue
      }
      done++
      setBrain((prev) => ({
        ...prev,
        episodes: prev.episodes.map((item) =>
          item.id === ep.id
            ? { ...item, embedding: result.vector, embeddingModel: result.model }
            : item
        ),
      }))
    }
    if (done > 0) {
      const msg = `已完成 ${done} 條記憶的 256 維向量化！${lastErr ? `（另有部分失敗：${lastErr}）` : ''}`
      setVectorNotice(msg)
      pushMindLog('memory', 'VEC-RAG', msg)
    } else {
      const msg = `向量化失敗：${lastErr || '請檢查 API Key 或網路連線'}`
      setVectorNotice(msg)
      pushMindLog('error', 'VEC-RAG', msg)
    }
    setIsBackfillingVectors(false)
  }, [brainRef, isBackfillingVectors, pushMindLog, setBrain, settings])

  return {
    isBackfillingVectors,
    vectorNotice,
    attachEmbeddingToEpisode,
    handleBackfillVectors,
  }
}

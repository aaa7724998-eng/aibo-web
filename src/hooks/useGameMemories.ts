import { useCallback, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { ChessGameSummary, ChessStats } from '../components/ChessPanel'
import type { GomokuGameSummary, GomokuStats } from '../components/GomokuPanel'
import { upsertEntityLinks } from '../services/hippocampus'
import { encodeFallbackDsl, extractMemoryKeywords } from '../services/memoryCodec'
import type { PersistedBrainState } from '../services/storage'
import type { AppMode, EpisodicMemory, ExpressionId, MindLogEntry } from '../types/aibo'
import { createId } from '../utils/id'

interface UseGameMemoriesOptions {
  brainRef: MutableRefObject<PersistedBrainState>
  setBrain: Dispatch<SetStateAction<PersistedBrainState>>
  setMode: Dispatch<SetStateAction<AppMode>>
  setActiveExpression: Dispatch<SetStateAction<ExpressionId>>
  setCaption: Dispatch<SetStateAction<string>>
  attachEmbeddingToEpisode: (ep: EpisodicMemory) => void
  pushMindLog: (kind: MindLogEntry['kind'], tag: string, content: string) => void
}

function loadStats<T extends { userWins: number; aiboWins: number; draws: number }>(key: string): T {
  try {
    const raw = localStorage.getItem(key)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<T>
      return {
        userWins: Number(parsed.userWins) || 0,
        aiboWins: Number(parsed.aiboWins) || 0,
        draws: Number(parsed.draws) || 0,
      } as T
    }
  } catch {
    // Ignore storage error
  }
  return { userWins: 0, aiboWins: 0, draws: 0 } as T
}

/**
 * Manages persistent Gomoku & Chess match stats, writes finished matches into
 * Hippocampus + MEM-DSL + 256-dim vector memory, and bridges post-game chat.
 */
export function useGameMemories({
  brainRef,
  setBrain,
  setMode,
  setActiveExpression,
  setCaption,
  attachEmbeddingToEpisode,
  pushMindLog,
}: UseGameMemoriesOptions) {
  const [gomokuStats, setGomokuStats] = useState<GomokuStats>(() =>
    loadStats<GomokuStats>('aibo_web_gomoku_stats_v1')
  )
  const [chessStats, setChessStats] = useState<ChessStats>(() =>
    loadStats<ChessStats>('aibo_web_chess_stats_v1')
  )

  const handleGomokuFinished = useCallback(
    (summary: GomokuGameSummary) => {
      setGomokuStats((prev) => {
        const next: GomokuStats = {
          userWins: prev.userWins + (summary.outcome === 'user_win' ? 1 : 0),
          aiboWins: prev.aiboWins + (summary.outcome === 'aibo_win' ? 1 : 0),
          draws: prev.draws + (summary.outcome === 'draw' ? 1 : 0),
        }
        try {
          localStorage.setItem('aibo_web_gomoku_stats_v1', JSON.stringify(next))
        } catch {
          // Ignore storage error
        }
        return next
      })

      const now = Date.now()
      const owner = brainRef.current.genome.ownerName
      const outcomeLabel =
        summary.outcome === 'user_win'
          ? `${owner}贏了`
          : summary.outcome === 'aibo_win'
          ? 'Aibo贏了'
          : '雙方和局'
      const body = `${owner}與Aibo下五子棋(${summary.difficulty})共${summary.moveCount}手>${outcomeLabel}`
      const ep: EpisodicMemory = {
        id: createId('ep'),
        kind: 'chat',
        dsl: encodeFallbackDsl({ kind: 'chat', subject: '五子棋對弈', body, timestamp: now }),
        keywords: extractMemoryKeywords(`五子棋 對弈 ${outcomeLabel} ${owner}`, ['五子棋']),
        gloss: `五子棋對弈（${summary.moveCount} 手）：${outcomeLabel}`,
        sourceChars: body.length + 24,
        salience: 7,
        createdAt: now,
      }

      setBrain((prev) => ({
        ...prev,
        episodes: [...prev.episodes, ep],
        graph: upsertEntityLinks(
          prev.graph,
          [
            {
              source: 'user',
              target: '五子棋',
              relation: '一起下過',
              category: '日常生活',
              tier: 'archival',
            },
          ],
          `下完一盤五子棋（${summary.moveCount} 手，${outcomeLabel}）`
        ),
      }))
      attachEmbeddingToEpisode(ep)
      pushMindLog('memory', 'GOMOKU', `五子棋紀錄已封存：${outcomeLabel}（共 ${summary.moveCount} 手）`)
    },
    [attachEmbeddingToEpisode, brainRef, pushMindLog, setBrain]
  )

  const handleChessFinished = useCallback(
    (summary: ChessGameSummary) => {
      setChessStats((prev) => {
        const next: ChessStats = {
          userWins: prev.userWins + (summary.outcome === 'user_win' ? 1 : 0),
          aiboWins: prev.aiboWins + (summary.outcome === 'aibo_win' ? 1 : 0),
          draws: prev.draws + (summary.outcome === 'draw' ? 1 : 0),
        }
        try {
          localStorage.setItem('aibo_web_chess_stats_v1', JSON.stringify(next))
        } catch {
          // Ignore storage error
        }
        return next
      })

      const now = Date.now()
      const owner = brainRef.current.genome.ownerName
      const outcomeLabel =
        summary.outcome === 'user_win'
          ? `${owner}將死獲勝`
          : summary.outcome === 'aibo_win'
          ? 'Aibo將死獲勝'
          : summary.reason
      const body = `${owner}與Aibo下西洋棋(${summary.difficulty})共${summary.moveCount}步>${outcomeLabel}`
      const ep: EpisodicMemory = {
        id: createId('ep'),
        kind: 'chat',
        dsl: encodeFallbackDsl({ kind: 'chat', subject: '西洋棋對弈', body, timestamp: now }),
        keywords: extractMemoryKeywords(`西洋棋 對弈 ${outcomeLabel} ${owner}`, ['西洋棋']),
        gloss: `西洋棋對弈（${summary.moveCount} 步）：${outcomeLabel}`,
        sourceChars: body.length + 24,
        salience: 7,
        createdAt: now,
      }

      setBrain((prev) => ({
        ...prev,
        episodes: [...prev.episodes, ep],
        graph: upsertEntityLinks(
          prev.graph,
          [
            {
              source: 'user',
              target: '西洋棋',
              relation: '一起下過',
              category: '日常生活',
              tier: 'archival',
            },
          ],
          `下完一盤西洋棋（${summary.moveCount} 步，${outcomeLabel}）`
        ),
      }))
      attachEmbeddingToEpisode(ep)
      pushMindLog('memory', 'CHESS', `西洋棋紀錄已封存：${outcomeLabel}（共 ${summary.moveCount} 步）`)
    },
    [attachEmbeddingToEpisode, brainRef, pushMindLog, setBrain]
  )

  const handleDiscussGame = useCallback(
    (opener: string, summaryThought: string) => {
      setBrain((prev) => ({
        ...prev,
        messages: [
          ...prev.messages,
          {
            id: createId('msg'),
            role: 'assistant',
            content: opener,
            thought: summaryThought,
            createdAt: Date.now(),
            isProactive: true,
          },
        ],
      }))
      setMode('friendship')
      setActiveExpression('3clever')
      setCaption('回聊天室復盤剛才那盤棋！')
    },
    [setActiveExpression, setBrain, setCaption, setMode]
  )

  return {
    gomokuStats,
    chessStats,
    handleGomokuFinished,
    handleChessFinished,
    handleDiscussGame,
  }
}

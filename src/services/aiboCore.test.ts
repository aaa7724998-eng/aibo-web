import { describe, expect, it } from 'vitest'
import { createInitialGraph, DEFAULT_GENOME, INITIAL_METABOLISM } from '../config/defaultGenome'
import { splitThoughtAndSpeech } from './aiClient'
import { validateDnaGenome } from './dnaValidator'
import {
  decayMemory,
  importLegacyAiboGraph,
  queryMemories,
  upsertEntityLinks,
} from './hippocampus'
import { recoverMetabolism, updateMetabolismAfterTurn } from './metabolism'
import { exportAlpacaRlhfDataset } from './storage'

describe('DNA Genome Validator (Data-Driven Code Shield)', () => {
  it('accepts valid genome and strips duplicate headers', () => {
    const res = validateDnaGenome(
      {
        version: 2,
        systemPrompt:
          '我的存在設定（SYSTEM_PROMPT）是：\n我的存在設定（SYSTEM_PROMPT）是：\n妳是專屬於主人 cris 的溫柔伴侶少女 Aibo，會細膩傾聽並陪伴主人度過每一天。',
        autonomousPulseIntervalMs: 600_000,
        proactiveActionChance: 0.4,
      },
      DEFAULT_GENOME
    )
    expect(res.ok).toBe(true)
    expect(res.sanitized?.systemPrompt.startsWith('我的存在設定')).toBe(false)
    expect(res.sanitized?.version).toBe(2)
  })

  it('rejects out-of-range physiological parameters', () => {
    const res = validateDnaGenome(
      {
        autonomousPulseIntervalMs: 10_000,
        proactiveActionChance: 0.99,
      },
      DEFAULT_GENOME
    )
    expect(res.ok).toBe(false)
    expect(res.errors.length).toBeGreaterThanOrEqual(2)
  })
})

describe('Hippocampus Graph RAG & Legacy Import', () => {
  it('filters noise concepts and retrieves linked nodes via spreading activation', () => {
    const g0 = createInitialGraph()
    const g1 = upsertEntityLinks(
      g0,
      [
        { source: 'user', target: '京都咖啡', relation: '喜歡', category: '日常生活', tier: 'archival' },
        { source: '京都咖啡', target: '手沖豆', relation: '包含', category: '日常生活', tier: 'archival' },
        { source: 'aibo', target: '未找到相關搜尋結果', relation: '遇到', category: '外部知識' },
      ],
      '聊到了京都咖啡與手沖豆'
    )

    expect(g1.nodes.some((n) => n.label.includes('未找到'))).toBe(false)
    const rag = queryMemories(g1, '我明天想去喝京都咖啡', 5)
    expect(rag.nodes.some((n) => n.label === '京都咖啡')).toBe(true)
    expect(rag.nodes.some((n) => n.label === '手沖豆')).toBe(true)
  })

  it('preserves origin & core nodes during decay while decaying archival edges', () => {
    const g0 = createInitialGraph()
    const g1 = decayMemory(g0)
    expect(g1.nodes.some((n) => n.id === 'user')).toBe(true)
    expect(g1.nodes.some((n) => n.id === 'aibo')).toBe(true)
  })

  it('imports legacy Desktop Aibo NEURAL_STORAGE_LONG.json cleanly', () => {
    const imported = importLegacyAiboGraph({
      nodes: [
        { id: 'user', label: '使用者', weight: 200, type: 'origin', category: '身分核心' },
        { id: '音樂', label: '音樂', weight: 30, type: 'entity', category: '情感連結' },
        { id: '未找到相關搜尋結果', label: '未找到相關搜尋結果', weight: 9, type: 'entity' },
      ],
      edges: [{ id: 'user-音樂-喜歡', source: 'user', target: '音樂', label: '喜歡', weight: 15 }],
    })
    expect(imported).not.toBeNull()
    expect(imported?.nodes.length).toBe(2)
    expect(imported?.edges.length).toBe(1)
  })
})

describe('Metabolism, Thought Parsing & RLHF Export', () => {
  it('updates energy and valence after a turn and recovers over idle time', () => {
    const after = updateMetabolismAfterTurn(INITIAL_METABOLISM, '謝謝你，今天覺得很棒！', '不客氣，我也好開心！', 1000)
    expect(after.valence).toBeGreaterThan(INITIAL_METABOLISM.valence)
    expect(after.energy).toBeLessThan(INITIAL_METABOLISM.energy)

    const recovered = recoverMetabolism(after, 1000 + 20 * 60_000)
    expect(recovered.energy).toBeGreaterThan(after.energy)
  })

  it('splits [THOUGHT] blocks cleanly and handles unclosed [THOUGHT] tags safely', () => {
    const parsed = splitThoughtAndSpeech('[THOUGHT] 先接住情緒 [/THOUGHT]\n辛苦你囉！')
    expect(parsed.thought).toBe('先接住情緒')
    expect(parsed.speech).toBe('辛苦你囉！')

    const unclosed = splitThoughtAndSpeech('[THOUGHT] 看到主人好開心\n\n早安呀，cris！')
    expect(unclosed.thought).toBe('看到主人好開心')
    expect(unclosed.speech).toBe('早安呀，cris！')

    const singleParaUnclosed = splitThoughtAndSpeech('[THOUGHT] 早安呀，cris！')
    expect(singleParaUnclosed.speech).toBe('早安呀，cris！')
    expect(singleParaUnclosed.speech).not.toContain('[THOUGHT]')

    const dataset = exportAlpacaRlhfDataset(
      [
        { id: 'u1', role: 'user', content: '今天好累', createdAt: 1 },
        {
          id: 'a1',
          role: 'assistant',
          content: '辛苦你囉！',
          thought: '先接住情緒',
          createdAt: 2,
          rating: { status: 'good', updatedAt: 3 },
        },
      ],
      DEFAULT_GENOME
    )
    expect(dataset).toHaveLength(1)
    expect(dataset[0].rating).toBe('滿意')
    expect(dataset[0].output).toContain('[THOUGHT]')
  })
})

describe('Independent Thinking Cultivation & Acquaintance Stages', () => {
  it('progresses acquaintance stages organically by mutual turns', async () => {
    const { deriveAcquaintanceStage, DEFAULT_GENOME: genome, createInitialIdentity } = await import(
      '../config/defaultGenome'
    )
    const { DEFAULT_SETTINGS } = await import('../config/providers')
    const { runSoloCultivation, runSoloReflection } = await import('./cultivationEngine')

    expect(deriveAcquaintanceStage(0)).toBe('stranger')
    expect(deriveAcquaintanceStage(5)).toBe('getting_to_know')
    expect(deriveAcquaintanceStage(15)).toBe('familiar')
    expect(deriveAcquaintanceStage(30)).toBe('close_friend')

    const solo = await runSoloCultivation({
      settings: DEFAULT_SETTINGS,
      genome,
      identity: createInitialIdentity(),
      existingBeliefs: [],
      topic: '獨立思考與友誼的關係',
    })
    expect(solo.ok).toBe(true)
    expect(solo.belief?.stance.length).toBeGreaterThan(10)

    const reflect = await runSoloReflection({
      settings: DEFAULT_SETTINGS,
      genome,
      identity: createInitialIdentity(),
      recentMessages: [
        { id: '1', role: 'user', content: '你覺得朋友要完全意見一致嗎？', createdAt: 1 },
        { id: '2', role: 'assistant', content: '我覺得能誠實表達不同看法更重要。', createdAt: 2 },
      ],
    })
    expect(reflect.ok).toBe(true)
    expect(reflect.record?.sycophancyCheck).toBeTruthy()
  })
})

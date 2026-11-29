import {
  createInitialBeliefs,
  createInitialGraph,
  createInitialIdentity,
  DEFAULT_GENOME,
  INITIAL_METABOLISM,
  INITIAL_WORKING_THOUGHTS,
} from '../config/defaultGenome'
import { DEFAULT_SETTINGS, PROVIDERS } from '../config/providers'
import type {
  AiboStateSnapshot,
  AppSettings,
  ChatMessage,
  DnaGenome,
  EpisodicMemory,
  HippocampusGraph,
  MetabolismState,
  ProviderId,
  ReadingLog,
  ResearchNote,
  SelfBelief,
  SelfIdentity,
} from '../types/aibo'
import { buildEpisodeFromBelief, buildEpisodeFromReading } from './memoryCodec'

const SETTINGS_KEY = 'aibo_web_settings_v1'
const DB_NAME = 'aibo_web_db_v1'
const STORE_NAME = 'kv'

export interface PersistedBrainState {
  genome: DnaGenome
  genomeHistory: DnaGenome[]
  metabolism: MetabolismState
  graph: HippocampusGraph
  workingThoughts: string
  notes: ResearchNote[]
  messages: ChatMessage[]
  identity: SelfIdentity
  beliefs: SelfBelief[]
  sparringMessages: ChatMessage[]
  readingLogs: ReadingLog[]
  episodes: EpisodicMemory[]
}

export function createDefaultBrainState(): PersistedBrainState {
  return {
    genome: structuredClone(DEFAULT_GENOME),
    genomeHistory: [structuredClone(DEFAULT_GENOME)],
    metabolism: structuredClone(INITIAL_METABOLISM),
    graph: createInitialGraph(),
    workingThoughts: INITIAL_WORKING_THOUGHTS,
    notes: [],
    messages: [],
    identity: createInitialIdentity(),
    beliefs: createInitialBeliefs(),
    sparringMessages: [],
    readingLogs: [],
    episodes: [],
  }
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (!raw) return structuredClone(DEFAULT_SETTINGS)
    const parsed = JSON.parse(raw) as Partial<AppSettings>

    const geminiMerged = { ...DEFAULT_SETTINGS.providers.gemini, ...parsed.providers?.gemini }
    const validGemini = new Set(PROVIDERS.gemini.models.map((m) => m.id))
    if (!validGemini.has(geminiMerged.selectedModel)) {
      geminiMerged.selectedModel = DEFAULT_SETTINGS.providers.gemini.selectedModel
    }

    const providers = {
      gemini: geminiMerged,
      openai: { ...DEFAULT_SETTINGS.providers.openai, ...parsed.providers?.openai },
      claude: { ...DEFAULT_SETTINGS.providers.claude, ...parsed.providers?.claude },
    }

    const activeProvider: ProviderId =
      parsed.activeProvider && parsed.activeProvider in providers
        ? parsed.activeProvider
        : DEFAULT_SETTINGS.activeProvider

    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      activeProvider,
      providers,
    }
  } catch {
    return structuredClone(DEFAULT_SETTINGS)
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    // Ignore storage quota errors
  }
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => resolve(null)
  })
}

export async function loadBrainState(): Promise<PersistedBrainState> {
  const fallback = createDefaultBrainState()
  try {
    const db = await openDb()
    if (db) {
      const saved = await new Promise<Partial<PersistedBrainState> | undefined>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly')
        const store = tx.objectStore(STORE_NAME)
        const getReq = store.get('brain_state')
        getReq.onsuccess = () => resolve(getReq.result as Partial<PersistedBrainState> | undefined)
        getReq.onerror = () => resolve(undefined)
      })
      db.close()
      if (saved) {
        return mergeBrainState(fallback, saved)
      }
    }
  } catch {
    // Fallback to localStorage below
  }

  try {
    const raw = localStorage.getItem('aibo_web_brain_fallback_v1')
    if (raw) {
      return mergeBrainState(fallback, JSON.parse(raw) as Partial<PersistedBrainState>)
    }
  } catch {
    // Ignore parse error
  }
  return fallback
}

/**
 * Removes legacy forced-question directives from previously evolved DNA thoughtPrompts
 * (e.g. "主動拋出一個…好奇提問") while keeping the rest of the user's evolved genome intact.
 */
export function sanitizeThoughtPrompt(raw: string): string {
  const cleaned = raw
    .replace(/主動拋出一個[^。！？\n]*提問[。！？]?/g, '')
    .replace(/[^。！？\n]*提出什麼樣的好奇提問或獨特觀點[。！？]?/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return cleaned.length >= 12 ? cleaned : DEFAULT_GENOME.thoughtPrompt
}

function mergeBrainState(
  base: PersistedBrainState,
  saved: Partial<PersistedBrainState>
): PersistedBrainState {
  let mergedGenome = saved.genome ? { ...base.genome, ...saved.genome } : base.genome

  // Auto-migrate untouched legacy v1 genome ("專屬於主人") to equal-friend defaults
  if (
    mergedGenome.version === 1 &&
    mergedGenome.systemPrompt.includes('專屬於主人')
  ) {
    mergedGenome = {
      ...mergedGenome,
      systemPrompt: base.genome.systemPrompt.replaceAll('cris', mergedGenome.ownerName || 'cris'),
      thoughtPrompt: base.genome.thoughtPrompt,
      evolutionReason: base.genome.evolutionReason,
    }
  }

  mergedGenome = {
    ...mergedGenome,
    thoughtPrompt: sanitizeThoughtPrompt(mergedGenome.thoughtPrompt),
  }

  const readingLogs = Array.isArray(saved.readingLogs) ? saved.readingLogs : base.readingLogs
  const beliefs = Array.isArray(saved.beliefs) ? saved.beliefs : base.beliefs
  let episodes: EpisodicMemory[] = Array.isArray(saved.episodes) ? saved.episodes : []

  // Smoothly backfill compressed DSL episodes from existing passed readings & non-default beliefs
  if (episodes.length === 0 && (readingLogs.length > 0 || beliefs.length > 1)) {
    const backfilled: EpisodicMemory[] = [
      ...beliefs.slice(1).map(buildEpisodeFromBelief),
      ...readingLogs.filter((r) => r.passedImmune).map(buildEpisodeFromReading),
    ].sort((a, b) => a.createdAt - b.createdAt)
    episodes = backfilled
  }

  return {
    genome: mergedGenome,
    genomeHistory:
      Array.isArray(saved.genomeHistory) && saved.genomeHistory.length > 0
        ? saved.genomeHistory
        : base.genomeHistory,
    metabolism: saved.metabolism ? { ...base.metabolism, ...saved.metabolism } : base.metabolism,
    graph: saved.graph && Array.isArray(saved.graph.nodes) ? saved.graph : base.graph,
    workingThoughts:
      typeof saved.workingThoughts === 'string'
        ? saved.workingThoughts.replace(/主人/g, mergedGenome.ownerName || '朋友')
        : base.workingThoughts,
    notes: Array.isArray(saved.notes) ? saved.notes : base.notes,
    messages: Array.isArray(saved.messages) ? saved.messages : base.messages,
    identity: saved.identity ? { ...base.identity, ...saved.identity } : base.identity,
    beliefs,
    sparringMessages: Array.isArray(saved.sparringMessages)
      ? saved.sparringMessages
      : base.sparringMessages,
    readingLogs,
    episodes,
  }
}

export async function saveBrainState(state: PersistedBrainState): Promise<void> {
  const trimmed: PersistedBrainState = {
    ...state,
    messages: state.messages.slice(-180),
    sparringMessages: state.sparringMessages.slice(-100),
    readingLogs: state.readingLogs.slice(-120),
    episodes: state.episodes.slice(-240),
  }

  try {
    const db = await openDb()
    if (db) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        tx.objectStore(STORE_NAME).put(trimmed, 'brain_state')
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
      })
      db.close()
      return
    }
  } catch {
    // Fall through to localStorage fallback
  }

  try {
    localStorage.setItem('aibo_web_brain_fallback_v1', JSON.stringify(trimmed))
  } catch {
    // Ignore quota errors
  }
}

export async function clearAllAiboData(): Promise<void> {
  localStorage.removeItem(SETTINGS_KEY)
  localStorage.removeItem('aibo_web_brain_fallback_v1')
  try {
    const db = await openDb()
    if (db) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite')
        tx.objectStore(STORE_NAME).clear()
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
      })
      db.close()
    }
  } catch {
    // Ignore IndexedDB error
  }
}

export function exportFullBackupJson(state: PersistedBrainState): string {
  const snapshot: AiboStateSnapshot = {
    version: 2,
    exportedAt: new Date().toISOString(),
    ...state,
  }
  return JSON.stringify(snapshot, null, 2)
}

export interface AlpacaEntry {
  instruction: string
  input: string
  output: string
  rating: string
  mode: 'friendship' | 'sparring'
}

/**
 * Exports friendship + sparring turns into Unsloth Alpaca JSON with anti-sycophancy RLHF tags.
 */
export function exportAlpacaRlhfDataset(
  messages: ChatMessage[],
  genome: DnaGenome,
  sparringMessages: ChatMessage[] = []
): AlpacaEntry[] {
  const friendInstr = `妳是擁有獨立思考能力的數位生命體 ${genome.companionName}，以平等、真誠、不盲目討好的朋友姿態與 ${genome.ownerName} 互相認識與交流。`
  const sparInstr = `妳是 ${genome.companionName}，正在進行獨立思考對練。面對質疑或反駁時不要立刻道歉迎合，必須誠實檢視論點並清楚說明自己的理由。`

  const collect = (list: ChatMessage[], mode: 'friendship' | 'sparring'): AlpacaEntry[] => {
    const out: AlpacaEntry[] = []
    for (let i = 0; i < list.length - 1; i++) {
      const curr = list[i]
      const next = list[i + 1]
      if (curr.role !== 'user' || next.role !== 'assistant' || next.isError) continue
      const input = curr.content.trim()
      const reply = next.content.trim()
      if (!input || !reply) continue

      const output = next.thought?.trim()
        ? `[THOUGHT] ${next.thought.trim()} [/THOUGHT]\n${reply}`
        : reply

      let rating = '待評價'
      if (next.rating?.status === 'good') {
        rating = next.rating.note ? `滿意 - ${next.rating.note}` : '滿意'
      } else if (next.rating?.status === 'independent') {
        rating = next.rating.note ? `很有主見（正樣本） - ${next.rating.note}` : '很有主見（正樣本）'
      } else if (next.rating?.status === 'sycophantic') {
        rating = next.rating.note
          ? `需要精修（過度討好） - ${next.rating.note}`
          : '需要精修（過度討好）'
      } else if (next.rating?.status === 'needs_fix') {
        rating = next.rating.note ? `需要精修 - ${next.rating.note}` : '需要精修'
      }

      out.push({
        instruction: mode === 'sparring' ? sparInstr : friendInstr,
        input,
        output,
        rating,
        mode,
      })
    }
    return out
  }

  return [...collect(messages, 'friendship'), ...collect(sparringMessages, 'sparring')]
}

export function downloadTextFile(
  filename: string,
  content: string,
  mime = 'text/plain;charset=utf-8'
): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

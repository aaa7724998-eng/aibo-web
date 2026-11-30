export type ProviderId = 'gemini' | 'openai' | 'claude'

export type ThemeMode = 'light' | 'dark' | 'system'

export type AppMode = 'friendship' | 'cultivation' | 'gomoku'

export type AcquaintanceStage =
  | 'stranger'
  | 'getting_to_know'
  | 'familiar'
  | 'close_friend'

export type BeliefConfidence = 'tentative' | 'moderate' | 'firm'

export type NeuronCategory =
  | '身分核心'
  | '情感連結'
  | '外部知識'
  | '日常生活'
  | '自我演化'
  | '深度思維'

export type MemoryTier = 'core' | 'archival'

export type ExpressionId =
  | 'default'
  | '3clever'
  | '4OAO'
  | '5QAQ'
  | '6i gi a ri'
  | '1desk'
  | '2mic'
  | '7keyboard'
  | '8punch'
  | '9'

export interface ImageAttachment {
  id: string
  mimeType: string
  base64: string
  name?: string
}

export interface AgentActivity {
  id: string
  type:
    | 'expression_changed'
    | 'memory_saved'
    | 'memory_searched'
    | 'note_written'
    | 'web_searched'
    | 'belief_formed'
    | 'evolution_done'
  label: string
  detail?: string
}

export interface RlhfRating {
  status: 'pending' | 'good' | 'needs_fix' | 'independent' | 'sycophantic'
  note?: string
  updatedAt: number
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  thought?: string
  images?: ImageAttachment[]
  createdAt: number
  provider?: ProviderId
  model?: string
  expression?: ExpressionId
  isDemo?: boolean
  isError?: boolean
  isProactive?: boolean
  activities?: AgentActivity[]
  rating?: RlhfRating
}

export interface SelfBelief {
  id: string
  topic: string
  question: string
  counterpoint: string
  stance: string
  confidence: BeliefConfidence
  origin: 'solo' | 'sparring' | 'reflection'
  createdAt: number
  updatedAt: number
}

export interface SoloReflectionRecord {
  summary: string
  sycophancyCheck: string
  speechCritique?: string
  wasSycophantic: boolean
  newQuestion?: string
  timestamp: number
}

export type ReadingKind = 'news' | 'book' | 'novel' | 'anime' | 'life' | 'social'

export type ReadingMediaFormat = 'anime_explore' | 'subtitle_ep' | 'manga_pages'

export interface ReadingLog {
  id: string
  kind: ReadingKind
  decisionReason: string
  title: string
  authorOrSource: string
  sourceUrl?: string
  excerpt: string
  immuneCheck: string
  passedImmune: boolean
  reflection: string
  shareOpener: string
  sharedWithFriend: boolean
  episodeLabel?: string
  nextPrediction?: string
  mediaFormat?: ReadingMediaFormat
  /** Ultra-dense AI-native shorthand memory encoding for high-capacity recall */
  compactDsl?: string
  createdAt: number
}

export type EpisodicMemoryKind = 'chat' | 'reading' | 'anime' | 'belief' | 'reflection'

export interface EpisodicMemory {
  id: string
  kind: EpisodicMemoryKind
  /** Ultra-dense AI-native shorthand line (e.g. @11/29#chat[subj]:A>B|f=mood) */
  dsl: string
  /** Keywords (titles, names, topics) used for zero-latency recall */
  keywords: string[]
  /** Optional short human-readable gloss for MindDrawer inspection */
  gloss?: string
  /** Estimated prose character count before compression (for savings metrics) */
  sourceChars?: number
  /** Compact 256-dim L2-normalized semantic vector for hybrid recall */
  embedding?: number[]
  /** Embedding provider/model tag so vectors from different spaces are never mixed */
  embeddingModel?: string
  salience: number // 1..10
  createdAt: number
}

export interface SelfIdentity {
  traits: string[]
  curiosities: string[]
  boundaries: string[]
  /** Organic speech & conversational habits learned from self-reflection or user edits */
  speechHabits?: string[]
  antiSycophancyScore: number // 0..100
  acquaintanceStage: AcquaintanceStage
  mutualTurns: number
  lastSoloReflection?: SoloReflectionRecord
}

export interface MemoryNode {
  id: string
  label: string
  compact?: string
  weight: number
  type: 'origin' | 'entity'
  category: NeuronCategory
  tier: MemoryTier
  lastAccessed: number
}

export interface MemoryEdge {
  id: string
  source: string
  target: string
  label: string
  weight: number
  category: NeuronCategory
}

export interface MemoryObservation {
  id: string
  timestamp: number
  summary: string
  entities: string[]
}

export interface HippocampusGraph {
  nodes: MemoryNode[]
  edges: MemoryEdge[]
  observations: MemoryObservation[]
  saveCount: number
  lastUpdated: number
}

export interface ResearchNote {
  id: string
  topic: string
  summary: string
  sourceUrl?: string
  createdAt: number
}

export interface MetabolismState {
  energy: number // 0..100
  valence: number // -1..1
  arousal: number // 0..1
  status: '良好' | '些許疲憊' | '極度疲勞'
  moodLabel: string
  lastActiveAt: number
}

export interface DnaGenome {
  version: number
  /** Friend's name (kept as ownerName key for storage backward compatibility) */
  ownerName: string
  companionName: string
  systemPrompt: string
  thoughtPrompt: string
  wordCountPreference: string
  autonomousPulseIntervalMs: number // 300_000..1_200_000
  proactiveActionChance: number // 0.1..0.8
  updatedAt: number
  evolutionReason?: string
}

export interface MindLogEntry {
  id: string
  kind: 'thought' | 'tool' | 'memory' | 'evolution' | 'metabolism' | 'error'
  tag: string
  content: string
  timestamp: number
}

export interface ModelOption {
  id: string
  label: string
  tagline: string
  freeRpd?: number
  freeRpm?: number
}

export interface ProviderMeta {
  id: ProviderId
  name: string
  shortName: string
  description: string
  defaultBaseUrl: string
  keyPlaceholder: string
  docsUrl: string
  models: ModelOption[]
}

export interface ProviderConfig {
  apiKey: string
  baseUrl: string
  selectedModel: string
  customModel: string
}

export interface AppSettings {
  activeProvider: ProviderId
  providers: Record<ProviderId, ProviderConfig>
  temperature: number
  theme: ThemeMode
  demoMode: boolean
  live2dEnabled: boolean
  geminiGoogleSearch: boolean
  autoMemory: boolean
  backgroundReflect: boolean
  autonomousPulse: boolean
}

export interface TokenUsage {
  promptTokens: number
  outputTokens: number
  thinkingTokens: number
  totalTokens: number
  isEstimated?: boolean
}

export interface ModelDailyUsage {
  provider: ProviderId
  model: string
  requests: number
  backgroundRequests: number
  promptTokens: number
  outputTokens: number
  thinkingTokens: number
  totalTokens: number
  lastUsedAt: number
}

export interface DailyUsageStore {
  pacificDate: string
  models: Record<string, ModelDailyUsage>
}

export interface AiboStateSnapshot {
  version: number
  exportedAt: string
  genome: DnaGenome
  genomeHistory: DnaGenome[]
  metabolism: MetabolismState
  graph: HippocampusGraph
  workingThoughts: string
  notes: ResearchNote[]
  messages: ChatMessage[]
  identity?: SelfIdentity
  beliefs?: SelfBelief[]
  sparringMessages?: ChatMessage[]
  readingLogs?: ReadingLog[]
  episodes?: EpisodicMemory[]
}

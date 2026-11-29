import {
  CheckCircle2,
  Dna,
  Download,
  History,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  PROACTIVE_MAX,
  PROACTIVE_MIN,
  PULSE_MAX_MS,
  PULSE_MIN_MS,
  validateDnaGenome,
} from '../services/dnaValidator'
import { proposeSafeEvolution } from '../services/evolutionEngine'
import { downloadTextFile, exportAlpacaRlhfDataset } from '../services/storage'
import type {
  AppSettings,
  ChatMessage,
  DnaGenome,
  HippocampusGraph,
  MetabolismState,
} from '../types/aibo'

type EvolutionTab = 'dna' | 'evolve' | 'rlhf'

interface EvolutionModalProps {
  isOpen: boolean
  settings: AppSettings
  genome: DnaGenome
  genomeHistory: DnaGenome[]
  graph: HippocampusGraph
  workingThoughts: string
  metabolism: MetabolismState
  messages: ChatMessage[]
  sparringMessages: ChatMessage[]
  onClose: () => void
  onApplyGenome: (next: DnaGenome) => void
  onRollbackGenome: (version: number) => void
}

export function EvolutionModal({
  isOpen,
  settings,
  genome,
  genomeHistory,
  graph,
  workingThoughts,
  metabolism,
  messages,
  sparringMessages,
  onClose,
  onApplyGenome,
  onRollbackGenome,
}: EvolutionModalProps) {
  const [tab, setTab] = useState<EvolutionTab>('dna')

  // DNA editor draft
  const [ownerName, setOwnerName] = useState(genome.ownerName)
  const [companionName, setCompanionName] = useState(genome.companionName)
  const [systemPrompt, setSystemPrompt] = useState(genome.systemPrompt)
  const [thoughtPrompt, setThoughtPrompt] = useState(genome.thoughtPrompt)
  const [wordPref, setWordPref] = useState(genome.wordCountPreference)
  const [pulseMin, setPulseMin] = useState(Math.round(genome.autonomousPulseIntervalMs / 60_000))
  const [proactiveChance, setProactiveChance] = useState(genome.proactiveActionChance)
  const [saveErrors, setSaveErrors] = useState<string[]>([])
  const [saveSuccess, setSaveSuccess] = useState(false)

  // AI evolution proposal state
  const [evolving, setEvolving] = useState(false)
  const [proposal, setProposal] = useState<DnaGenome | null>(null)
  const [evolveErrors, setEvolveErrors] = useState<string[]>([])

  const alpacaEntries = useMemo(
    () => exportAlpacaRlhfDataset(messages, genome, sparringMessages),
    [messages, genome, sparringMessages]
  )

  if (!isOpen) return null

  const goodCount = alpacaEntries.filter(
    (e) => e.rating.startsWith('滿意') || e.rating.startsWith('很有主見')
  ).length
  const fixCount = alpacaEntries.filter((e) => e.rating.startsWith('需要精修')).length
  const pendingCount = alpacaEntries.length - goodCount - fixCount

  const handleSaveManualDna = (e: React.FormEvent) => {
    e.preventDefault()
    const result = validateDnaGenome(
      {
        version: genome.version + 1,
        ownerName,
        companionName,
        systemPrompt,
        thoughtPrompt,
        wordCountPreference: wordPref,
        autonomousPulseIntervalMs: pulseMin * 60_000,
        proactiveActionChance: proactiveChance,
        evolutionReason: '主人手動微調遺傳設定',
        updatedAt: Date.now(),
      },
      genome
    )

    if (!result.ok || !result.sanitized) {
      setSaveErrors(result.errors)
      setSaveSuccess(false)
      return
    }

    setSaveErrors([])
    onApplyGenome(result.sanitized)
    setSaveSuccess(true)
    setTimeout(() => setSaveSuccess(false), 2000)
  }

  const handleRunSafeEvolution = async () => {
    if (evolving) return
    setEvolving(true)
    setEvolveErrors([])
    setProposal(null)

    const res = await proposeSafeEvolution({
      settings,
      currentGenome: genome,
      graph,
      workingThoughts,
      metabolism,
    })

    if (res.ok && res.genome) {
      setProposal(res.genome)
    } else {
      setEvolveErrors(res.errors)
    }
    setEvolving(false)
  }

  const applyProposal = () => {
    if (!proposal) return
    onApplyGenome(proposal)
    setSystemPrompt(proposal.systemPrompt)
    setThoughtPrompt(proposal.thoughtPrompt)
    setWordPref(proposal.wordCountPreference)
    setPulseMin(Math.round(proposal.autonomousPulseIntervalMs / 60_000))
    setProactiveChance(proposal.proactiveActionChance)
    setProposal(null)
  }

  return (
    <div
      className="overlay-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="靈魂與安全演化管理"
      onClick={onClose}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 className="modal-title">靈魂基因與安全演化</h2>
            <p className="modal-subtitle">
              資料驅動 Schema 驗證 · 絕不改寫原始碼 · 隨時一鍵回滾歷史版本
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="關閉">
            <X size={18} />
          </button>
        </div>

        <div className="tabs-bar">
          <div className="tabs-pill-group cols-3">
            <button
              id="tab-evo-dna"
              type="button"
              className={`tab-btn ${tab === 'dna' ? 'active' : ''}`}
              onClick={() => setTab('dna')}
            >
              <ShieldCheck size={14} />
              <span>DNA v{genome.version}</span>
            </button>
            <button
              id="tab-evo-run"
              type="button"
              className={`tab-btn ${tab === 'evolve' ? 'active' : ''}`}
              onClick={() => setTab('evolve')}
            >
              <Dna size={14} />
              <span>安全演化</span>
            </button>
            <button
              id="tab-evo-rlhf"
              type="button"
              className={`tab-btn ${tab === 'rlhf' ? 'active' : ''}`}
              onClick={() => setTab('rlhf')}
            >
              <Download size={14} />
              <span>微調數據 ({alpacaEntries.length})</span>
            </button>
          </div>
        </div>

        <div className="modal-body thin-scroll">
          {tab === 'dna' && (
            <form onSubmit={handleSaveManualDna} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="dna-owner-name" className="field-label">
                    主人稱呼
                  </label>
                  <input
                    id="dna-owner-name"
                    type="text"
                    className="field-input"
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="dna-companion-name" className="field-label">
                    伴侶名字
                  </label>
                  <input
                    id="dna-companion-name"
                    type="text"
                    className="field-input"
                    value={companionName}
                    onChange={(e) => setCompanionName(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="dna-system-prompt" className="field-label">
                  存在人格設定（System Prompt）
                </label>
                <textarea
                  id="dna-system-prompt"
                  className="field-textarea"
                  rows={5}
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                />
              </div>

              <div>
                <label htmlFor="dna-thought-prompt" className="field-label">
                  內心共鳴與思考準則（Thought Prompt）
                </label>
                <textarea
                  id="dna-thought-prompt"
                  className="field-textarea"
                  rows={3}
                  value={thoughtPrompt}
                  onChange={(e) => setThoughtPrompt(e.target.value)}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="dna-word-pref" className="field-label">
                    字數偏好
                  </label>
                  <input
                    id="dna-word-pref"
                    type="text"
                    className="field-input"
                    value={wordPref}
                    onChange={(e) => setWordPref(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="dna-pulse-min" className="field-label">
                    脈動週期（{PULSE_MIN_MS / 60_000}-{PULSE_MAX_MS / 60_000} 分）
                  </label>
                  <input
                    id="dna-pulse-min"
                    type="number"
                    min={PULSE_MIN_MS / 60_000}
                    max={PULSE_MAX_MS / 60_000}
                    className="field-input"
                    value={pulseMin}
                    onChange={(e) => setPulseMin(Number(e.target.value))}
                  />
                </div>
                <div>
                  <label htmlFor="dna-proactive" className="field-label">
                    主動機率（{PROACTIVE_MIN}-{PROACTIVE_MAX}）
                  </label>
                  <input
                    id="dna-proactive"
                    type="number"
                    step={0.05}
                    min={PROACTIVE_MIN}
                    max={PROACTIVE_MAX}
                    className="field-input"
                    value={proactiveChance}
                    onChange={(e) => setProactiveChance(Number(e.target.value))}
                  />
                </div>
              </div>

              {saveErrors.length > 0 && (
                <div className="section-block" style={{ borderColor: 'var(--danger)', color: 'var(--danger)', fontSize: 12.5 }}>
                  {saveErrors.map((err, i) => (
                    <div key={i}>• {err}</div>
                  ))}
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                {saveSuccess ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5, color: 'var(--accent)' }}>
                    <CheckCircle2 size={15} /> 已通過安全校驗並建立新版本 v{genome.version}
                  </span>
                ) : (
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    儲存時自動通過 Schema 範圍驗證與歷史快照備份
                  </span>
                )}
                <button id="btn-save-dna" type="submit" className="btn btn-primary">
                  儲存新基因版本
                </button>
              </div>
            </form>
          )}

          {tab === 'evolve' && (
            <>
              <div className="section-block">
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>一鍵發起安全基因演化</div>
                <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  Aibo 會結合目前的海馬體記憶、內心獨白與生理能量，提出一份新的 DNA 升級草案。需經由安全校驗並由你確認後才會套用，不會突然重載或遺失對話。
                </p>
                <button
                  id="btn-trigger-evolution"
                  type="button"
                  className="btn btn-primary"
                  disabled={evolving}
                  onClick={handleRunSafeEvolution}
                  style={{ alignSelf: 'flex-start' }}
                >
                  {evolving ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
                  <span>{evolving ? '正在提煉基因草案…' : '產生新世代基因提案'}</span>
                </button>
              </div>

              {evolveErrors.length > 0 && (
                <div className="section-block" style={{ borderColor: 'var(--danger)', color: 'var(--danger)', fontSize: 12.5 }}>
                  {evolveErrors.map((e, i) => (
                    <div key={i}>• {e}</div>
                  ))}
                </div>
              )}

              {proposal && (
                <div className="section-block" style={{ borderColor: 'var(--accent)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ fontSize: 13.5, color: 'var(--accent)' }}>
                      提案預覽 · DNA v{proposal.version}
                    </strong>
                    <span className="chip-tag">已通過安全驗證</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    演化動機：{proposal.evolutionReason}
                  </div>
                  <div style={{ fontSize: 12.5, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                    {proposal.systemPrompt}
                  </div>
                  <div style={{ fontSize: 11.5, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                    字數：{proposal.wordCountPreference} · 脈動：{Math.round(proposal.autonomousPulseIntervalMs / 60_000)} 分 · 主動率：{Math.round(proposal.proactiveActionChance * 100)}%
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button id="btn-apply-proposal" type="button" className="btn btn-primary" onClick={applyProposal}>
                      套用此版本
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => setProposal(null)}>
                      捨棄草案
                    </button>
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
                  <History size={14} />
                  <span>基因版本歷史（{genomeHistory.length} 筆）</span>
                </div>
                {[...genomeHistory].reverse().map((item) => {
                  const isCurrent = item.version === genome.version
                  return (
                    <div
                      key={`${item.version}-${item.updatedAt}`}
                      className="section-block"
                      style={{ padding: '10px 12px', gap: 6 }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <strong style={{ fontSize: 13 }}>v{item.version}</strong>
                          {isCurrent && <span className="chip-tag">使用中</span>}
                          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {new Date(item.updatedAt).toLocaleString('zh-TW')}
                          </span>
                        </div>
                        {!isCurrent && (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '4px 10px', fontSize: 11.5 }}
                            onClick={() => onRollbackGenome(item.version)}
                          >
                            <RotateCcw size={12} />
                            <span>回滾</span>
                          </button>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        {item.evolutionReason || item.systemPrompt.slice(0, 70)}
                      </div>
                    </div>
                  )
                })}
              </div>
            </>
          )}

          {tab === 'rlhf' && (
            <>
              <div className="stat-row">
                <div className="stat-cell">
                  <div className="stat-value">{goodCount}</div>
                  <div className="stat-label">滿意樣本</div>
                </div>
                <div className="stat-cell">
                  <div className="stat-value">{fixCount}</div>
                  <div className="stat-label">待精修</div>
                </div>
                <div className="stat-cell">
                  <div className="stat-value">{pendingCount}</div>
                  <div className="stat-label">待評價</div>
                </div>
              </div>

              <div className="section-block">
                <div style={{ fontSize: 13, fontWeight: 600 }}>Unsloth QLoRA 微調資料集匯出</div>
                <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  直接將對話紀錄與你在訊息下方標記的「滿意／待精修」轉換成標準 Alpaca JSON（含 `[THOUGHT]` 思考段落），可直接上傳到 Google Colab 搭配 `aibo_unsloth_train.py` 訓練。
                </p>
                <button
                  id="btn-export-alpaca"
                  type="button"
                  className="btn btn-primary"
                  disabled={alpacaEntries.length === 0}
                  onClick={() =>
                    downloadTextFile(
                      'aibo_train_dataset.json',
                      JSON.stringify(alpacaEntries, null, 2),
                      'application/json'
                    )
                  }
                  style={{ alignSelf: 'flex-start' }}
                >
                  <Download size={14} />
                  <span>下載 aibo_train_dataset.json（{alpacaEntries.length} 組）</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

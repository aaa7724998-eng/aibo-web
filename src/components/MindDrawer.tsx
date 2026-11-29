import {
  Archive,
  Binary,
  BookOpen,
  Brain,
  Download,
  FileUp,
  Pin,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import {
  exportHippocampusMarkdown,
  importLegacyAiboGraph,
} from '../services/hippocampus'
import { computeCompressionStats } from '../services/memoryCodec'
import { downloadTextFile } from '../services/storage'
import type {
  EpisodicMemory,
  HippocampusGraph,
  MemoryNode,
  MindLogEntry,
  NeuronCategory,
  ResearchNote,
} from '../types/aibo'

export type MindDrawerTab = 'graph' | 'episodes' | 'stream' | 'notes'

interface MindDrawerProps {
  isOpen: boolean
  graph: HippocampusGraph
  episodes: EpisodicMemory[]
  canVectorize: boolean
  isBackfillingVectors: boolean
  vectorNotice?: string | null
  mindLogs: MindLogEntry[]
  workingThoughts: string
  notes: ResearchNote[]
  onClose: () => void
  onAddNeuron: (label: string, relation: string, category: NeuronCategory) => void
  onToggleNodeTier: (nodeId: string) => void
  onDeleteNode: (nodeId: string) => void
  onDeleteEpisode: (episodeId: string) => void
  onBackfillVectors: () => void
  onRunDecay: () => void
  onReplaceGraph: (next: HippocampusGraph) => void
  onDeleteNote: (noteId: string) => void
  onClearMindLogs: () => void
}

const CATEGORIES: NeuronCategory[] = [
  '身分核心',
  '情感連結',
  '外部知識',
  '日常生活',
  '自我演化',
  '深度思維',
]

function InteractiveGraphSvg({
  graph,
  selectedId,
  onSelect,
}: {
  graph: HippocampusGraph
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const layout = useMemo(() => {
    const width = 460
    const height = 280
    const cx = width / 2
    const cy = height / 2

    // Display origin nodes + top 20 heaviest entity nodes so the graph stays legible
    const origins = graph.nodes.filter((n) => n.type === 'origin')
    const entities = graph.nodes
      .filter((n) => n.type !== 'origin')
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 20)

    const positions = new Map<string, { x: number; y: number; r: number; node: MemoryNode }>()

    origins.forEach((node, idx) => {
      const offsetX = origins.length === 2 ? (idx === 0 ? -42 : 42) : 0
      positions.set(node.id, { x: cx + offsetX, y: cy, r: 22, node })
    })

    entities.forEach((node, idx) => {
      const ring = idx < 8 ? 0 : 1
      const ringCount = ring === 0 ? Math.min(8, entities.length) : Math.max(1, entities.length - 8)
      const ringIdx = ring === 0 ? idx : idx - 8
      const angle = (ringIdx / ringCount) * Math.PI * 2 - Math.PI / 2 + (ring === 1 ? 0.35 : 0)
      const rx = ring === 0 ? 115 : 185
      const ry = ring === 0 ? 78 : 114
      const r = Math.max(11, Math.min(18, 9 + Math.sqrt(node.weight) * 1.1))
      positions.set(node.id, {
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry,
        r,
        node,
      })
    })

    const visibleEdges = graph.edges.filter(
      (e) => positions.has(e.source) && positions.has(e.target)
    )

    return { width, height, positions, visibleEdges }
  }, [graph])

  return (
    <div className="graph-svg-wrap">
      <svg
        className="graph-svg"
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        role="img"
        aria-label="海馬體神經元記憶圖譜"
      >
        {layout.visibleEdges.map((edge) => {
          const s = layout.positions.get(edge.source)
          const t = layout.positions.get(edge.target)
          if (!s || !t) return null
          const highlighted =
            selectedId !== null && (edge.source === selectedId || edge.target === selectedId)
          return (
            <g key={edge.id}>
              <line
                x1={s.x}
                y1={s.y}
                x2={t.x}
                y2={t.y}
                stroke={highlighted ? 'var(--accent)' : 'var(--border-strong)'}
                strokeWidth={highlighted ? 2 : 1.1}
                strokeOpacity={selectedId && !highlighted ? 0.25 : 0.7}
              />
              {highlighted && (
                <text
                  x={(s.x + t.x) / 2}
                  y={(s.y + t.y) / 2 - 4}
                  textAnchor="middle"
                  fontSize="9.5"
                  fill="var(--accent)"
                  fontWeight="600"
                >
                  {edge.label}
                </text>
              )}
            </g>
          )
        })}

        {[...layout.positions.values()].map(({ x, y, r, node }) => {
          const isSelected = selectedId === node.id
          const isOrigin = node.type === 'origin'
          const isCore = node.tier === 'core'
          const fill = isOrigin
            ? 'var(--accent)'
            : isCore
              ? 'var(--warm)'
              : 'var(--bg-elevated)'
          const stroke = isSelected
            ? 'var(--text-primary)'
            : isOrigin || isCore
              ? 'transparent'
              : 'var(--border-strong)'
          const textColor = isOrigin || isCore ? '#ffffff' : 'var(--text-primary)'

          return (
            <g
              key={node.id}
              onClick={() => onSelect(node.id)}
              style={{ cursor: 'pointer' }}
            >
              <circle
                cx={x}
                cy={y}
                r={isSelected ? r + 2 : r}
                fill={fill}
                stroke={stroke}
                strokeWidth={isSelected ? 2.2 : 1.2}
              />
              <text
                x={x}
                y={y + 3.5}
                textAnchor="middle"
                fontSize={isOrigin ? '10.5' : '9.5'}
                fontWeight={isOrigin || isCore ? '600' : '500'}
                fill={textColor}
              >
                {node.label.length > 5 ? `${node.label.slice(0, 5)}…` : node.label}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

export function MindDrawer({
  isOpen,
  graph,
  episodes,
  canVectorize,
  isBackfillingVectors,
  vectorNotice,
  mindLogs,
  workingThoughts,
  notes,
  onClose,
  onAddNeuron,
  onToggleNodeTier,
  onDeleteNode,
  onDeleteEpisode,
  onBackfillVectors,
  onRunDecay,
  onReplaceGraph,
  onDeleteNote,
  onClearMindLogs,
}: MindDrawerProps) {
  const [tab, setTab] = useState<MindDrawerTab>('graph')
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [newLabel, setNewLabel] = useState('')
  const [newRelation, setNewRelation] = useState('關注')
  const [newCategory, setNewCategory] = useState<NeuronCategory>('情感連結')
  const [searchTerm, setSearchTerm] = useState('')
  const [importNotice, setImportNotice] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  if (!isOpen) return null

  const entityNodes = graph.nodes.filter((n) => n.type !== 'origin')
  const coreCount = entityNodes.filter((n) => n.tier === 'core').length
  const compressionStats = computeCompressionStats(episodes)
  const filteredNodes = entityNodes
    .filter((n) => {
      const q = searchTerm.trim().toLowerCase()
      if (!q) return true
      return (
        n.label.toLowerCase().includes(q) ||
        n.category.toLowerCase().includes(q) ||
        (n.compact?.toLowerCase().includes(q) ?? false)
      )
    })
    .sort((a, b) => b.weight - a.weight)

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!newLabel.trim()) return
    onAddNeuron(newLabel.trim(), newRelation.trim() || '關注', newCategory)
    setNewLabel('')
  }

  const handleImportLegacy = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text()) as unknown
      const imported = importLegacyAiboGraph(parsed)
      if (!imported) {
        setImportNotice('檔案格式不符合 NEURAL_STORAGE_LONG.json 結構。')
        return
      }
      onReplaceGraph(imported)
      setImportNotice(
        `已成功匯入 ${imported.nodes.length} 個神經元與 ${imported.edges.length} 條突觸（已自動過濾雜訊節點）。`
      )
    } catch {
      setImportNotice('讀取 JSON 失敗，請確認檔案格式正確。')
    }
  }

  return (
    <div
      className="overlay-backdrop drawer-mode"
      role="dialog"
      aria-modal="true"
      aria-label="大腦與海馬體記憶抽屜"
      onClick={onClose}
    >
      <aside className="drawer-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 className="modal-title">大腦與海馬體監視</h2>
            <p className="modal-subtitle">
              互動式神經圖譜 · 高密度壓縮記憶（MEM-DSL）· 意識流
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="關閉大腦抽屜"
          >
            <X size={18} />
          </button>
        </div>

        <div className="tabs-bar">
          <div className="tabs-pill-group cols-4">
            <button
              id="tab-mind-graph"
              type="button"
              className={`tab-btn ${tab === 'graph' ? 'active' : ''}`}
              onClick={() => setTab('graph')}
            >
              <Brain size={13} />
              <span>海馬體</span>
            </button>
            <button
              id="tab-mind-episodes"
              type="button"
              className={`tab-btn ${tab === 'episodes' ? 'active' : ''}`}
              onClick={() => setTab('episodes')}
            >
              <Binary size={13} />
              <span>壓縮 ({episodes.length})</span>
            </button>
            <button
              id="tab-mind-stream"
              type="button"
              className={`tab-btn ${tab === 'stream' ? 'active' : ''}`}
              onClick={() => setTab('stream')}
            >
              <Sparkles size={13} />
              <span>意識流</span>
            </button>
            <button
              id="tab-mind-notes"
              type="button"
              className={`tab-btn ${tab === 'notes' ? 'active' : ''}`}
              onClick={() => setTab('notes')}
            >
              <BookOpen size={13} />
              <span>隨筆</span>
            </button>
          </div>
        </div>

        <div className="modal-body thin-scroll">
          {tab === 'episodes' && (
            <>
              <div className="stat-row">
                <div className="stat-cell">
                  <div className="stat-value">{compressionStats.count}</div>
                  <div className="stat-label">封存情節數</div>
                </div>
                <div className="stat-cell">
                  <div className="stat-value" style={{ color: 'var(--accent)' }}>
                    ~{compressionStats.savedPercent}%
                  </div>
                  <div className="stat-label">平均省下長度</div>
                </div>
                <div className="stat-cell">
                  <div className="stat-value">
                    {compressionStats.vectorizedCount}/{compressionStats.count}
                  </div>
                  <div className="stat-label">256 維向量化</div>
                </div>
              </div>

              <div className="section-block" style={{ gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 13 }}>Aibo-Mem 向量 × 壓縮記憶引擎</strong>
                  {compressionStats.vectorizedCount < compressionStats.count && (
                    <button
                      id="btn-backfill-vectors"
                      type="button"
                      className="btn btn-primary"
                      style={{ padding: '5px 10px', fontSize: 12 }}
                      disabled={isBackfillingVectors}
                      onClick={onBackfillVectors}
                      title={
                        canVectorize
                          ? '幫所有尚未向量化的記憶補算 256 維語意向量'
                          : '請先在設定中填入 Gemini 或 OpenAI API Key'
                      }
                    >
                      {isBackfillingVectors
                        ? '向量化中…'
                        : `一鍵補算向量（剩 ${compressionStats.count - compressionStats.vectorizedCount} 條）`}
                    </button>
                  )}
                </div>
                <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                  每條情節壓成 1 行高密度符號碼（保留人名、因果 <code>&gt;</code>、引句 <code>q:</code>、情緒 <code>f=</code>）並自動計算 <strong>256 維語意向量</strong>。就算你換句話說完全不提關鍵字，她也能用餘弦相似度瞬間聯想喚醒！
                </p>
                {vectorNotice && (
                  <div
                    style={{
                      fontSize: 11.5,
                      color: vectorNotice.includes('失敗') ? 'var(--danger)' : 'var(--accent)',
                    }}
                  >
                    {vectorNotice}
                  </div>
                )}
              </div>

              {episodes.length === 0 ? (
                <div className="section-block" style={{ textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>
                  還沒有壓縮記憶。跟她聊一輪，或去閱讀漫遊看一篇新聞／動漫，就會自動產出她的第一條高密度向量記憶！
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {[...episodes].reverse().map((ep) => (
                    <div key={ep.id} className="mind-entry">
                      <div className="mind-entry-head">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span className="mind-tag">{ep.kind}</span>
                          <span className="chip-tag">重要度 {ep.salience}/10</span>
                          {ep.embedding && ep.embedding.length > 0 && (
                            <span
                              className="chip-tag"
                              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                            >
                              VEC {ep.embedding.length}d
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ width: 24, height: 24 }}
                          onClick={() => onDeleteEpisode(ep.id)}
                          aria-label="刪除此條壓縮記憶"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <div className="dsl-code-line">{ep.dsl}</div>
                      {ep.gloss && <div className="dsl-gloss">{ep.gloss}</div>}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'graph' && (
            <>
              <div className="stat-row">
                <div className="stat-cell">
                  <div className="stat-value">{entityNodes.length}</div>
                  <div className="stat-label">記憶神經元</div>
                </div>
                <div className="stat-cell">
                  <div className="stat-value">{graph.edges.length}</div>
                  <div className="stat-label">突觸連線</div>
                </div>
                <div className="stat-cell">
                  <div className="stat-value">
                    {coreCount} / {entityNodes.length - coreCount}
                  </div>
                  <div className="stat-label">核心 / 封存</div>
                </div>
              </div>

              <InteractiveGraphSvg
                graph={graph}
                selectedId={selectedNodeId}
                onSelect={(id) => setSelectedNodeId((prev) => (prev === id ? null : id))}
              />

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() =>
                    downloadTextFile(
                      'MEMORY.md',
                      exportHippocampusMarkdown(graph),
                      'text/markdown;charset=utf-8'
                    )
                  }
                >
                  <Download size={14} />
                  <span>匯出 Obsidian MEMORY.md</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => fileRef.current?.click()}
                >
                  <FileUp size={14} />
                  <span>匯入桌面版記憶 JSON</span>
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={onRunDecay}
                  title="對低權重封存記憶執行一次自然遺忘衰減"
                >
                  執行遺忘衰減
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".json"
                  style={{ display: 'none' }}
                  onChange={handleImportLegacy}
                />
              </div>

              {importNotice && (
                <div
                  className="section-block"
                  style={{ fontSize: 12, color: 'var(--accent)', padding: '10px 12px' }}
                >
                  {importNotice}
                </div>
              )}

              <form className="section-block" onSubmit={handleAddSubmit}>
                <div style={{ fontSize: 12.5, fontWeight: 600 }}>手動寫入記憶神經元</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px', gap: 8 }}>
                  <input
                    id="input-add-neuron"
                    type="text"
                    className="field-input"
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder="概念詞（例如：深夜輕音樂、京都咖啡）"
                  />
                  <input
                    type="text"
                    className="field-input"
                    value={newRelation}
                    onChange={(e) => setNewRelation(e.target.value)}
                    placeholder="關係"
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <select
                    className="field-select"
                    style={{ width: 'auto', flex: 1 }}
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as NeuronCategory)}
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <button type="submit" className="btn btn-primary" disabled={!newLabel.trim()}>
                    <Plus size={14} />
                    <span>加入節點</span>
                  </button>
                </div>
              </form>

              <input
                type="search"
                className="field-input"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="搜尋神經元或類別…"
              />

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {filteredNodes.map((node) => (
                  <div
                    key={node.id}
                    className="section-block"
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 12px',
                      borderColor:
                        selectedNodeId === node.id ? 'var(--accent)' : 'var(--border-hairline)',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 13.5, fontWeight: 600 }}>{node.label}</span>
                        <span className="chip-tag">{node.category}</span>
                        <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                          w:{Math.round(node.weight)}
                        </span>
                      </div>
                      {node.compact && (
                        <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)', marginTop: 2 }}>
                          {node.compact}
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="expr-btn"
                        onClick={() => onToggleNodeTier(node.id)}
                        title="切換核心常駐／封存按需"
                      >
                        {node.tier === 'core' ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <Pin size={11} /> 核心
                          </span>
                        ) : (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <Archive size={11} /> 封存
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => onDeleteNode(node.id)}
                        aria-label={`刪除節點 ${node.label}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === 'stream' && (
            <>
              <div className="section-block">
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)' }}>
                  當前內心獨白（Working Thoughts）
                </div>
                <div style={{ fontSize: 13, lineHeight: 1.65, whiteSpace: 'pre-wrap' }}>
                  {workingThoughts}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
                  即時神經事件日誌
                </span>
                {mindLogs.length > 0 && (
                  <button type="button" className="btn btn-ghost" onClick={onClearMindLogs}>
                    清空日誌
                  </button>
                )}
              </div>

              {mindLogs.length === 0 ? (
                <div className="section-block" style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 12.5 }}>
                  尚未有思考或工具執行紀錄，和 Aibo 說句話就會在這裡即時呈現。
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {[...mindLogs].reverse().map((log) => (
                    <div key={log.id} className={`mind-entry kind-${log.kind}`}>
                      <div className="mind-entry-head">
                        <span className="mind-tag">{log.tag}</span>
                        <span style={{ color: 'var(--text-muted)' }}>
                          {new Date(log.timestamp).toLocaleTimeString('zh-TW')}
                        </span>
                      </div>
                      <div className="mind-content">{log.content}</div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'notes' && (
            <>
              {notes.length === 0 ? (
                <div className="section-block" style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                  還沒有研究隨筆。請 Aibo 幫你查一個知識概念，她會把心得收錄在這裡。
                </div>
              ) : (
                notes
                  .slice()
                  .reverse()
                  .map((note) => (
                    <article key={note.id} className="section-block">
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>{note.topic}</h3>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => onDeleteNote(note.id)}
                          aria-label={`刪除隨筆 ${note.topic}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.65, color: 'var(--text-secondary)' }}>
                        {note.summary}
                      </p>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        {new Date(note.createdAt).toLocaleString('zh-TW')}
                      </div>
                    </article>
                  ))
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  )
}

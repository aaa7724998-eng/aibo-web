import type {
  HippocampusGraph,
  MemoryEdge,
  MemoryNode,
  MemoryTier,
  NeuronCategory,
} from '../types/aibo'
import { createId } from '../utils/id'

export interface EntityRelationInput {
  source: string
  target: string
  relation: string
  category?: NeuronCategory
  tier?: MemoryTier
  compact?: string
}

const VALID_CATEGORIES: NeuronCategory[] = [
  '身分核心',
  '情感連結',
  '外部知識',
  '日常生活',
  '自我演化',
  '深度思維',
]

/** Filter out error strings or noisy artifacts so they never pollute the graph. */
const NOISE_LABEL_REGEX =
  /^(未找到|搜尋失敗|錯誤|error|undefined|null|none|無結果|查無)/i

function normalizeCategory(cat?: string): NeuronCategory {
  if (cat && VALID_CATEGORIES.includes(cat as NeuronCategory)) {
    return cat as NeuronCategory
  }
  return '日常生活'
}

function isCleanConcept(label: string): boolean {
  const clean = label.trim()
  if (clean.length < 1 || clean.length > 24) return false
  if (NOISE_LABEL_REGEX.test(clean)) return false
  return true
}

function cloneGraph(graph: HippocampusGraph): HippocampusGraph {
  return {
    nodes: graph.nodes.map((n) => ({ ...n })),
    edges: graph.edges.map((e) => ({ ...e })),
    observations: graph.observations.map((o) => ({ ...o, entities: [...o.entities] })),
    saveCount: graph.saveCount,
    lastUpdated: graph.lastUpdated,
  }
}

export function addOrUpdateNode(
  graph: HippocampusGraph,
  params: {
    label: string
    category?: NeuronCategory
    tier?: MemoryTier
    compact?: string
    weightBoost?: number
  }
): HippocampusGraph {
  if (!isCleanConcept(params.label)) return graph
  const next = cloneGraph(graph)
  const label = params.label.trim()
  const id = label.toLowerCase()
  const now = Date.now()
  const cat = normalizeCategory(params.category)

  const existing = next.nodes.find((n) => n.id === id)
  if (existing) {
    existing.weight = Math.min(200, existing.weight + (params.weightBoost ?? 5))
    existing.lastAccessed = now
    if (params.compact?.trim()) existing.compact = params.compact.trim()
    if (params.tier) existing.tier = params.tier
    if (existing.type !== 'origin' && params.category) existing.category = cat
  } else {
    next.nodes.push({
      id,
      label,
      compact: params.compact?.trim() || undefined,
      weight: 12,
      type: 'entity',
      category: cat,
      tier: params.tier ?? (cat === '身分核心' || cat === '情感連結' ? 'core' : 'archival'),
      lastAccessed: now,
    })
  }

  next.lastUpdated = now
  return next
}

export function upsertEntityLinks(
  graph: HippocampusGraph,
  links: EntityRelationInput[],
  observationSummary?: string
): HippocampusGraph {
  const validLinks = links.filter(
    (l) => l && isCleanConcept(l.source) && isCleanConcept(l.target)
  )
  if (validLinks.length === 0) return graph

  let next = cloneGraph(graph)
  const now = Date.now()

  if (observationSummary?.trim()) {
    next.observations.push({
      id: createId('obs'),
      timestamp: now,
      summary: observationSummary.trim().slice(0, 160),
      entities: validLinks.map((l) => l.target.trim()),
    })
    if (next.observations.length > 25) {
      next.observations = next.observations.slice(-25)
    }
  }

  for (const item of validLinks) {
    const cat = normalizeCategory(item.category)
    next = addOrUpdateNode(next, {
      label: item.source,
      category: cat,
      tier: item.tier,
      weightBoost: 4,
    })
    next = addOrUpdateNode(next, {
      label: item.target,
      category: cat,
      tier: item.tier,
      compact: item.compact,
      weightBoost: 5,
    })

    const sourceId = item.source.trim().toLowerCase()
    const targetId = item.target.trim().toLowerCase()
    if (sourceId === targetId) continue

    const rel = (item.relation || '關聯').trim().slice(0, 12)
    const edgeId = `${sourceId}-${targetId}-${rel}`
    const existingEdge = next.edges.find((e) => e.id === edgeId)

    if (existingEdge) {
      existingEdge.weight = Math.min(100, existingEdge.weight + 2.5)
    } else {
      next.edges.push({
        id: edgeId,
        source: sourceId,
        target: targetId,
        label: rel,
        weight: 10,
        category: cat,
      })
    }

    // Spreading activation boost to direct neighbors
    spreadActivationInPlace(next, sourceId, 1.5)
    spreadActivationInPlace(next, targetId, 1.5)
  }

  next.saveCount += 1
  if (next.saveCount % 6 === 0) {
    next = decayMemory(next)
  }
  next.lastUpdated = now
  return next
}

function spreadActivationInPlace(graph: HippocampusGraph, nodeId: string, amount: number): void {
  const neighborIds = new Set<string>()
  for (const edge of graph.edges) {
    if (edge.source === nodeId) neighborIds.add(edge.target)
    else if (edge.target === nodeId) neighborIds.add(edge.source)
  }
  for (const node of graph.nodes) {
    if (neighborIds.has(node.id) && node.type !== 'origin') {
      node.weight = Math.min(200, node.weight + amount)
    }
  }
}

export function decayMemory(graph: HippocampusGraph): HippocampusGraph {
  const DECAY = 0.96
  const MIN_WEIGHT = 2.5
  const next = cloneGraph(graph)

  next.edges = next.edges
    .map((e) => ({ ...e, weight: Number((e.weight * DECAY).toFixed(2)) }))
    .filter((e) => e.weight >= MIN_WEIGHT)

  const connectedNodeIds = new Set<string>()
  for (const e of next.edges) {
    connectedNodeIds.add(e.source)
    connectedNodeIds.add(e.target)
  }

  next.nodes = next.nodes
    .map((n) =>
      n.type === 'origin' || n.tier === 'core'
        ? n
        : { ...n, weight: Number((n.weight * DECAY).toFixed(2)) }
    )
    .filter(
      (n) =>
        n.type === 'origin' ||
        n.tier === 'core' ||
        (n.weight >= MIN_WEIGHT && connectedNodeIds.has(n.id))
    )

  const activeIds = new Set(next.nodes.map((n) => n.id))
  next.edges = next.edges.filter((e) => activeIds.has(e.source) && activeIds.has(e.target))
  next.lastUpdated = Date.now()
  return next
}

export function toggleNodeTier(graph: HippocampusGraph, nodeId: string): HippocampusGraph {
  const next = cloneGraph(graph)
  const target = next.nodes.find((n) => n.id === nodeId)
  if (!target || target.type === 'origin') return graph
  target.tier = target.tier === 'core' ? 'archival' : 'core'
  next.lastUpdated = Date.now()
  return next
}

export function deleteNodeById(graph: HippocampusGraph, nodeId: string): HippocampusGraph {
  const target = graph.nodes.find((n) => n.id === nodeId)
  if (!target || target.type === 'origin') return graph
  const next = cloneGraph(graph)
  next.nodes = next.nodes.filter((n) => n.id !== nodeId)
  next.edges = next.edges.filter((e) => e.source !== nodeId && e.target !== nodeId)
  next.lastUpdated = Date.now()
  return next
}

export interface RetrievedMemorySubgraph {
  nodes: Array<MemoryNode & { score: number }>
  edges: MemoryEdge[]
  formattedPrompt: string
}

/**
 * Biological Graph RAG using Adjacency List Spreading Activation.
 * Actually invoked on every turn (fixing desktop Aibo where queryMemories was unused!).
 */
export function queryMemories(
  graph: HippocampusGraph,
  queryText: string,
  limit = 6
): RetrievedMemorySubgraph {
  const query = queryText.trim().toLowerCase()
  const scores: Record<string, number> = {}

  for (const node of graph.nodes) {
    if (node.type === 'origin') continue
    let score = Math.min(20, (node.weight || 0) * 0.12)
    if (node.tier === 'core') score += 4

    if (query) {
      const haystack = `${node.label} ${node.compact ?? ''} ${node.category}`.toLowerCase()
      if (query.includes(node.label.toLowerCase()) || haystack.includes(query)) {
        score += 55
      } else {
        const tokens = query.split(/[\s,，.。!！?？、]+/).filter((t) => t.length > 1)
        for (const token of tokens) {
          if (haystack.includes(token)) {
            score += 22
          } else if (token.length >= 2) {
            for (let i = 0; i < token.length - 1; i++) {
              if (haystack.includes(token.slice(i, i + 2))) score += 4
            }
          }
        }
      }
    }
    scores[node.id] = score
  }

  // Build adjacency list O(E)
  const adjacency = new Map<string, string[]>()
  for (const edge of graph.edges) {
    const src = adjacency.get(edge.source) ?? []
    src.push(edge.target)
    adjacency.set(edge.source, src)

    const tgt = adjacency.get(edge.target) ?? []
    tgt.push(edge.source)
    adjacency.set(edge.target, tgt)
  }

  // Spreading activation from strongly matched neurons
  const directMatches = Object.keys(scores).filter((id) => scores[id] >= 28)
  for (const srcId of directMatches) {
    const spread = scores[srcId] * 0.35
    for (const neighborId of adjacency.get(srcId) ?? []) {
      if (scores[neighborId] !== undefined) {
        scores[neighborId] += spread
      }
    }
  }

  const topNodes = graph.nodes
    .filter((n) => n.type !== 'origin' && (scores[n.id] ?? 0) > 0)
    .map((n) => ({ ...n, score: scores[n.id] ?? 0 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)

  const topSet = new Set(topNodes.map((n) => n.id))
  const relatedEdges = graph.edges.filter(
    (e) =>
      (topSet.has(e.source) && topSet.has(e.target)) ||
      ((e.source === 'user' || e.source === 'aibo') && topSet.has(e.target))
  )

  if (topNodes.length === 0) {
    return { nodes: [], edges: [], formattedPrompt: '' }
  }

  const nodeLabel = (id: string) =>
    graph.nodes.find((n) => n.id === id)?.label ?? id

  const lines: string[] = []
  if (relatedEdges.length > 0) {
    const edgeStrs = relatedEdges
      .slice(0, 6)
      .map((e) => `「${nodeLabel(e.source)}」—(${e.label})→「${nodeLabel(e.target)}」`)
    lines.push(`聯想突觸：${edgeStrs.join('；')}`)
  }

  const conceptStrs = topNodes.map(
    (n) => `${n.label}${n.compact ? `(${n.compact})` : ''}[${n.category}]`
  )
  lines.push(`喚醒概念：${conceptStrs.join('、')}`)

  return {
    nodes: topNodes,
    edges: relatedEdges,
    formattedPrompt: lines.join('\n'),
  }
}

/**
 * Import Desktop Aibo's legacy `NEURAL_STORAGE_LONG.json` cleanly into Aibo Web.
 */
export function importLegacyAiboGraph(rawJson: unknown): HippocampusGraph | null {
  if (!rawJson || typeof rawJson !== 'object') return null
  const obj = rawJson as Record<string, unknown>
  if (!Array.isArray(obj.nodes) || !Array.isArray(obj.edges)) return null

  const now = Date.now()
  const nodes: MemoryNode[] = []
  const seen = new Set<string>()

  for (const raw of obj.nodes) {
    if (!raw || typeof raw !== 'object') continue
    const rec = raw as Record<string, unknown>
    const label = typeof rec.label === 'string' ? rec.label.trim() : ''
    const id = typeof rec.id === 'string' ? rec.id.toLowerCase() : label.toLowerCase()
    const isOrigin = rec.type === 'origin' || id === 'user' || id === 'aibo'
    if (!isOrigin && !isCleanConcept(label)) continue
    if (!id || seen.has(id)) continue
    seen.add(id)

    const cat = normalizeCategory(typeof rec.category === 'string' ? rec.category : undefined)
    nodes.push({
      id,
      label: label || id,
      weight: typeof rec.weight === 'number' && Number.isFinite(rec.weight) ? rec.weight : 10,
      type: isOrigin ? 'origin' : 'entity',
      category: cat,
      tier: isOrigin || (typeof rec.weight === 'number' && rec.weight >= 25) ? 'core' : 'archival',
      lastAccessed: typeof rec.last_accessed === 'number' ? rec.last_accessed : now,
    })
  }

  const edges: MemoryEdge[] = []
  for (const raw of obj.edges) {
    if (!raw || typeof raw !== 'object') continue
    const rec = raw as Record<string, unknown>
    const source = typeof rec.source === 'string' ? rec.source.toLowerCase() : ''
    const target = typeof rec.target === 'string' ? rec.target.toLowerCase() : ''
    if (!seen.has(source) || !seen.has(target) || source === target) continue
    const label = typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : '關聯'
    edges.push({
      id: typeof rec.id === 'string' ? rec.id : `${source}-${target}-${label}`,
      source,
      target,
      label,
      weight: typeof rec.weight === 'number' ? rec.weight : 10,
      category: normalizeCategory(typeof rec.category === 'string' ? rec.category : undefined),
    })
  }

  return {
    nodes,
    edges,
    observations: [],
    saveCount: 0,
    lastUpdated: now,
  }
}

export function exportHippocampusMarkdown(graph: HippocampusGraph): string {
  const safeId = (id: string) => `n_${id.replace(/[^a-zA-Z0-9_\u4e00-\u9fff]/g, '_')}`
  const lines: string[] = [
    '# MEMORY.md — Aibo Web 海馬體記憶圖譜',
    '',
    `> 匯出時間：${new Date().toLocaleString('zh-TW')} · 神經元 ${graph.nodes.length} 個 · 突觸 ${graph.edges.length} 條`,
    '',
    '## 1. Mermaid 神經網絡圖',
    '',
    '```mermaid',
    'graph TD',
  ]

  for (const n of graph.nodes) {
    lines.push(`  ${safeId(n.id)}["${n.label} (w:${Math.round(n.weight)})"]`)
  }
  for (const e of graph.edges) {
    lines.push(`  ${safeId(e.source)} -- "${e.label}" --> ${safeId(e.target)}`)
  }
  lines.push('```', '', '## 2. Obsidian 雙鏈節點清單', '')

  for (const n of graph.nodes) {
    if (n.type === 'origin') continue
    const rels = graph.edges
      .filter((e) => e.source === n.id || e.target === n.id)
      .map((e) => {
        const otherId = e.source === n.id ? e.target : e.source
        const other = graph.nodes.find((x) => x.id === otherId)?.label ?? otherId
        return `[[${other}]] (${e.label})`
      })
    lines.push(
      `- **[[${n.label}]]** \`[${n.category} · ${n.tier === 'core' ? '核心' : '封存'} · w:${Math.round(n.weight)}]\`${
        rels.length > 0 ? ` — ${rels.join('、')}` : ''
      }`
    )
  }

  return lines.join('\n')
}

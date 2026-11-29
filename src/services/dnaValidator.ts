import type { DnaGenome } from '../types/aibo'

export interface GenomeValidationResult {
  ok: boolean
  errors: string[]
  sanitized?: DnaGenome
}

export const PULSE_MIN_MS = 300_000 // 5 min
export const PULSE_MAX_MS = 1_200_000 // 20 min
export const PROACTIVE_MIN = 0.1
export const PROACTIVE_MAX = 0.8

const FORBIDDEN_ROBOTIC_PATTERNS = [
  /系統優化模組/,
  /數據收集器/,
  /冷冰冰的機器/,
]

/**
 * Data-driven replacement for legacy `vm.Script` JS rewriting.
 * Guarantees Aibo's DNA genome always stays syntactically & semantically safe.
 */
export function validateDnaGenome(candidate: Partial<DnaGenome>, base: DnaGenome): GenomeValidationResult {
  const errors: string[] = []

  const systemPrompt = (candidate.systemPrompt ?? base.systemPrompt).trim()
  const thoughtPrompt = (candidate.thoughtPrompt ?? base.thoughtPrompt).trim()
  const ownerName = (candidate.ownerName ?? base.ownerName).trim() || 'cris'
  const companionName = (candidate.companionName ?? base.companionName).trim() || 'Aibo'
  const wordCountPreference =
    (candidate.wordCountPreference ?? base.wordCountPreference).trim() || '100-220 字'

  const pulseMs = Number(
    candidate.autonomousPulseIntervalMs ?? base.autonomousPulseIntervalMs
  )
  const proactiveChance = Number(
    candidate.proactiveActionChance ?? base.proactiveActionChance
  )

  if (systemPrompt.length < 30 || systemPrompt.length > 1500) {
    errors.push('人格設定（systemPrompt）長度必須介於 30 到 1500 字元之間。')
  }

  if (thoughtPrompt.length < 15 || thoughtPrompt.length > 800) {
    errors.push('思考準則（thoughtPrompt）長度必須介於 15 到 800 字元之間。')
  }

  for (const pattern of FORBIDDEN_ROBOTIC_PATTERNS) {
    if (pattern.test(systemPrompt)) {
      errors.push('人格設定包含過於冰冷的系統化語句，已由安全護盾攔截。')
      break
    }
  }

  if (!Number.isFinite(pulseMs) || pulseMs < PULSE_MIN_MS || pulseMs > PULSE_MAX_MS) {
    errors.push(`自主脈動週期必須介於 ${PULSE_MIN_MS / 60_000} 到 ${PULSE_MAX_MS / 60_000} 分鐘之間。`)
  }

  if (
    !Number.isFinite(proactiveChance) ||
    proactiveChance < PROACTIVE_MIN ||
    proactiveChance > PROACTIVE_MAX
  ) {
    errors.push(`主動發言機率必須介於 ${PROACTIVE_MIN} 到 ${PROACTIVE_MAX} 之間。`)
  }

  if (errors.length > 0) {
    return { ok: false, errors }
  }

  // Strip accidental duplicated header lines from LLM output
  const cleanedPrompt = systemPrompt.replace(/^(我的存在設定（SYSTEM_PROMPT）是：\s*)+/g, '').trim()

  return {
    ok: true,
    errors: [],
    sanitized: {
      version: Math.max(base.version, candidate.version ?? base.version),
      ownerName,
      companionName,
      systemPrompt: cleanedPrompt,
      thoughtPrompt,
      wordCountPreference,
      autonomousPulseIntervalMs: Math.round(pulseMs),
      proactiveActionChance: Number(proactiveChance.toFixed(2)),
      updatedAt: candidate.updatedAt ?? Date.now(),
      evolutionReason: candidate.evolutionReason?.trim() || base.evolutionReason,
    },
  }
}

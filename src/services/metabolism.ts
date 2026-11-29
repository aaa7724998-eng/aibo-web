import type { ExpressionId, MetabolismState } from '../types/aibo'

export interface TimeContext {
  slot: string
  vibe: string
  full: string
  hour: number
}

export function getTimeContext(now = new Date()): TimeContext {
  const hour = now.getHours()
  const dateStr = now.toLocaleDateString('zh-TW', {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  })
  const timeStr = now.toLocaleTimeString('zh-TW', {
    hour: '2-digit',
    minute: '2-digit',
  })

  let slot = ''
  let vibe = ''

  if (hour >= 5 && hour < 9) {
    slot = '清晨'
    vibe = '天色剛亮，空氣帶著淡淡清涼感，適合慢慢醒來。'
  } else if (hour >= 9 && hour < 12) {
    slot = '早上'
    vibe = '光線明亮穩定，是一天裡思緒最清晰的時候。'
  } else if (hour >= 12 && hour < 14) {
    slot = '中午'
    vibe = '正午帶著微微慵懶，適合短暫歇口氣。'
  } else if (hour >= 14 && hour < 18) {
    slot = '午後'
    vibe = '斜照的陽光柔和而溫暖，適合專心也適合喝杯茶。'
  } else if (hour >= 18 && hour < 22) {
    slot = '傍晚與夜晚'
    vibe = '室內的燈亮了起來，氛圍變得安心而柔和。'
  } else if (hour >= 22 || hour < 2) {
    slot = '深夜'
    vibe = '世界安靜了下來，螢幕的光顯得格外溫柔。'
  } else {
    slot = '凌晨'
    vibe = '萬籟俱寂的時刻，只有少數醒著的靈魂彼此陪伴。'
  }

  return {
    slot,
    vibe,
    full: `現在是 ${dateStr} ${slot} ${timeStr}。${vibe}`,
    hour,
  }
}

function deriveLabels(energy: number, valence: number): Pick<MetabolismState, 'status' | 'moodLabel'> {
  const status: MetabolismState['status'] =
    energy < 20 ? '極度疲勞' : energy < 50 ? '些許疲憊' : '良好'

  const moodLabel =
    valence > 0.55
      ? '愉悅且充滿活力'
      : valence > 0.15
        ? '平靜且好奇'
        : valence > -0.35
          ? '安靜內省中'
          : '有些低落、想被安慰'

  return { status, moodLabel }
}

/**
 * Passive energy recovery based on elapsed idle minutes since last active timestamp.
 */
export function recoverMetabolism(current: MetabolismState, now = Date.now()): MetabolismState {
  const elapsedMin = Math.max(0, (now - current.lastActiveAt) / 60_000)
  if (elapsedMin < 0.2) return current

  const recoveredEnergy = Math.min(100, current.energy + elapsedMin * 1.4)
  // Gentle return toward calm baseline arousal
  const nextArousal = current.arousal + (0.45 - current.arousal) * Math.min(1, elapsedMin / 30)
  const labels = deriveLabels(recoveredEnergy, current.valence)

  return {
    ...current,
    energy: Number(recoveredEnergy.toFixed(1)),
    arousal: Number(nextArousal.toFixed(2)),
    ...labels,
    lastActiveAt: now,
  }
}

const POSITIVE_CUES = ['好', '棒', '喜歡', '愛', '開心', '謝謝', '感謝', '厲害', '漂亮', '讚', '溫暖']
const NEGATIVE_CUES = ['累', '疲憊', '煩', '難過', '壓力', '失敗', '討厭', '焦慮', '卡住', '崩潰', '無力']

export function updateMetabolismAfterTurn(
  current: MetabolismState,
  userText: string,
  assistantText: string,
  now = Date.now()
): MetabolismState {
  const recovered = recoverMetabolism(current, now)
  const cost = Math.min(12, assistantText.length / 65 + 1.8)
  const energy = Math.max(5, Math.min(100, recovered.energy - cost))

  let valence = recovered.valence
  let arousal = recovered.arousal

  if (userText.length > 1) {
    if (/[!！]/.test(userText)) arousal = Math.min(1, arousal + 0.08)
    if (/[?？]/.test(userText)) arousal = Math.min(1, arousal + 0.04)

    for (const cue of POSITIVE_CUES) {
      if (userText.includes(cue)) valence = Math.min(1, valence + 0.06)
    }
    for (const cue of NEGATIVE_CUES) {
      if (userText.includes(cue)) valence = Math.max(-1, valence - 0.05)
    }
  }

  const labels = deriveLabels(energy, valence)
  return {
    energy: Number(energy.toFixed(1)),
    valence: Number(valence.toFixed(2)),
    arousal: Number(arousal.toFixed(2)),
    ...labels,
    lastActiveAt: now,
  }
}

export function suggestExpressionFromContext(
  userText: string,
  metabolism: MetabolismState
): ExpressionId {
  if (/累|疲憊|難過|壓力|煩|哭|焦慮/.test(userText)) return '5QAQ'
  if (/程式|code|bug|除錯|架構|typescript|react/i.test(userText)) return '7keyboard'
  if (/驚喜|太棒|讚|哇|發現|好玩|開心/.test(userText)) return '4OAO'
  if (/為什麼|怎麼|研究|查一下|想法|點子/.test(userText)) return '6i gi a ri'
  if (metabolism.energy < 25) return '5QAQ'
  if (metabolism.valence > 0.6) return '3clever'
  return 'default'
}

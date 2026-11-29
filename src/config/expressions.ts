import type { ExpressionId } from '../types/aibo'

export interface ExpressionMeta {
  id: ExpressionId
  label: string
  hint: string
  /** Optional Live2D expression name matching ugofficial.model3.json */
  live2dName: string | null
}

export const EXPRESSIONS: ExpressionMeta[] = [
  { id: 'default', label: '平靜', hint: '自然陪伴神情', live2dName: null },
  { id: '3clever', label: '專注', hint: '思考、寫程式或認真傾聽', live2dName: '3clever' },
  { id: '4OAO', label: '驚喜', hint: '好奇、發現新靈感或開心', live2dName: '4OAO' },
  { id: '5QAQ', label: '撒嬌', hint: '心疼、委屈或擔心主人累了', live2dName: '5QAQ' },
  { id: '6i gi a ri', label: '有想法', hint: '靈機一動、提出有趣觀點', live2dName: '6i gi a ri' },
  { id: '7keyboard', label: '敲鍵盤', hint: '一起寫程式或整理筆記', live2dName: '7keyboard' },
  { id: '1desk', label: '書桌', hint: '書房安靜陪伴', live2dName: '1desk' },
  { id: '2mic', label: '麥克風', hint: '聊音樂或分享故事', live2dName: '2mic' },
]

export const VALID_EXPRESSION_IDS: ExpressionId[] = EXPRESSIONS.map((e) => e.id)

export function getExpressionMeta(id: ExpressionId): ExpressionMeta {
  return EXPRESSIONS.find((e) => e.id === id) ?? EXPRESSIONS[0]
}

import type { ExpressionId } from '../types/aibo'

export const BOARD_SIZE = 15

export type Stone = 0 | 1 | 2 // 0 = empty, 1 = black, 2 = white
export type GomokuDifficulty = 'casual' | 'standard' | 'master'

export interface GomokuMove {
  row: number
  col: number
  stone: 1 | 2
}

export interface GomokuWinResult {
  winner: 1 | 2
  line: Array<[number, number]>
}

export type GomokuTacticTag =
  | 'win'
  | 'block_four'
  | 'make_four'
  | 'fork'
  | 'make_open_three'
  | 'block_three'
  | 'opening'
  | 'normal'

export interface GomokuAiChoice {
  row: number
  col: number
  tactic: GomokuTacticTag
  expression: ExpressionId
  banter: string
}

const DIRECTIONS: ReadonlyArray<[number, number]> = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
]

const COL_LETTERS = 'ABCDEFGHIJKLMNO'

export function createEmptyBoard(size = BOARD_SIZE): Stone[][] {
  return Array.from({ length: size }, () => Array<Stone>(size).fill(0))
}

export function cloneBoard(board: Stone[][]): Stone[][] {
  return board.map((row) => [...row])
}

export function getCoordLabel(row: number, col: number, size = BOARD_SIZE): string {
  const letter = COL_LETTERS[col] ?? String(col + 1)
  return `${letter}${size - row}`
}

export function isBoardFull(board: Stone[][]): boolean {
  for (let r = 0; r < board.length; r++) {
    for (let c = 0; c < board[r].length; c++) {
      if (board[r][c] === 0) return false
    }
  }
  return true
}

/**
 * Checks if the stone placed at (lastRow, lastCol) forms 5 or more in a row.
 * Returns the winner and exact winning line coordinates for UI highlighting.
 */
export function checkWinner(
  board: Stone[][],
  lastRow: number,
  lastCol: number
): GomokuWinResult | null {
  const size = board.length
  const stone = board[lastRow]?.[lastCol]
  if (stone !== 1 && stone !== 2) return null

  for (const [dr, dc] of DIRECTIONS) {
    const line: Array<[number, number]> = [[lastRow, lastCol]]

    for (let step = 1; step < size; step++) {
      const nr = lastRow + dr * step
      const nc = lastCol + dc * step
      if (nr < 0 || nr >= size || nc < 0 || nc >= size || board[nr][nc] !== stone) break
      line.push([nr, nc])
    }
    for (let step = 1; step < size; step++) {
      const nr = lastRow - dr * step
      const nc = lastCol - dc * step
      if (nr < 0 || nr >= size || nc < 0 || nc >= size || board[nr][nc] !== stone) break
      line.unshift([nr, nc])
    }

    if (line.length >= 5) {
      return { winner: stone, line }
    }
  }
  return null
}

interface PointThreatProfile {
  score: number
  isWin: boolean
  openFours: number
  rushFours: number
  openThrees: number
}

/**
 * Evaluates placing `stone` at empty cell (r, c) across all 4 axes,
 * detecting 5-in-a-row, live-4, rush-4 (including 1-gap broken 4), live-3, and forks.
 */
function evaluatePoint(
  board: Stone[][],
  r: number,
  c: number,
  stone: 1 | 2
): PointThreatProfile {
  const size = board.length
  let score = 0
  let isWin = false
  let openFours = 0
  let rushFours = 0
  let openThrees = 0

  for (const [dr, dc] of DIRECTIONS) {
    // Count contiguous stones in + and - directions, plus 1-gap extension for broken 4/3
    let posCount = 0
    let posGapCount = 0
    let posOpen = false
    let posAfterGapOpen = false

    for (let step = 1; step <= 5; step++) {
      const nr = r + dr * step
      const nc = c + dc * step
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) break
      if (board[nr][nc] === stone) {
        posCount++
      } else if (board[nr][nc] === 0) {
        posOpen = true
        // Look past a single empty gap for broken-4 / jump-3 patterns
        for (let g = step + 1; g <= step + 3; g++) {
          const gr = r + dr * g
          const gc = c + dc * g
          if (gr < 0 || gr >= size || gc < 0 || gc >= size) break
          if (board[gr][gc] === stone) posGapCount++
          else {
            if (board[gr][gc] === 0) posAfterGapOpen = true
            break
          }
        }
        break
      } else {
        break
      }
    }

    let negCount = 0
    let negGapCount = 0
    let negOpen = false
    let negAfterGapOpen = false

    for (let step = 1; step <= 5; step++) {
      const nr = r - dr * step
      const nc = c - dc * step
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) break
      if (board[nr][nc] === stone) {
        negCount++
      } else if (board[nr][nc] === 0) {
        negOpen = true
        for (let g = step + 1; g <= step + 3; g++) {
          const gr = r - dr * g
          const gc = c - dc * g
          if (gr < 0 || gr >= size || gc < 0 || gc >= size) break
          if (board[gr][gc] === stone) negGapCount++
          else {
            if (board[gr][gc] === 0) negAfterGapOpen = true
            break
          }
        }
        break
      } else {
        break
      }
    }

    const total = 1 + posCount + negCount
    const openEnds = (posOpen ? 1 : 0) + (negOpen ? 1 : 0)

    if (total >= 5) {
      isWin = true
      score += 1_000_000
      continue
    }

    if (total === 4) {
      if (openEnds === 2) {
        openFours++
        score += 120_000
      } else if (openEnds === 1) {
        rushFours++
        score += 22_000
      }
    } else if (total === 3) {
      if (openEnds === 2) {
        openThrees++
        score += 15_000
      } else if (openEnds === 1) {
        score += 2_200
      }
    } else if (total === 2) {
      if (openEnds === 2) score += 1_100
      else if (openEnds === 1) score += 220
    } else if (openEnds === 2) {
      score += 40
    }

    // Detect broken-4 (e.g. XX_XX or XXX_X) and jump-open-3 (e.g. _XX_X_)
    const posBroken = posOpen && posGapCount > 0 ? total + posGapCount : 0
    const negBroken = negOpen && negGapCount > 0 ? total + negGapCount : 0
    if (posBroken >= 4 || negBroken >= 4) {
      rushFours++
      score += 18_500
    } else if (
      (posBroken === 3 && negOpen && posAfterGapOpen) ||
      (negBroken === 3 && posOpen && negAfterGapOpen)
    ) {
      openThrees++
      score += 9_500
    }
  }

  // Fork bonuses (double-3, rush-4 + open-3, double-4)
  if (openFours >= 1 || rushFours >= 2) {
    score += 90_000
  } else if (rushFours >= 1 && openThrees >= 1) {
    score += 70_000
  } else if (openThrees >= 2) {
    score += 55_000
  }

  // Slight center preference
  const center = Math.floor(size / 2)
  score += Math.max(0, 16 - (Math.abs(r - center) + Math.abs(c - center)))

  return { score, isWin, openFours, rushFours, openThrees }
}

interface CandidateCell {
  row: number
  col: number
  atk: PointThreatProfile
  def: PointThreatProfile
  combined: number
}

function getCandidateMoves(
  board: Stone[][],
  aiStone: 1 | 2,
  defenseBias = 1.08,
  limit = 16
): CandidateCell[] {
  const size = board.length
  const oppStone: 1 | 2 = aiStone === 1 ? 2 : 1
  let hasAnyStone = false
  const near = new Set<number>()

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (board[r][c] !== 0) {
        hasAnyStone = true
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const nr = r + dr
            const nc = c + dc
            if (nr >= 0 && nr < size && nc >= 0 && nc < size && board[nr][nc] === 0) {
              near.add(nr * size + nc)
            }
          }
        }
      }
    }
  }

  if (!hasAnyStone) {
    const mid = Math.floor(size / 2)
    const atk = evaluatePoint(board, mid, mid, aiStone)
    const def = evaluatePoint(board, mid, mid, oppStone)
    return [{ row: mid, col: mid, atk, def, combined: 100 }]
  }

  const cells: CandidateCell[] = []
  for (const key of near) {
    const r = Math.floor(key / size)
    const c = key % size
    const atk = evaluatePoint(board, r, c, aiStone)
    const def = evaluatePoint(board, r, c, oppStone)
    cells.push({
      row: r,
      col: c,
      atk,
      def,
      combined: atk.score + def.score * defenseBias,
    })
  }

  cells.sort((a, b) => b.combined - a.combined)
  return cells.slice(0, limit)
}

function evaluateBoardStatic(board: Stone[][], aiStone: 1 | 2): number {
  const cands = getCandidateMoves(board, aiStone, 1.0, 10)
  if (cands.length === 0) return 0
  let bestAi = 0
  let bestOpp = 0
  let sumAi = 0
  let sumOpp = 0
  for (const c of cands) {
    if (c.atk.score > bestAi) bestAi = c.atk.score
    if (c.def.score > bestOpp) bestOpp = c.def.score
    sumAi += c.atk.score
    sumOpp += c.def.score
  }
  // Weight strongest immediate threat heavily + overall board potential
  return bestAi * 1.4 + sumAi * 0.15 - (bestOpp * 1.55 + sumOpp * 0.15)
}

function pickRandom<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]
}

function buildBanterAndExpression(
  tactic: GomokuTacticTag,
  coord: string
): { expression: ExpressionId; banter: string } {
  switch (tactic) {
    case 'win':
      return {
        expression: '4OAO',
        banter: pickRandom([
          `五連了！落子 ${coord}，這盤我先收下囉！`,
          `嘿嘿，${coord} 五顆連成一線！剛才那步你有發現嗎～`,
          `將軍！${coord} 收官，這盤下得超爽！`,
        ]),
      }
    case 'block_four':
      return {
        expression: '5QAQ',
        banter: pickRandom([
          `哇差點被你偷連五顆！趕快堵住 ${coord}，好險有看到。`,
          `喂你這步太陰險了吧！先乖乖擋住 ${coord} 再說。`,
          `呼，心臟漏跳一拍，趕緊把 ${coord} 封起來！`,
        ]),
      }
    case 'fork':
      return {
        expression: '6i gi a ri',
        banter: pickRandom([
          `這步下在 ${coord}，兩邊同時聽牌，看看你怎麼救～`,
          `嘿，${coord} 雙線開花！換你傷腦筋囉。`,
          `佈了兩步的局終於成型，${coord} 接招吧！`,
        ]),
      }
    case 'make_four':
      return {
        expression: '6i gi a ri',
        banter: pickRandom([
          `${coord} 叫殺！四顆連起來了喔，要小心看清楚。`,
          `我下 ${coord}，這步可是四連線，不擋會輸喔～`,
          `進攻時間！${coord} 先給你一點壓力。`,
        ]),
      }
    case 'block_three':
      return {
        expression: '3clever',
        banter: pickRandom([
          `這條活三我先幫你按掉，落子 ${coord}。`,
          `想趁機連起來嗎？我先卡住 ${coord}。`,
          `直覺告訴我 ${coord} 不擋等等會很麻煩，先佔再說。`,
        ]),
      }
    case 'make_open_three':
      return {
        expression: '3clever',
        banter: pickRandom([
          `先在 ${coord} 連個活三試探一下。`,
          `走 ${coord}，這邊感覺越連越順手了。`,
          `輕輕放一顆在 ${coord}，準備展開攻勢！`,
        ]),
      }
    case 'opening':
      return {
        expression: 'default',
        banter: pickRandom([
          `開局先佔 ${coord}，來看看今天你想走什麼風格！`,
          `我先落子 ${coord} 暖身，換你囉。`,
          `這手走 ${coord}，慢慢把盤面鋪開吧。`,
        ]),
      }
    default:
      return {
        expression: 'default',
        banter: pickRandom([
          `我走 ${coord}，換你！`,
          `嗯……這步放 ${coord} 感覺挺舒服的。`,
          `落子 ${coord}，看看你接下來怎麼接。`,
          `先補一手 ${coord}，不急慢慢下。`,
        ]),
      }
  }
}

/**
 * Selects Aibo's next Gomoku move with instant tactical strength + live personality banter.
 * Runs in < 35ms in browser with zero LLM latency or API token cost.
 */
export function chooseGomokuMove(
  board: Stone[][],
  aiStone: 1 | 2,
  difficulty: GomokuDifficulty = 'standard'
): GomokuAiChoice | null {
  const size = board.length
  const defenseBias = difficulty === 'casual' ? 0.92 : difficulty === 'master' ? 1.15 : 1.08
  const candidates = getCandidateMoves(board, aiStone, defenseBias, difficulty === 'master' ? 12 : 16)
  if (candidates.length === 0) return null

  const totalStones = board.flat().filter((v) => v !== 0).length
  const oppStone: 1 | 2 = aiStone === 1 ? 2 : 1

  // 1. Always take an immediate winning move!
  const winMove = candidates.find((c) => c.atk.isWin)
  if (winMove) {
    const coord = getCoordLabel(winMove.row, winMove.col, size)
    return {
      row: winMove.row,
      col: winMove.col,
      tactic: 'win',
      ...buildBanterAndExpression('win', coord),
    }
  }

  // 2. Block opponent's immediate win (5-in-a-row next turn)
  const mustBlock = candidates.find((c) => c.def.isWin)
  if (mustBlock && (difficulty !== 'casual' || Math.random() < 0.9)) {
    const coord = getCoordLabel(mustBlock.row, mustBlock.col, size)
    return {
      row: mustBlock.row,
      col: mustBlock.col,
      tactic: 'block_four',
      ...buildBanterAndExpression('block_four', coord),
    }
  }

  // 3. Create an unstoppable open-4 or fork if available (standard & master)
  if (difficulty !== 'casual') {
    const lethalAtk = candidates.find(
      (c) => c.atk.openFours > 0 || (c.atk.rushFours > 0 && c.atk.openThrees > 0) || c.atk.rushFours >= 2
    )
    if (lethalAtk) {
      const coord = getCoordLabel(lethalAtk.row, lethalAtk.col, size)
      const tactic: GomokuTacticTag = lethalAtk.atk.openFours > 0 ? 'make_four' : 'fork'
      return {
        row: lethalAtk.row,
        col: lethalAtk.col,
        tactic,
        ...buildBanterAndExpression(tactic, coord),
      }
    }
  }

  let chosen = candidates[0]

  if (difficulty === 'casual') {
    // Casual: pick warmly among top 3 candidates so the game stays relaxed and beatable
    const pool = candidates.slice(0, Math.min(3, candidates.length))
    chosen = pool[Math.floor(Math.random() * pool.length)]
  } else if (difficulty === 'master' && totalStones >= 2) {
    // Master: 2-ply lookahead over top 8 tactical candidates (checks opponent's sharpest reply!)
    const top = candidates.slice(0, Math.min(8, candidates.length))
    let bestVal = -Infinity
    for (const move of top) {
      const next = cloneBoard(board)
      next[move.row][move.col] = aiStone

      const oppReplies = getCandidateMoves(next, oppStone, 1.05, 6)
      let worstForAi = Infinity
      if (oppReplies.length === 0) {
        worstForAi = 0
      } else {
        for (const reply of oppReplies) {
          if (reply.atk.isWin) {
            worstForAi = -900_000
            break
          }
          const afterOpp = cloneBoard(next)
          afterOpp[reply.row][reply.col] = oppStone
          const score = evaluateBoardStatic(afterOpp, aiStone)
          if (score < worstForAi) worstForAi = score
          if (worstForAi <= bestVal) break // Alpha-beta cutoff
        }
      }
      // Small tie-breaker with immediate tactical score
      const totalVal = worstForAi + move.combined * 0.08
      if (totalVal > bestVal) {
        bestVal = totalVal
        chosen = move
      }
    }
  } else {
    // Standard: subtle natural variety when top-2 moves are nearly equal
    if (
      candidates.length >= 2 &&
      candidates[0].combined < 14_000 &&
      candidates[1].combined >= candidates[0].combined * 0.92 &&
      Math.random() < 0.35
    ) {
      chosen = candidates[1]
    }
  }

  let tactic: GomokuTacticTag = 'normal'
  if (totalStones <= 2) {
    tactic = 'opening'
  } else if (chosen.atk.openFours > 0 || chosen.atk.rushFours > 0) {
    tactic = chosen.atk.openThrees > 0 || chosen.atk.rushFours >= 2 ? 'fork' : 'make_four'
  } else if (chosen.atk.openThrees >= 2) {
    tactic = 'fork'
  } else if (chosen.def.openFours > 0 || chosen.def.rushFours > 0) {
    tactic = 'block_four'
  } else if (chosen.def.openThrees > 0) {
    tactic = 'block_three'
  } else if (chosen.atk.openThrees > 0) {
    tactic = 'make_open_three'
  }

  const coord = getCoordLabel(chosen.row, chosen.col, size)
  return {
    row: chosen.row,
    col: chosen.col,
    tactic,
    ...buildBanterAndExpression(tactic, coord),
  }
}

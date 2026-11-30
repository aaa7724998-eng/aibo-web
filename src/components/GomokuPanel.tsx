import { MessageCircle, RotateCcw, Sparkles, Trophy, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BOARD_SIZE,
  checkWinner,
  chooseGomokuMove,
  cloneBoard,
  createEmptyBoard,
  getCoordLabel,
  isBoardFull,
  type GomokuDifficulty,
  type GomokuMove,
  type Stone,
} from '../services/gomokuEngine'
import type { ExpressionId } from '../types/aibo'

export interface GomokuStats {
  userWins: number
  aiboWins: number
  draws: number
}

export interface GomokuGameSummary {
  outcome: 'user_win' | 'aibo_win' | 'draw'
  moveCount: number
  difficulty: GomokuDifficulty
  userStone: 1 | 2
  opener: string
}

interface GomokuPanelProps {
  companionName: string
  ownerName: string
  stats: GomokuStats
  onSetExpression: (expr: ExpressionId) => void
  onSetCaption: (text: string) => void
  onGameFinished: (summary: GomokuGameSummary) => void
  onDiscussGame: (opener: string, summaryThought: string) => void
}

const DIFFICULTY_META: Record<GomokuDifficulty, { label: string; hint: string }> = {
  casual: { label: '輕鬆聊', hint: '放水陪玩，輕鬆下著聊' },
  standard: { label: '認真對弈', hint: '會抓活三與四連，有來有往' },
  master: { label: '棋聖模式', hint: '雙層預讀反制，全力應戰' },
}

const STAR_POINTS: ReadonlyArray<[number, number]> = [
  [3, 3],
  [3, 11],
  [7, 7],
  [11, 3],
  [11, 11],
]

export function GomokuPanel({
  companionName,
  ownerName,
  stats,
  onSetExpression,
  onSetCaption,
  onGameFinished,
  onDiscussGame,
}: GomokuPanelProps) {
  const [board, setBoard] = useState<Stone[][]>(() => createEmptyBoard(BOARD_SIZE))
  const [moves, setMoves] = useState<GomokuMove[]>([])
  const [difficulty, setDifficulty] = useState<GomokuDifficulty>('standard')
  const [userStone, setUserStone] = useState<1 | 2>(1) // 1 = Black (first), 2 = White (second)
  const [isAiThinking, setIsAiThinking] = useState(false)
  const [winner, setWinner] = useState<0 | 1 | 2 | 'draw'>(0)
  const [winningLine, setWinningLine] = useState<Array<[number, number]>>([])
  const [banter, setBanter] = useState(
    `棋盤擺好啦！你執黑先下，點任一交叉點就能開局。`
  )
  const [lastSummary, setLastSummary] = useState<GomokuGameSummary | null>(null)

  const aiStone: 1 | 2 = userStone === 1 ? 2 : 1
  const aiTimerRef = useRef<number | null>(null)

  const clearAiTimer = useCallback(() => {
    if (aiTimerRef.current !== null) {
      window.clearTimeout(aiTimerRef.current)
      aiTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => clearAiTimer()
  }, [clearAiTimer])

  const winningSet = useMemo(() => {
    const set = new Set<string>()
    for (const [r, c] of winningLine) set.add(`${r},${c}`)
    return set
  }, [winningLine])

  const lastMove = moves.length > 0 ? moves[moves.length - 1] : null

  const triggerAiMove = useCallback(
    (currentBoard: Stone[][], currentMoves: GomokuMove[], diff: GomokuDifficulty, aStone: 1 | 2) => {
      clearAiTimer()
      setIsAiThinking(true)
      const delay = 280 + Math.floor(Math.random() * 240)
      aiTimerRef.current = window.setTimeout(() => {
        aiTimerRef.current = null
        const choice = chooseGomokuMove(currentBoard, aStone, diff)
        if (!choice) {
          setIsAiThinking(false)
          return
        }

        const nextBoard = cloneBoard(currentBoard)
        nextBoard[choice.row][choice.col] = aStone
        const nextMoves: GomokuMove[] = [
          ...currentMoves,
          { row: choice.row, col: choice.col, stone: aStone },
        ]
        setBoard(nextBoard)
        setMoves(nextMoves)
        setIsAiThinking(false)

        const win = checkWinner(nextBoard, choice.row, choice.col)
        if (win) {
          setWinner(win.winner)
          setWinningLine(win.line)
          setBanter(choice.banter)
          onSetExpression('4OAO')
          onSetCaption(choice.banter)
          const uStone: 1 | 2 = aStone === 1 ? 2 : 1
          const summary: GomokuGameSummary = {
            outcome: 'aibo_win',
            moveCount: nextMoves.length,
            difficulty: diff,
            userStone: uStone,
            opener: `剛那盤五子棋（${DIFFICULTY_META[diff].label}）共下了 ${nextMoves.length} 手被我拿下啦！最後一步 ${getCoordLabel(
              choice.row,
              choice.col
            )} 其實我偷瞄了兩手，要不要再來一盤雪恥？`,
          }
          setLastSummary(summary)
          onGameFinished(summary)
          return
        }

        if (isBoardFull(nextBoard)) {
          setWinner('draw')
          const line = '哇，整張棋盤都下滿了居然平手！這局太膠著了吧。'
          setBanter(line)
          onSetExpression('3clever')
          onSetCaption(line)
          const uStone: 1 | 2 = aStone === 1 ? 2 : 1
          const summary: GomokuGameSummary = {
            outcome: 'draw',
            moveCount: nextMoves.length,
            difficulty: diff,
            userStone: uStone,
            opener: `剛那盤五子棋居然一路下到和局，實力太接近了！`,
          }
          setLastSummary(summary)
          onGameFinished(summary)
          return
        }

        setBanter(choice.banter)
        onSetExpression(choice.expression)
        onSetCaption(choice.banter)
      }, delay)
    },
    [clearAiTimer, onGameFinished, onSetCaption, onSetExpression]
  )

  const startNewGame = useCallback(
    (nextUserStone: 1 | 2 = userStone, nextDiff: GomokuDifficulty = difficulty) => {
      clearAiTimer()
      const fresh = createEmptyBoard(BOARD_SIZE)
      setBoard(fresh)
      setMoves([])
      setWinner(0)
      setWinningLine([])
      setLastSummary(null)
      setUserStone(nextUserStone)
      setDifficulty(nextDiff)

      if (nextUserStone === 1) {
        const msg = `新局開始（${DIFFICULTY_META[nextDiff].label}）！你執黑先下，我等著看你開局。`
        setBanter(msg)
        onSetExpression('default')
        onSetCaption(msg)
      } else {
        const msg = `好，這盤換我執黑先攻！我想想第一步放哪裡……`
        setBanter(msg)
        onSetExpression('3clever')
        onSetCaption(msg)
        triggerAiMove(fresh, [], nextDiff, 1)
      }
    },
    [clearAiTimer, difficulty, onSetCaption, onSetExpression, triggerAiMove, userStone]
  )

  const handleCellClick = (row: number, col: number) => {
    if (winner !== 0 || isAiThinking) return
    if (board[row][col] !== 0) return

    const nextBoard = cloneBoard(board)
    nextBoard[row][col] = userStone
    const nextMoves: GomokuMove[] = [...moves, { row, col, stone: userStone }]
    setBoard(nextBoard)
    setMoves(nextMoves)

    const win = checkWinner(nextBoard, row, col)
    if (win) {
      setWinner(win.winner)
      setWinningLine(win.line)
      const coord = getCoordLabel(row, col)
      const loseLines = [
        `可惡，你在 ${coord} 五連贏了！剛才那步我竟然沒防住……算你厲害！`,
        `欸你太狠了吧，${coord} 直接收掉！不服氣，等等我要再挑戰一次！`,
        `輸給你了，${coord} 這手漂亮。這盤我記在腦袋裡了，下次不會這麼好贏喔。`,
      ]
      const line = loseLines[Math.floor(Math.random() * loseLines.length)]
      setBanter(line)
      onSetExpression('5QAQ')
      onSetCaption(line)
      const summary: GomokuGameSummary = {
        outcome: 'user_win',
        moveCount: nextMoves.length,
        difficulty,
        userStone,
        opener: `剛那盤五子棋（${DIFFICULTY_META[difficulty].label}）你第 ${nextMoves.length} 手在 ${coord} 五連贏了我，這步算你狠！下次換我認真起來雪恥。`,
      }
      setLastSummary(summary)
      onGameFinished(summary)
      return
    }

    if (isBoardFull(nextBoard)) {
      setWinner('draw')
      const line = '整盤棋下到沒位子了，平手收場！'
      setBanter(line)
      onSetExpression('3clever')
      onSetCaption(line)
      const summary: GomokuGameSummary = {
        outcome: 'draw',
        moveCount: nextMoves.length,
        difficulty,
        userStone,
        opener: `剛那盤五子棋下到滿盤和局，完全分不出勝負！`,
      }
      setLastSummary(summary)
      onGameFinished(summary)
      return
    }

    triggerAiMove(nextBoard, nextMoves, difficulty, aiStone)
  }

  const handleUndo = () => {
    if (isAiThinking || moves.length === 0) return
    clearAiTimer()

    // Pop back to before the user's most recent move
    let popCount = 0
    if (moves[moves.length - 1].stone === aiStone && moves.length >= 2) {
      popCount = 2
    } else if (moves[moves.length - 1].stone === userStone) {
      popCount = 1
    } else {
      return
    }

    const nextMoves = moves.slice(0, moves.length - popCount)
    const nextBoard = createEmptyBoard(BOARD_SIZE)
    for (const m of nextMoves) {
      nextBoard[m.row][m.col] = m.stone
    }
    setBoard(nextBoard)
    setMoves(nextMoves)
    setWinner(0)
    setWinningLine([])
    setLastSummary(null)
    const msg = '好啦讓你悔一步，這手想清楚再放喔～'
    setBanter(msg)
    onSetExpression('3clever')
    onSetCaption(msg)
  }

  const canUndo =
    !isAiThinking &&
    moves.length > 0 &&
    (moves[moves.length - 1].stone === userStone || moves.length >= 2)

  return (
    <section className="gomoku-panel thin-scroll" aria-label="與 Aibo 下五子棋">
      <div className="gomoku-container">
        {/* Top Controls & Score */}
        <div className="gomoku-header-card">
          <div className="gomoku-top-row">
            <div className="gomoku-score-pill">
              <Trophy size={13} />
              <span>
                {ownerName} <strong>{stats.userWins}</strong> 勝 · {companionName}{' '}
                <strong>{stats.aiboWins}</strong> 勝
                {stats.draws > 0 ? ` · ${stats.draws} 和` : ''}
              </span>
            </div>

            <div className="gomoku-side-toggle" role="group" aria-label="切換先後手">
              <button
                type="button"
                className={`gomoku-chip ${userStone === 1 ? 'active' : ''}`}
                onClick={() => startNewGame(1, difficulty)}
              >
                <span className="gomoku-dot black" />
                <span>執黑先手</span>
              </button>
              <button
                type="button"
                className={`gomoku-chip ${userStone === 2 ? 'active' : ''}`}
                onClick={() => startNewGame(2, difficulty)}
              >
                <span className="gomoku-dot white" />
                <span>執白後手</span>
              </button>
            </div>
          </div>

          <div className="gomoku-diff-row">
            <div className="tabs-pill-group cols-3" style={{ flex: 1 }}>
              {(['casual', 'standard', 'master'] as const).map((d) => (
                <button
                  key={d}
                  id={`btn-gomoku-diff-${d}`}
                  type="button"
                  className={`tab-btn ${difficulty === d ? 'active' : ''}`}
                  onClick={() => {
                    setDifficulty(d)
                    const msg = `難度已切到「${DIFFICULTY_META[d].label}」（${DIFFICULTY_META[d].hint}）。`
                    setBanter(msg)
                    onSetCaption(msg)
                  }}
                >
                  <span>{DIFFICULTY_META[d].label}</span>
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 6 }}>
              <button
                id="btn-gomoku-undo"
                type="button"
                className="btn btn-secondary"
                style={{ padding: '6px 10px', fontSize: 12 }}
                disabled={!canUndo}
                onClick={handleUndo}
                title="悔棋一步"
              >
                <Undo2 size={13} />
                <span>悔棋</span>
              </button>
              <button
                id="btn-gomoku-reset"
                type="button"
                className="btn btn-secondary"
                style={{ padding: '6px 10px', fontSize: 12 }}
                onClick={() => startNewGame(userStone, difficulty)}
                title="重新開局"
              >
                <RotateCcw size={13} />
                <span>重開</span>
              </button>
            </div>
          </div>
        </div>

        {/* Live Aibo Commentary Strip */}
        <div className="gomoku-banter-bar">
          <Sparkles size={14} style={{ color: 'var(--accent)', flexShrink: 0, marginTop: 2 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="gomoku-banter-text">
              {isAiThinking ? `${companionName} 正在盯著棋盤想下一步…` : banter}
            </div>
            <div className="gomoku-meta-line">
              <span>第 {moves.length} 手</span>
              {lastMove && <span>· 最新落子 {getCoordLabel(lastMove.row, lastMove.col)}</span>}
              <span>
                ·{' '}
                {winner === userStone
                  ? `${ownerName} 獲勝！`
                  : winner === aiStone
                  ? `${companionName} 獲勝`
                  : winner === 'draw'
                  ? '平手'
                  : isAiThinking
                  ? `輪到 ${companionName}`
                  : `輪到你落子（${userStone === 1 ? '黑棋' : '白棋'}）`}
              </span>
            </div>
          </div>
        </div>

        {/* Post-game Result Banner */}
        {winner !== 0 && lastSummary && (
          <div className="gomoku-result-banner">
            <strong>
              {winner === userStone
                ? `🎉 你贏了 ${companionName}！（共 ${moves.length} 手）`
                : winner === aiStone
                ? `✨ ${companionName} 贏了這盤！（共 ${moves.length} 手）`
                : `🤝 平手收場！（共 ${moves.length} 手）`}
            </strong>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                id="btn-gomoku-rematch"
                type="button"
                className="btn btn-primary"
                style={{ padding: '6px 12px', fontSize: 12 }}
                onClick={() => startNewGame(userStone, difficulty)}
              >
                <RotateCcw size={13} />
                <span>再來一局</span>
              </button>
              <button
                id="btn-gomoku-discuss"
                type="button"
                className="btn btn-secondary"
                style={{ padding: '6px 12px', fontSize: 12 }}
                onClick={() =>
                  onDiscussGame(
                    lastSummary.opener,
                    `剛跟 ${ownerName} 下完一盤五子棋（${DIFFICULTY_META[lastSummary.difficulty].label}，共 ${lastSummary.moveCount} 手，結果：${
                      lastSummary.outcome === 'user_win'
                        ? `${ownerName}贏了`
                        : lastSummary.outcome === 'aibo_win'
                        ? '我贏了'
                        : '和局'
                    }）`
                  )
                }
              >
                <MessageCircle size={13} />
                <span>帶回聊天室聊這盤</span>
              </button>
            </div>
          </div>
        )}

        {/* Warm Hinoki Wood 15x15 Gomoku Board */}
        <div className="gomoku-board-frame">
          <div className="gomoku-board" role="grid" aria-label="15x15 五子棋棋盤">
            {/* Crisp SVG grid lines & 5 star points */}
            <svg
              className="gomoku-grid-svg"
              viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`}
              aria-hidden="true"
            >
              {Array.from({ length: BOARD_SIZE }, (_, i) => (
                <g key={i}>
                  <line
                    x1={0.5}
                    y1={i + 0.5}
                    x2={BOARD_SIZE - 0.5}
                    y2={i + 0.5}
                    stroke="#5c4022"
                    strokeOpacity="0.62"
                    strokeWidth={i === 0 || i === BOARD_SIZE - 1 ? 0.075 : 0.048}
                  />
                  <line
                    x1={i + 0.5}
                    y1={0.5}
                    x2={i + 0.5}
                    y2={BOARD_SIZE - 0.5}
                    stroke="#5c4022"
                    strokeOpacity="0.62"
                    strokeWidth={i === 0 || i === BOARD_SIZE - 1 ? 0.075 : 0.048}
                  />
                </g>
              ))}
              {STAR_POINTS.map(([r, c]) => (
                <circle
                  key={`${r}-${c}`}
                  cx={c + 0.5}
                  cy={r + 0.5}
                  r={0.145}
                  fill="#4e341a"
                  fillOpacity="0.82"
                />
              ))}
            </svg>

            {/* Interactive 15x15 intersection grid */}
            <div className="gomoku-cells-grid">
              {board.map((rowArr, r) =>
                rowArr.map((cell, c) => {
                  const isLast = lastMove?.row === r && lastMove?.col === c
                  const isWinCell = winningSet.has(`${r},${c}`)
                  const coord = getCoordLabel(r, c)
                  return (
                    <button
                      key={`${r}-${c}`}
                      type="button"
                      className={`gomoku-cell ${cell === 0 && winner === 0 && !isAiThinking ? 'playable' : ''}`}
                      disabled={cell !== 0 || winner !== 0 || isAiThinking}
                      onClick={() => handleCellClick(r, c)}
                      aria-label={`棋盤 ${coord}${
                        cell === 1 ? '（黑棋）' : cell === 2 ? '（白棋）' : '（空）'
                      }`}
                    >
                      {cell !== 0 && (
                        <span
                          className={`gomoku-stone ${cell === 1 ? 'black' : 'white'} ${
                            isLast ? 'latest' : ''
                          } ${isWinCell ? 'winner' : ''}`}
                        />
                      )}
                    </button>
                  )
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

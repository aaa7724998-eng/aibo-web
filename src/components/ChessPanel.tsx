import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js'
import { MessageCircle, RotateCcw, Sparkles, Trophy, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  chooseChessMove,
  PIECE_ZH_NAME,
  type ChessDifficulty,
} from '../services/chessEngine'
import type { ExpressionId } from '../types/aibo'

export interface ChessStats {
  userWins: number
  aiboWins: number
  draws: number
}

export interface ChessGameSummary {
  outcome: 'user_win' | 'aibo_win' | 'draw'
  reason: string
  moveCount: number
  difficulty: ChessDifficulty
  userColor: Color
  opener: string
}

interface ChessPanelProps {
  companionName: string
  ownerName: string
  stats: ChessStats
  onSetExpression: (expr: ExpressionId) => void
  onSetCaption: (text: string) => void
  onGameFinished: (summary: ChessGameSummary) => void
  onDiscussGame: (opener: string, summaryThought: string) => void
}

const DIFFICULTY_META: Record<ChessDifficulty, { label: string; hint: string }> = {
  casual: { label: '輕鬆聊', hint: '放水陪玩，輕鬆體驗西洋棋' },
  standard: { label: '認真對弈', hint: '懂得開局佔中與子力戰術' },
  master: { label: '大師模式', hint: '三層預讀計算，全力對決' },
}

// Solid carved chess glyphs with \uFE0E text selector (prevents Android emoji substitution on pawns)
const PIECE_GLYPH: Record<Color, Record<PieceSymbol, string>> = {
  w: { k: '♚\uFE0E', q: '♛\uFE0E', r: '♜\uFE0E', b: '♝\uFE0E', n: '♞\uFE0E', p: '♟\uFE0E' },
  b: { k: '♚\uFE0E', q: '♛\uFE0E', r: '♜\uFE0E', b: '♝\uFE0E', n: '♞\uFE0E', p: '♟\uFE0E' },
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const

function describeDrawReason(game: Chess): string {
  if (game.isStalemate()) return '逼和（無子可動）'
  if (game.isThreefoldRepetition()) return '三次重複局面和局'
  if (game.isInsufficientMaterial()) return '雙方子力不足以將死'
  return '和局'
}

export function ChessPanel({
  companionName,
  ownerName,
  stats,
  onSetExpression,
  onSetCaption,
  onGameFinished,
  onDiscussGame,
}: ChessPanelProps) {
  const [fen, setFen] = useState<string>(() => new Chess().fen())
  const [history, setHistory] = useState<Move[]>([])
  const [fenHistory, setFenHistory] = useState<string[]>(() => [new Chess().fen()])
  const [difficulty, setDifficulty] = useState<ChessDifficulty>('standard')
  const [userColor, setUserColor] = useState<Color>('w')
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null)
  const [pendingPromotion, setPendingPromotion] = useState<{ from: Square; to: Square } | null>(
    null
  )
  const [isAiThinking, setIsAiThinking] = useState(false)
  const [banter, setBanter] = useState(
    '西洋棋擺好啦！你執白先手，點你的棋子就會亮出可走的格子。'
  )
  const [lastSummary, setLastSummary] = useState<ChessGameSummary | null>(null)

  const aiColor: Color = userColor === 'w' ? 'b' : 'w'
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

  const game = useMemo(() => new Chess(fen), [fen])
  const isGameOver = game.isGameOver()
  const inCheck = game.inCheck()
  const lastMove = history.length > 0 ? history[history.length - 1] : null

  // Legal target squares for currently selected piece
  const legalMovesForSelected = useMemo(() => {
    if (!selectedSquare || isGameOver || isAiThinking || game.turn() !== userColor) return []
    return game.moves({ square: selectedSquare, verbose: true })
  }, [game, isAiThinking, isGameOver, selectedSquare, userColor])

  const legalTargetMap = useMemo(() => {
    const map = new Map<Square, Move[]>()
    for (const m of legalMovesForSelected) {
      const list = map.get(m.to) ?? []
      list.push(m)
      map.set(m.to, list)
    }
    return map
  }, [legalMovesForSelected])

  // Captured pieces by each side
  const captured = useMemo(() => {
    const byUser: PieceSymbol[] = []
    const byAibo: PieceSymbol[] = []
    for (const m of history) {
      if (!m.captured) continue
      if (m.color === userColor) byUser.push(m.captured)
      else byAibo.push(m.captured)
    }
    return { byUser, byAibo }
  }, [history, userColor])

  // Find king square when in check for red danger glow
  const checkedKingSquare = useMemo<Square | null>(() => {
    if (!inCheck) return null
    const turn = game.turn()
    const b = game.board()
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const sq = b[r][c]
        if (sq && sq.type === 'k' && sq.color === turn) {
          return sq.square
        }
      }
    }
    return null
  }, [game, inCheck])

  const triggerAiMove = useCallback(
    (
      currentFen: string,
      currentHistory: Move[],
      currentFenHistory: string[],
      diff: ChessDifficulty,
      uColor: Color
    ) => {
      clearAiTimer()
      setIsAiThinking(true)
      const delay = 320 + Math.floor(Math.random() * 240)
      aiTimerRef.current = window.setTimeout(() => {
        aiTimerRef.current = null
        const choice = chooseChessMove(currentFen, diff)
        if (!choice) {
          setIsAiThinking(false)
          return
        }

        const nextGame = new Chess(currentFen)
        const played = nextGame.move(choice.move)
        const nextFen = nextGame.fen()
        const nextHistory = [...currentHistory, played]
        const nextFenHistory = [...currentFenHistory, nextFen]

        setFen(nextFen)
        setHistory(nextHistory)
        setFenHistory(nextFenHistory)
        setIsAiThinking(false)

        if (nextGame.isCheckmate()) {
          setBanter(choice.banter)
          onSetExpression('4OAO')
          onSetCaption(choice.banter)
          const summary: ChessGameSummary = {
            outcome: 'aibo_win',
            reason: '將死',
            moveCount: nextHistory.length,
            difficulty: diff,
            userColor: uColor,
            opener: `剛那盤西洋棋（${DIFFICULTY_META[diff].label}）我用 ${played.san} 將死收官啦！總共下了 ${nextHistory.length} 步，這局下得超有意思。`,
          }
          setLastSummary(summary)
          onGameFinished(summary)
          return
        }

        if (nextGame.isDraw()) {
          const reason = describeDrawReason(nextGame)
          const msg = `這盤西洋棋竟然走成「${reason}」！我們兩個實力很接近喔。`
          setBanter(msg)
          onSetExpression('3clever')
          onSetCaption(msg)
          const summary: ChessGameSummary = {
            outcome: 'draw',
            reason,
            moveCount: nextHistory.length,
            difficulty: diff,
            userColor: uColor,
            opener: `剛那盤西洋棋一路下到「${reason}」，完全分不出勝負！`,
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
    (nextColor: Color = userColor, nextDiff: ChessDifficulty = difficulty) => {
      clearAiTimer()
      const fresh = new Chess()
      const freshFen = fresh.fen()
      setFen(freshFen)
      setHistory([])
      setFenHistory([freshFen])
      setSelectedSquare(null)
      setPendingPromotion(null)
      setLastSummary(null)
      setUserColor(nextColor)
      setDifficulty(nextDiff)

      if (nextColor === 'w') {
        const msg = `西洋棋新局開始（${DIFFICULTY_META[nextDiff].label}）！你執白先走。`
        setBanter(msg)
        onSetExpression('default')
        onSetCaption(msg)
      } else {
        const msg = `好，這盤換我執白開局！讓我想想第一步……`
        setBanter(msg)
        onSetExpression('3clever')
        onSetCaption(msg)
        triggerAiMove(freshFen, [], [freshFen], nextDiff, 'b')
      }
    },
    [clearAiTimer, difficulty, onSetCaption, onSetExpression, triggerAiMove, userColor]
  )

  const commitUserMove = useCallback(
    (from: Square, to: Square, promotion?: PieceSymbol) => {
      const nextGame = new Chess(fen)
      let played: Move
      try {
        played = nextGame.move({ from, to, promotion })
      } catch {
        return
      }
      const nextFen = nextGame.fen()
      const nextHistory = [...history, played]
      const nextFenHistory = [...fenHistory, nextFen]

      setFen(nextFen)
      setHistory(nextHistory)
      setFenHistory(nextFenHistory)
      setSelectedSquare(null)
      setPendingPromotion(null)

      if (nextGame.isCheckmate()) {
        const loseLines = [
          `哇被你將死了（${played.san}）！這招防線整個被打穿，算你厲害！`,
          `Checkmate……${played.san} 這手太漂亮了，不服氣等等我要復仇！`,
        ]
        const line = loseLines[Math.floor(Math.random() * loseLines.length)]
        setBanter(line)
        onSetExpression('5QAQ')
        onSetCaption(line)
        const summary: ChessGameSummary = {
          outcome: 'user_win',
          reason: '將死',
          moveCount: nextHistory.length,
          difficulty,
          userColor,
          opener: `剛那盤西洋棋（${DIFFICULTY_META[difficulty].label}）你在第 ${nextHistory.length} 步用 ${played.san} 把我將死了，這手真的猛！`,
        }
        setLastSummary(summary)
        onGameFinished(summary)
        return
      }

      if (nextGame.isDraw()) {
        const reason = describeDrawReason(nextGame)
        const line = `這盤走成「${reason}」，平手收場！`
        setBanter(line)
        onSetExpression('3clever')
        onSetCaption(line)
        const summary: ChessGameSummary = {
          outcome: 'draw',
          reason,
          moveCount: nextHistory.length,
          difficulty,
          userColor,
          opener: `剛那盤西洋棋下成「${reason}」，雙方棋逢敵手！`,
        }
        setLastSummary(summary)
        onGameFinished(summary)
        return
      }

      if (nextGame.inCheck()) {
        onSetExpression('5QAQ')
        setBanter(`哎呀被你將軍（${played.san}），我趕快想想怎麼解圍…`)
      }

      triggerAiMove(nextFen, nextHistory, nextFenHistory, difficulty, userColor)
    },
    [
      difficulty,
      fen,
      fenHistory,
      history,
      onGameFinished,
      onSetCaption,
      onSetExpression,
      triggerAiMove,
      userColor,
    ]
  )

  const handleSquareClick = (sq: Square) => {
    if (isGameOver || isAiThinking || game.turn() !== userColor || pendingPromotion) return

    const piece = game.get(sq)

    // If clicking a legal target of currently selected piece
    if (selectedSquare && legalTargetMap.has(sq)) {
      const matching = legalTargetMap.get(sq)!
      if (matching.some((m) => m.promotion)) {
        setPendingPromotion({ from: selectedSquare, to: sq })
        return
      }
      commitUserMove(selectedSquare, sq)
      return
    }

    // Select or deselect own piece
    if (piece && piece.color === userColor) {
      setSelectedSquare((prev) => (prev === sq ? null : sq))
      return
    }

    setSelectedSquare(null)
  }

  const handleUndo = () => {
    if (isAiThinking || history.length === 0) return
    clearAiTimer()
    setPendingPromotion(null)
    setSelectedSquare(null)

    let popCount = 0
    if (history[history.length - 1].color === aiColor && history.length >= 2) {
      popCount = 2
    } else if (history[history.length - 1].color === userColor) {
      popCount = 1
    } else {
      return
    }

    const nextHistory = history.slice(0, history.length - popCount)
    const nextFenHistory = fenHistory.slice(0, fenHistory.length - popCount)
    const restoredFen = nextFenHistory[nextFenHistory.length - 1] ?? new Chess().fen()
    setHistory(nextHistory)
    setFenHistory(nextFenHistory)
    setFen(restoredFen)
    setLastSummary(null)
    const msg = '好啦讓你悔一步，這步想清楚再走喔～'
    setBanter(msg)
    onSetExpression('3clever')
    onSetCaption(msg)
  }

  const canUndo =
    !isAiThinking &&
    history.length > 0 &&
    (history[history.length - 1].color === userColor || history.length >= 2)

  // Board display orientation: White at bottom if userColor==='w', flipped if userColor==='b'
  const displayRanks = userColor === 'w' ? RANKS : [...RANKS].reverse()
  const displayFiles = userColor === 'w' ? FILES : [...FILES].reverse()

  return (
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

          <div className="gomoku-side-toggle" role="group" aria-label="切換白棋或黑棋">
            <button
              type="button"
              className={`gomoku-chip ${userColor === 'w' ? 'active' : ''}`}
              onClick={() => startNewGame('w', difficulty)}
            >
              <span className="gomoku-dot white" />
              <span>執白先手</span>
            </button>
            <button
              type="button"
              className={`gomoku-chip ${userColor === 'b' ? 'active' : ''}`}
              onClick={() => startNewGame('b', difficulty)}
            >
              <span className="gomoku-dot black" />
              <span>執黑後手</span>
            </button>
          </div>
        </div>

        <div className="gomoku-diff-row">
          <div className="tabs-pill-group cols-3" style={{ flex: 1 }}>
            {(['casual', 'standard', 'master'] as const).map((d) => (
              <button
                key={d}
                id={`btn-chess-diff-${d}`}
                type="button"
                className={`tab-btn ${difficulty === d ? 'active' : ''}`}
                onClick={() => {
                  setDifficulty(d)
                  const msg = `西洋棋難度切到「${DIFFICULTY_META[d].label}」（${DIFFICULTY_META[d].hint}）。`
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
              id="btn-chess-undo"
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
              id="btn-chess-reset"
              type="button"
              className="btn btn-secondary"
              style={{ padding: '6px 10px', fontSize: 12 }}
              onClick={() => startNewGame(userColor, difficulty)}
              title="重新開局"
            >
              <RotateCcw size={13} />
              <span>重開</span>
            </button>
          </div>
        </div>
      </div>

      {/* Live Banter Strip */}
      <div className="gomoku-banter-bar">
        <Sparkles size={14} style={{ color: 'var(--accent)', flexShrink: 0, marginTop: 2 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="gomoku-banter-text">
            {isAiThinking ? `${companionName} 正在計算棋路…` : banter}
          </div>
          <div className="gomoku-meta-line">
            <span>第 {history.length} 步</span>
            {lastMove && <span>· 上一步 {lastMove.san}</span>}
            {inCheck && !isGameOver && (
              <span style={{ color: 'var(--danger)', fontWeight: 600 }}>· 將軍！</span>
            )}
            <span>
              ·{' '}
              {isGameOver
                ? game.isCheckmate()
                  ? game.turn() === aiColor
                    ? `${ownerName} 將死獲勝！`
                    : `${companionName} 將死獲勝`
                  : describeDrawReason(game)
                : isAiThinking
                ? `輪到 ${companionName}`
                : `輪到你（${userColor === 'w' ? '白棋' : '黑棋'}）`}
            </span>
          </div>
        </div>
      </div>

      {/* Captured Pieces Strip */}
      {(captured.byUser.length > 0 || captured.byAibo.length > 0) && (
        <div className="chess-captured-row">
          <div>
            <span className="chess-cap-label">你吃掉：</span>
            <span className="chess-cap-pieces">
              {captured.byUser.length > 0
                ? captured.byUser.map((p, idx) => (
                    <span key={idx}>{PIECE_GLYPH[aiColor][p]}</span>
                  ))
                : '—'}
            </span>
          </div>
          <div>
            <span className="chess-cap-label">{companionName} 吃掉：</span>
            <span className="chess-cap-pieces">
              {captured.byAibo.length > 0
                ? captured.byAibo.map((p, idx) => (
                    <span key={idx}>{PIECE_GLYPH[userColor][p]}</span>
                  ))
                : '—'}
            </span>
          </div>
        </div>
      )}

      {/* Post-game Result Banner */}
      {isGameOver && lastSummary && (
        <div className="gomoku-result-banner">
          <strong>
            {lastSummary.outcome === 'user_win'
              ? `🎉 你將死了 ${companionName}！（共 ${history.length} 步）`
              : lastSummary.outcome === 'aibo_win'
              ? `✨ ${companionName} 將死獲勝！（共 ${history.length} 步）`
              : `🤝 ${lastSummary.reason}（共 ${history.length} 步）`}
          </strong>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              id="btn-chess-rematch"
              type="button"
              className="btn btn-primary"
              style={{ padding: '6px 12px', fontSize: 12 }}
              onClick={() => startNewGame(userColor, difficulty)}
            >
              <RotateCcw size={13} />
              <span>再來一局</span>
            </button>
            <button
              id="btn-chess-discuss"
              type="button"
              className="btn btn-secondary"
              style={{ padding: '6px 12px', fontSize: 12 }}
              onClick={() =>
                onDiscussGame(
                  lastSummary.opener,
                  `剛跟 ${ownerName} 下完一盤西洋棋（${DIFFICULTY_META[lastSummary.difficulty].label}，共 ${lastSummary.moveCount} 步，結果：${
                    lastSummary.outcome === 'user_win'
                      ? `${ownerName}將死贏了`
                      : lastSummary.outcome === 'aibo_win'
                      ? '我將死贏了'
                      : lastSummary.reason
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

      {/* Warm Walnut & Cream 8x8 Chessboard */}
      <div className="chess-board-frame">
        <div className="chess-board" role="grid" aria-label="8x8 西洋棋棋盤">
          {displayRanks.map((rank, rIdx) =>
            displayFiles.map((file, cIdx) => {
              const sq = `${file}${rank}` as Square
              const piece = game.get(sq)
              const isLight = (rIdx + cIdx) % 2 === 0
              const isSelected = selectedSquare === sq
              const isLegalTarget = legalTargetMap.has(sq)
              const isLastFrom = lastMove?.from === sq
              const isLastTo = lastMove?.to === sq
              const isKingInCheck = checkedKingSquare === sq

              return (
                <button
                  key={sq}
                  type="button"
                  className={`chess-square ${isLight ? 'light' : 'dark'} ${
                    isSelected ? 'selected' : ''
                  } ${isLastFrom || isLastTo ? 'last-move' : ''} ${
                    isKingInCheck ? 'in-check' : ''
                  } ${isLegalTarget ? (piece ? 'legal-capture' : 'legal-move') : ''}`}
                  onClick={() => handleSquareClick(sq)}
                  aria-label={`${sq}${
                    piece
                      ? ` ${piece.color === 'w' ? '白' : '黑'}${PIECE_ZH_NAME[piece.type]}`
                      : ''
                  }`}
                >
                  {cIdx === 0 && <span className="chess-coord-rank">{rank}</span>}
                  {rIdx === 7 && <span className="chess-coord-file">{file}</span>}
                  {piece && (
                    <span
                      className={`chess-piece ${piece.color === 'w' ? 'white' : 'black'}`}
                    >
                      {PIECE_GLYPH[piece.color][piece.type]}
                    </span>
                  )}
                </button>
              )
            })
          )}

          {/* Pawn Promotion Picker Overlay */}
          {pendingPromotion && (
            <div className="chess-promo-overlay" role="dialog" aria-label="選擇兵升變棋子">
              <div className="chess-promo-card">
                <div style={{ fontSize: 12.5, fontWeight: 600 }}>選擇兵要升變成哪顆棋子</div>
                <div className="chess-promo-row">
                  {(['q', 'r', 'b', 'n'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      className="chess-promo-btn"
                      onClick={() => commitUserMove(pendingPromotion.from, pendingPromotion.to, p)}
                    >
                      <span className={`chess-piece ${userColor === 'w' ? 'white' : 'black'}`}>
                        {PIECE_GLYPH[userColor][p]}
                      </span>
                      <span style={{ fontSize: 11 }}>{PIECE_ZH_NAME[p]}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

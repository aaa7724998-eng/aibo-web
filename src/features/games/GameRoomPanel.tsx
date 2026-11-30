import { Crown, Grid3X3 } from 'lucide-react'
import {
  ChessPanel,
  type ChessGameSummary,
  type ChessStats,
} from '../../components/ChessPanel'
import {
  GomokuPanel,
  type GomokuGameSummary,
  type GomokuStats,
} from '../../components/GomokuPanel'
import type { ExpressionId } from '../../types/aibo'

export type GameRoomTab = 'gomoku' | 'chess'

interface GameRoomPanelProps {
  companionName: string
  ownerName: string
  gameTab: GameRoomTab
  gomokuStats: GomokuStats
  chessStats: ChessStats
  onSelectGameTab: (tab: GameRoomTab) => void
  onSetExpression: (expr: ExpressionId) => void
  onSetCaption: (text: string) => void
  onGomokuFinished: (summary: GomokuGameSummary) => void
  onChessFinished: (summary: ChessGameSummary) => void
  onDiscussGame: (opener: string, summaryThought: string) => void
}

export default function GameRoomPanel({
  companionName,
  ownerName,
  gameTab,
  gomokuStats,
  chessStats,
  onSelectGameTab,
  onSetExpression,
  onSetCaption,
  onGomokuFinished,
  onChessFinished,
  onDiscussGame,
}: GameRoomPanelProps) {
  return (
    <section className="gomoku-panel thin-scroll" aria-label="Aibo 棋室">
      <div className="game-room-subbar">
        <div className="tabs-pill-group" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <button
            id="tab-game-gomoku"
            type="button"
            className={`tab-btn ${gameTab === 'gomoku' ? 'active' : ''}`}
            onClick={() => onSelectGameTab('gomoku')}
          >
            <Grid3X3 size={13} />
            <span>五子棋 (15×15)</span>
          </button>
          <button
            id="tab-game-chess"
            type="button"
            className={`tab-btn ${gameTab === 'chess' ? 'active' : ''}`}
            onClick={() => onSelectGameTab('chess')}
          >
            <Crown size={13} />
            <span>西洋棋 (8×8)</span>
          </button>
        </div>
      </div>

      {gameTab === 'gomoku' ? (
        <GomokuPanel
          companionName={companionName}
          ownerName={ownerName}
          stats={gomokuStats}
          onSetExpression={onSetExpression}
          onSetCaption={onSetCaption}
          onGameFinished={onGomokuFinished}
          onDiscussGame={onDiscussGame}
        />
      ) : (
        <ChessPanel
          companionName={companionName}
          ownerName={ownerName}
          stats={chessStats}
          onSetExpression={onSetExpression}
          onSetCaption={onSetCaption}
          onGameFinished={onChessFinished}
          onDiscussGame={onDiscussGame}
        />
      )}
    </section>
  )
}

import { ClientGameState } from './types'

interface GameOverOverlayProps {
	gameState: ClientGameState
	onPlayAgain: () => void
}

export function GameOverOverlay(props: GameOverOverlayProps) {
	const { gameState, onPlayAgain } = props

	const players = Object.values(gameState.players).sort((a, b) => b.score - a.score)
	const highestScore = players[0]?.score ?? 0
	const winners = players.filter((p) => p.score === highestScore)

	return (
		<div className="game-over-overlay">
			<div className="game-over-content">
				<h2 className="game-over-title">Game Over!</h2>

				<div className="game-over-scores">
					{players.map((player, index) => {
						const isWinner = player.score === highestScore
						const playerClass = player.playerIndex === 0 ? 'game-over-player-p1' : 'game-over-player-p2'
						return (
							<div
								key={player.sessionId}
								className={`game-over-player ${playerClass} ${isWinner ? 'game-over-player-winner' : ''}`}
							>
								<span className="game-over-player-name">
									{index + 1}. {player.name}
									{isWinner && winners.length === 1 && ' - Winner!'}
									{isWinner && winners.length > 1 && ' - Tied!'}
								</span>
								<span className="game-over-player-score">{player.score}</span>
							</div>
						)
					})}
				</div>

				{/* Round Summary with Screenshots */}
				{gameState.roundResults.length > 0 && (
					<div className="game-over-rounds">
						<h3 className="game-over-rounds-title">Round Summary</h3>
						{gameState.roundResults.map((round) => (
							<div key={round.roundNumber} className="game-over-round">
								<div className="game-over-round-header">
									<span className="game-over-round-word">{round.word}</span>
									{round.winnerName ? (
										<span
											className={`game-over-round-winner ${
												round.winnerSessionId &&
												gameState.players[round.winnerSessionId]?.playerIndex === 1
													? 'game-over-round-winner-p2'
													: ''
											}`}
										>
											Won by {round.winnerName}
										</span>
									) : (
										<span className="game-over-round-no-winner">No winner</span>
									)}
								</div>
								<div className="game-over-round-screenshots">
									{Object.entries(round.screenshots).map(([sessionId, screenshot]) => {
										const player = gameState.players[sessionId]
										const isRoundWinner = sessionId === round.winnerSessionId
										return (
											<div
												key={sessionId}
												className={`game-over-screenshot ${isRoundWinner ? 'game-over-screenshot-winner' : ''}`}
											>
												<img
													src={`data:image/png;base64,${screenshot}`}
													alt={`${player?.name ?? 'Player'}'s drawing`}
												/>
												<span className="game-over-screenshot-name">
													{player?.name ?? 'Player'}
													{isRoundWinner && ' ★'}
												</span>
											</div>
										)
									})}
								</div>
							</div>
						))}
					</div>
				)}

				<button className="game-over-btn" onClick={onPlayAgain}>
					Play Again
				</button>
			</div>
		</div>
	)
}

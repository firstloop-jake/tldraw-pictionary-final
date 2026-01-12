import { useState } from 'react'
import { ClientGameState } from './types'

interface RoundEndOverlayProps {
	gameState: ClientGameState
	onNextRound?: () => Promise<void>
}

export function RoundEndOverlay(props: RoundEndOverlayProps) {
	const { gameState, onNextRound } = props
	const [isStarting, setIsStarting] = useState(false)

	const winner = gameState.winnerSessionId
		? gameState.players[gameState.winnerSessionId]
		: null

	const handleNextRound = async () => {
		if (!onNextRound || isStarting) return
		setIsStarting(true)
		try {
			await onNextRound()
		} catch (e) {
			console.error('Failed to start next round:', e)
			setIsStarting(false)
		}
	}

	return (
		<div className="round-end-overlay">
			<div className="round-end-content">
				<h2 className="round-end-title">Round Complete!</h2>
				<p className="round-end-word">
					The word was: <strong>{gameState.currentWord}</strong>
				</p>
				{winner ? (
					<p className="round-end-winner">
						{winner.name} wins this round!
					</p>
				) : (
					<p className="round-end-no-winner">
						No winner this round - time ran out!
					</p>
				)}
				{onNextRound ? (
					<button
						className="round-end-btn"
						onClick={handleNextRound}
						disabled={isStarting}
					>
						{isStarting ? 'Starting...' : 'Next Round'}
					</button>
				) : (
					<p className="round-end-next">Next round starting soon...</p>
				)}
			</div>
		</div>
	)
}

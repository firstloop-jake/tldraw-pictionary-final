import { useEffect, useState } from 'react'
import { ClientGameState } from './types'

interface GameHeaderProps {
	gameState: ClientGameState
	onResetRoom?: () => void
	onStartGame?: () => Promise<void>
}

export function GameHeader(props: GameHeaderProps) {
	const { gameState, onResetRoom, onStartGame } = props
	const [timeRemaining, setTimeRemaining] = useState<number>(0)
	const [isStarting, setIsStarting] = useState(false)

	// Calculate time remaining
	useEffect(() => {
		if (gameState.phase !== 'playing' || !gameState.roundStartTime) {
			setTimeRemaining(0)
			return
		}

		const updateTimer = () => {
			const elapsed = Date.now() - gameState.roundStartTime!
			const remaining = Math.max(0, gameState.roundDurationMs - elapsed)
			setTimeRemaining(remaining)
		}

		updateTimer()
		const interval = setInterval(updateTimer, 100)
		return () => clearInterval(interval)
	}, [gameState.phase, gameState.roundStartTime, gameState.roundDurationMs])

	const formatTime = (ms: number): string => {
		const seconds = Math.ceil(ms / 1000)
		const mins = Math.floor(seconds / 60)
		const secs = seconds % 60
		return `${mins}:${secs.toString().padStart(2, '0')}`
	}

	const players = Object.values(gameState.players)
	const isWarning = timeRemaining < 10000 && timeRemaining > 0
	const canStart = players.length >= 2
	const isLobby = gameState.phase === 'lobby'

	const handleStart = async () => {
		if (!onStartGame) return
		setIsStarting(true)
		try {
			await onStartGame()
		} catch (e) {
			console.error('Failed to start game:', e)
		} finally {
			setIsStarting(false)
		}
	}

	// Lobby phase header - matches game header layout
	if (isLobby) {
		return (
			<div className="game-header">
				<div className="game-header-row game-header-row-centered">
					<div className="game-header-center">
						<div className="game-word game-word-preview">
							<span className="game-word-preview-text">Word Will Appear Here</span>
						</div>
						<div className="game-info">
							<span className="game-round">Round 0/{gameState.totalRounds}</span>
							<span className="game-timer">1:00</span>
						</div>
					</div>
					<div className="game-header-right">
						{canStart ? (
							<button
								onClick={handleStart}
								disabled={isStarting}
								className="game-lobby-start-btn"
							>
								{isStarting ? 'Starting...' : 'Start Game'}
							</button>
						) : (
							<span className="game-lobby-waiting-text">Waiting for opponent...</span>
						)}
					</div>
				</div>
			</div>
		)
	}

	return (
		<div className="game-header">
			<div className="game-header-row game-header-row-centered">
				<div className="game-header-center">
					<div className="game-word">
						{gameState.currentWord ?? '---'}
					</div>
					<div className="game-info">
						<span className="game-round">
							Round {gameState.roundNumber}/{gameState.totalRounds}
						</span>
						<span className={`game-timer ${isWarning ? 'game-timer-warning' : ''}`}>
							{formatTime(timeRemaining)}
						</span>
					</div>
				</div>
				{onResetRoom && (
					<div className="game-header-right">
						<button className="reset-room-btn" onClick={onResetRoom} title="Reset Room">
							↺
						</button>
					</div>
				)}
			</div>
		</div>
	)
}

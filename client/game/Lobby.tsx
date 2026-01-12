import { useState } from 'react'
import { ClientGameState, Player } from './types'

interface LobbyProps {
	gameState: ClientGameState
	currentPlayer: Player | null
	onJoin: (params: { name: string }) => Promise<void>
	onStart: () => Promise<void>
	onClearPlayers?: () => Promise<void>
	roomId: string
}

export function Lobby(props: LobbyProps) {
	const { gameState, currentPlayer, onJoin, onStart, onClearPlayers, roomId } = props
	const [name, setName] = useState('')
	const [isJoining, setIsJoining] = useState(false)
	const [isStarting, setIsStarting] = useState(false)
	const [error, setError] = useState<string | null>(null)

	const players = Object.values(gameState.players)
	const hasJoined = currentPlayer !== null
	const canStart = players.length >= 2

	const handleJoin = async () => {
		if (!name.trim()) {
			setError('Please enter your name')
			return
		}

		setIsJoining(true)
		setError(null)

		try {
			await onJoin({ name: name.trim() })
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Failed to join')
		} finally {
			setIsJoining(false)
		}
	}

	const handleStart = async () => {
		setIsStarting(true)
		setError(null)

		try {
			await onStart()
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Failed to start')
		} finally {
			setIsStarting(false)
		}
	}

	const handleKeyDown = (e: React.KeyboardEvent) => {
		if (e.key === 'Enter' && !hasJoined) {
			handleJoin()
		}
	}

	return (
		<div className="lobby">
			<div className="lobby-container">
				<h1 className="lobby-title">Pictionary Race</h1>
				<p className="lobby-subtitle">Draw faster than your opponent!</p>

				<div className="lobby-room-id">
					Room: <span className="lobby-room-code">{roomId}</span>
					<button
						className="lobby-copy-btn"
						onClick={() => {
							navigator.clipboard.writeText(window.location.href)
						}}
					>
						Copy Link
					</button>
				</div>

				{!hasJoined ? (
					<div className="lobby-join">
						<input
							type="text"
							placeholder="Enter your name"
							value={name}
							onChange={(e) => setName(e.target.value)}
							onKeyDown={handleKeyDown}
							className="lobby-input"
							maxLength={20}
							autoFocus
						/>
						<button
							onClick={handleJoin}
							disabled={isJoining || !name.trim()}
							className="lobby-btn lobby-btn-primary"
						>
							{isJoining ? 'Joining...' : 'Join Game'}
						</button>
					</div>
				) : (
					<div className="lobby-joined">
						<p className="lobby-welcome">
							Welcome, <strong>{currentPlayer.name}</strong>!
						</p>
					</div>
				)}

				{error && <p className="lobby-error">{error}</p>}

				<div className="lobby-players">
					<div className="lobby-players-header">
						<h2>Players ({players.length})</h2>
						{onClearPlayers && players.length > 0 && (
							<button
								className="lobby-clear-btn"
								onClick={onClearPlayers}
								title="Clear all players"
							>
								Clear
							</button>
						)}
					</div>
					{players.length === 0 ? (
						<p className="lobby-empty">Waiting for players...</p>
					) : (
						<ul className="lobby-player-list">
							{players.map((player) => (
								<li
									key={player.sessionId}
									className={`lobby-player ${
										player.sessionId === currentPlayer?.sessionId
											? 'lobby-player-self'
											: ''
									}`}
								>
									<span className="lobby-player-index">P{player.playerIndex + 1}</span>
									<span className="lobby-player-name">{player.name}</span>
									{player.sessionId === currentPlayer?.sessionId && (
										<span className="lobby-player-you">(you)</span>
									)}
								</li>
							))}
						</ul>
					)}
				</div>

				{hasJoined && (
					<div className="lobby-actions">
						{canStart ? (
							<button
								onClick={handleStart}
								disabled={isStarting}
								className="lobby-btn lobby-btn-start"
							>
								{isStarting ? 'Starting...' : 'Start Game'}
							</button>
						) : (
							<p className="lobby-waiting">
								Waiting for at least 2 players to start...
							</p>
						)}
					</div>
				)}
			</div>
		</div>
	)
}

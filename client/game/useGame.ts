import { useCallback, useEffect, useRef, useState } from 'react'
import {
	ClientGameState,
	ClientMessage,
	GameMessage,
	JoinGameResponse,
	Player,
} from './types'

interface UseGameOptions {
	roomId: string
	sessionId: string
	onClearCanvas?: () => void
	onRoundEnd?: (roundNumber: number) => void
}

interface UseGameReturn {
	gameState: ClientGameState | null
	currentPlayer: Player | null
	isConnected: boolean
	error: string | null
	joinGame: (params: { name: string }) => Promise<void>
	startGame: () => Promise<void>
	resetGame: () => Promise<void>
	clearPlayers: () => Promise<void>
	nextRound: () => Promise<void>
	submitScreenshot: (params: { imageBase64: string }) => void
	submitFinalScreenshot: (params: { roundNumber: number; imageBase64: string }) => void
}

interface ErrorResponse {
	error?: string
}

export function useGame(options: UseGameOptions): UseGameReturn {
	const { roomId, sessionId, onClearCanvas, onRoundEnd } = options
	const onClearCanvasRef = useRef(onClearCanvas)
	onClearCanvasRef.current = onClearCanvas
	const onRoundEndRef = useRef(onRoundEnd)
	onRoundEndRef.current = onRoundEnd
	const [gameState, setGameState] = useState<ClientGameState | null>(null)
	const [currentPlayer, setCurrentPlayer] = useState<Player | null>(null)
	const [isConnected, setIsConnected] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const wsRef = useRef<WebSocket | null>(null)
	const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

	// Handle incoming game messages
	const handleGameMessage = useCallback((message: GameMessage) => {
		switch (message.type) {
			case 'game_state':
				setGameState(message.state)
				break
			case 'round_start':
				setGameState((prev) =>
					prev
						? {
								...prev,
								phase: 'playing',
								currentWord: message.word,
								roundNumber: message.roundNumber,
								roundStartTime: Date.now(),
								assessmentResults: {},
								latestGuesses: {},
								winnerSessionId: null,
						  }
						: prev
				)
				break
			case 'round_end':
				setGameState((prev) => {
					// Call onRoundEnd callback with the current round number
					if (prev) {
						onRoundEndRef.current?.(prev.roundNumber)
					}
					return prev
						? {
								...prev,
								phase: 'round_end',
								winnerSessionId: message.winnerSessionId,
						  }
						: prev
				})
				break
			case 'assessment_update':
				setGameState((prev) =>
					prev
						? {
								...prev,
								assessmentResults: message.results,
						  }
						: prev
				)
				break
			case 'guess_update':
				setGameState((prev) =>
					prev
						? {
								...prev,
								latestGuesses: message.guesses,
						  }
						: prev
				)
				break
			case 'game_over':
				setGameState((prev) =>
					prev
						? {
								...prev,
								phase: 'game_over',
						  }
						: prev
				)
				break
			case 'player_joined':
				setGameState((prev) =>
					prev
						? {
								...prev,
								players: {
									...prev.players,
									[message.player.sessionId]: message.player,
								},
						  }
						: prev
				)
				break
			case 'player_left':
				setGameState((prev) => {
					if (!prev) return prev
					const newPlayers = { ...prev.players }
					delete newPlayers[message.sessionId]
					return { ...prev, players: newPlayers }
				})
				break
			case 'clear_canvas':
				console.log('[useGame] Received clear_canvas message')
				onClearCanvasRef.current?.()
				break
		}
	}, [])

	// Connect to game WebSocket
	const connectWebSocket = useCallback(() => {
		if (wsRef.current?.readyState === WebSocket.OPEN) return

		const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
		const wsUrl = `${protocol}//${window.location.host}/api/game/${roomId}/ws?sessionId=${sessionId}`

		const ws = new WebSocket(wsUrl)

		ws.onopen = () => {
			setIsConnected(true)
			setError(null)
		}

		ws.onmessage = (event) => {
			try {
				const message: GameMessage = JSON.parse(event.data)
				handleGameMessage(message)
			} catch (e) {
				console.error('Failed to parse game message:', e)
			}
		}

		ws.onclose = () => {
			setIsConnected(false)
			// Attempt reconnect after delay
			reconnectTimeoutRef.current = setTimeout(() => {
				connectWebSocket()
			}, 2000)
		}

		ws.onerror = () => {
			setError('WebSocket connection error')
		}

		wsRef.current = ws
	}, [roomId, sessionId, handleGameMessage])

	// Submit a screenshot to the server
	const submitScreenshot = useCallback(
		(params: { imageBase64: string }) => {
			const ws = wsRef.current
			if (!ws || ws.readyState !== WebSocket.OPEN) {
				console.warn('[Screenshot] WebSocket not connected, cannot submit screenshot')
				return
			}

			const message: ClientMessage = {
				type: 'submit_screenshot',
				sessionId,
				imageBase64: params.imageBase64,
			}

			ws.send(JSON.stringify(message))
			console.log('[Screenshot] Sent screenshot to server')
		},
		[sessionId]
	)

	// Submit final screenshot when round ends (for game summary)
	const submitFinalScreenshot = useCallback(
		(params: { roundNumber: number; imageBase64: string }) => {
			const ws = wsRef.current
			if (!ws || ws.readyState !== WebSocket.OPEN) {
				console.warn('[FinalScreenshot] WebSocket not connected, cannot submit screenshot')
				return
			}

			const message: ClientMessage = {
				type: 'submit_final_screenshot',
				sessionId,
				roundNumber: params.roundNumber,
				imageBase64: params.imageBase64,
			}

			ws.send(JSON.stringify(message))
			console.log('[FinalScreenshot] Sent final screenshot to server for round', params.roundNumber)
		},
		[sessionId]
	)

	// Join the game
	const joinGame = useCallback(
		async (params: { name: string }) => {
			try {
				const response = await fetch(`/api/game/${roomId}/join`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ name: params.name, sessionId }),
				})

				if (!response.ok) {
					const errorData = (await response.json()) as ErrorResponse
					throw new Error(errorData.error ?? 'Failed to join game')
				}

				const data: JoinGameResponse = await response.json()
				setCurrentPlayer(data.player)
				setGameState(data.gameState)
			} catch (e) {
				setError(e instanceof Error ? e.message : 'Failed to join game')
				throw e
			}
		},
		[roomId, sessionId]
	)

	// Start the game
	const startGame = useCallback(async () => {
		try {
			const response = await fetch(`/api/game/${roomId}/start`, {
				method: 'POST',
			})

			if (!response.ok) {
				const errorData = (await response.json()) as ErrorResponse
				throw new Error(errorData.error ?? 'Failed to start game')
			}
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Failed to start game')
			throw e
		}
	}, [roomId])

	// Reset the game
	const resetGame = useCallback(async () => {
		try {
			const response = await fetch(`/api/game/${roomId}/reset`, {
				method: 'POST',
			})

			if (!response.ok) {
				const errorData = (await response.json()) as ErrorResponse
				throw new Error(errorData.error ?? 'Failed to reset game')
			}
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Failed to reset game')
			throw e
		}
	}, [roomId])

	// Clear all players
	const clearPlayers = useCallback(async () => {
		try {
			const response = await fetch(`/api/game/${roomId}/clear-players`, {
				method: 'POST',
			})

			if (!response.ok) {
				const errorData = (await response.json()) as ErrorResponse
				throw new Error(errorData.error ?? 'Failed to clear players')
			}
			setCurrentPlayer(null)
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Failed to clear players')
			throw e
		}
	}, [roomId])

	// Start next round immediately
	const nextRound = useCallback(async () => {
		try {
			const response = await fetch(`/api/game/${roomId}/next-round`, {
				method: 'POST',
			})

			if (!response.ok) {
				const errorData = (await response.json()) as ErrorResponse
				throw new Error(errorData.error ?? 'Failed to start next round')
			}
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Failed to start next round')
			throw e
		}
	}, [roomId])

	// Update current player when game state changes
	useEffect(() => {
		if (gameState && sessionId) {
			const player = gameState.players[sessionId]
			if (player) {
				setCurrentPlayer(player)
			}
		}
	}, [gameState, sessionId])

	// Connect WebSocket immediately to receive updates (even before joining)
	// Use a ref to track if we're still mounted (handles React StrictMode double-mount)
	useEffect(() => {
		let isMounted = true

		// Small delay to handle React StrictMode double-mount
		const timeoutId = setTimeout(() => {
			if (isMounted) {
				connectWebSocket()
			}
		}, 10)

		return () => {
			isMounted = false
			clearTimeout(timeoutId)
			if (reconnectTimeoutRef.current) {
				clearTimeout(reconnectTimeoutRef.current)
			}
			if (wsRef.current) {
				wsRef.current.close()
			}
		}
	}, [connectWebSocket])

	return {
		gameState,
		currentPlayer,
		isConnected,
		error,
		joinGame,
		startGame,
		resetGame,
		clearPlayers,
		nextRound,
		submitScreenshot,
		submitFinalScreenshot,
	}
}

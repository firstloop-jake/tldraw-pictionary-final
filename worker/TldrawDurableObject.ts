import { RoomSnapshot, TLSocketRoom } from '@tldraw/sync-core'
import {
	TLRecord,
	createTLSchema,
	// defaultBindingSchemas,
	defaultShapeSchemas,
} from '@tldraw/tlschema'
import { DurableObject } from 'cloudflare:workers'
import { AutoRouter, IRequest, error } from 'itty-router'
import throttle from 'lodash.throttle'
import {
	CANVAS_CONFIG,
	ClientMessage,
	createInitialGameState,
	DEFAULT_GAME_CONFIG,
	GameMessage,
	GameState,
	getPlayerCanvasBounds,
	getRandomWord,
	Player,
	toClientGameState,
} from './gameTypes'
import { assessDrawing, createGuessResult } from './aiAssessment'

// add custom shapes and bindings here if needed:
const schema = createTLSchema({
	shapes: { ...defaultShapeSchemas },
	// bindings: { ...defaultBindingSchemas },
})

// each whiteboard room is hosted in a DurableObject:
// https://developers.cloudflare.com/durable-objects/

// there's only ever one durable object instance per room. it keeps all the room state in memory and
// handles websocket connections. periodically, it persists the room state to the R2 bucket.
export class TldrawDurableObject extends DurableObject {
	private r2: R2Bucket
	// the room ID will be missing while the room is being initialized
	private roomId: string | null = null
	// when we load the room from the R2 bucket, we keep it here. it's a promise so we only ever
	// load it once.
	private roomPromise: Promise<TLSocketRoom<TLRecord, void>> | null = null

	// Game state for Pictionary
	private gameState: GameState = createInitialGameState()
	// WebSocket connections for game messages (separate from tldraw sync)
	private gameConnections: Map<string, WebSocket> = new Map()
	// Alarm handle for AI assessment polling
	private assessmentAlarmScheduled = false
	// Store latest screenshots from players (sessionId -> base64 image)
	private playerScreenshots: Map<string, string> = new Map()
	// Google API key for Gemini
	private googleApiKey: string

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env)
		this.r2 = env.TLDRAW_BUCKET
		this.googleApiKey = env.GOOGLE_API_KEY

		ctx.blockConcurrencyWhile(async () => {
			this.roomId = ((await this.ctx.storage.get('roomId')) ?? null) as string | null
			// Load persisted game state if it exists
			const savedGameState = await this.ctx.storage.get('gameState')
			if (savedGameState) {
				this.gameState = savedGameState as GameState

				// If game was in playing phase, check if round expired or reschedule alarm
				if (this.gameState.phase === 'playing') {
					const elapsed = Date.now() - (this.gameState.roundStartTime ?? 0)
					if (elapsed >= this.gameState.roundDurationMs) {
						console.log('[Game] Resuming game - round time already expired, ending round')
						// Don't await here since we're in constructor - schedule immediate alarm
						this.ctx.storage.setAlarm(Date.now() + 100)
					} else {
						console.log('[Game] Resuming game in playing phase, rescheduling assessment alarm')
						this.scheduleAssessmentAlarm()
					}
				}
			}
		})
	}

	private readonly router = AutoRouter({
		catch: (e) => {
			console.log(e)
			return error(e)
		},
	})
		// when we get a connection request, we stash the room id if needed and handle the connection
		// Route: /api/connect/:roomId/:canvasId - each canvas is a separate DO instance
		.get('/api/connect/:roomId/:canvasId', async (request) => {
			const canvasRoomId = `${request.params.roomId}-canvas-${request.params.canvasId}`
			if (!this.roomId) {
				await this.ctx.blockConcurrencyWhile(async () => {
					await this.ctx.storage.put('roomId', canvasRoomId)
					this.roomId = canvasRoomId
				})
			}
			return this.handleConnect(request)
		})
		// Game API endpoints
		.post('/api/game/:roomId/join', (request) => this.handleJoinGame(request))
		.post('/api/game/:roomId/start', () => this.handleStartGame())
		.get('/api/game/:roomId/state', () => this.handleGetGameState())
		.post('/api/game/:roomId/reset', () => this.handleResetGame())
		.post('/api/game/:roomId/clear-players', () => this.handleClearPlayers())
		.post('/api/game/:roomId/next-round', () => this.handleNextRound())
		.get('/api/game/:roomId/ws', (request) => this.handleGameWebSocket(request))

	// `fetch` is the entry point for all requests to the Durable Object
	fetch(request: Request): Response | Promise<Response> {
		return this.router.fetch(request)
	}

	// what happens when someone tries to connect to this room?
	async handleConnect(request: IRequest) {
		// extract query params from request
		const sessionId = request.query.sessionId as string
		if (!sessionId) return error(400, 'Missing sessionId')

		// Create the websocket pair for the client
		const { 0: clientWebSocket, 1: serverWebSocket } = new WebSocketPair()
		serverWebSocket.accept()

		// load the room, or retrieve it if it's already loaded
		const room = await this.getRoom()

		// connect the client to the room
		room.handleSocketConnect({ sessionId, socket: serverWebSocket })

		// return the websocket connection to the client
		return new Response(null, { status: 101, webSocket: clientWebSocket })
	}

	getRoom() {
		const roomId = this.roomId
		if (!roomId) throw new Error('Missing roomId')

		if (!this.roomPromise) {
			this.roomPromise = (async () => {
				// fetch the room from R2
				const roomFromBucket = await this.r2.get(`rooms/${roomId}`)

				// if it doesn't exist, we'll just create a new empty room
				const initialSnapshot = roomFromBucket
					? ((await roomFromBucket.json()) as RoomSnapshot)
					: undefined

				// create a new TLSocketRoom. This handles all the sync protocol & websocket connections.
				// it's up to us to persist the room state to R2 when needed though.
				return new TLSocketRoom<TLRecord, void>({
					schema,
					initialSnapshot,
					onDataChange: () => {
						// and persist whenever the data in the room changes
						this.schedulePersistToR2()
					},
				})
			})()
		}

		return this.roomPromise
	}

	// we throttle persistance so it only happens every 10 seconds
	schedulePersistToR2 = throttle(async () => {
		if (!this.roomPromise || !this.roomId) return
		const room = await this.getRoom()

		// convert the room to JSON and upload it to R2
		const snapshot = JSON.stringify(room.getCurrentSnapshot())
		await this.r2.put(`rooms/${this.roomId}`, snapshot)
	}, 10_000)

	// ============================================
	// Game State Management
	// ============================================

	private async persistGameState(): Promise<void> {
		await this.ctx.storage.put('gameState', this.gameState)
	}

	private broadcastGameMessage(message: GameMessage): void {
		const messageStr = JSON.stringify(message)
		for (const [sessionId, ws] of this.gameConnections) {
			try {
				if (ws.readyState === WebSocket.OPEN) {
					ws.send(messageStr)
				} else {
					this.gameConnections.delete(sessionId)
				}
			} catch (e) {
				console.error(`Failed to send to ${sessionId}:`, e)
				this.gameConnections.delete(sessionId)
			}
		}
	}

	// Handle player joining the game
	private async handleJoinGame(request: IRequest): Promise<Response> {
		try {
			const body = (await request.json()) as { name: string; sessionId: string }
			const { name, sessionId } = body

			if (!name || !sessionId) {
				return error(400, 'Missing name or sessionId')
			}

			// Check if player already exists
			if (this.gameState.players[sessionId]) {
				return Response.json({
					success: true,
					player: this.gameState.players[sessionId],
					gameState: toClientGameState(this.gameState),
				})
			}

			// Check max players (2 player limit)
			const playerCount = Object.keys(this.gameState.players).length
			if (playerCount >= CANVAS_CONFIG.maxPlayers) {
				return error(400, 'Game is full (max 2 players)')
			}

			// Calculate player index based on current player count
			const playerIndex = playerCount

			const player: Player = {
				sessionId,
				name,
				score: 0,
				playerIndex,
				canvasBounds: getPlayerCanvasBounds({ playerIndex }),
			}

			this.gameState.players[sessionId] = player
			await this.persistGameState()

			// Broadcast to other players
			this.broadcastGameMessage({ type: 'player_joined', player })

			return Response.json({
				success: true,
				player,
				gameState: toClientGameState(this.gameState),
			})
		} catch (e) {
			console.error('Join game error:', e)
			return error(500, 'Failed to join game')
		}
	}

	// Handle starting the game
	private async handleStartGame(): Promise<Response> {
		if (this.gameState.phase !== 'lobby') {
			return error(400, 'Game already started')
		}

		const playerCount = Object.keys(this.gameState.players).length
		if (playerCount < 2) {
			return error(400, 'Need at least 2 players to start')
		}

		// Start round 1
		await this.startNewRound()

		return Response.json({ success: true, gameState: toClientGameState(this.gameState) })
	}

	// Start a new round
	private async startNewRound(): Promise<void> {
		this.gameState.roundNumber++
		const newWord = getRandomWord({ usedWords: this.gameState.usedWords })
		this.gameState.currentWord = newWord
		this.gameState.usedWords.push(newWord)
		this.gameState.phase = 'playing'
		this.gameState.roundStartTime = Date.now()
		this.gameState.assessmentResults = {}
		this.gameState.latestGuesses = {}
		this.gameState.winnerSessionId = null

		// Clear stored screenshots for new round
		this.playerScreenshots.clear()

		console.log(`[Game] Starting round ${this.gameState.roundNumber}, word: "${this.gameState.currentWord}"`)

		await this.persistGameState()

		// Broadcast clear canvas before round starts
		this.broadcastGameMessage({
			type: 'clear_canvas',
		})

		// Broadcast round start
		this.broadcastGameMessage({
			type: 'round_start',
			word: this.gameState.currentWord,
			roundNumber: this.gameState.roundNumber,
		})

		// Also send full state update
		this.broadcastGameMessage({
			type: 'game_state',
			state: toClientGameState(this.gameState),
		})

		// Schedule AI assessment alarm
		console.log('[Game] About to schedule assessment alarm after round start')
		this.scheduleAssessmentAlarm()
		console.log('[Game] Assessment alarm scheduled')
	}

	// End the current round
	private async endRound(winnerSessionId: string | null): Promise<void> {
		this.gameState.phase = 'round_end'
		this.gameState.winnerSessionId = winnerSessionId

		// Award point to winner
		if (winnerSessionId && this.gameState.players[winnerSessionId]) {
			this.gameState.players[winnerSessionId].score++
		}

		// Capture round result (screenshots will be added by clients via submit_final_screenshot)
		const winnerGuess = winnerSessionId ? this.gameState.latestGuesses[winnerSessionId] : null
		const roundResult = {
			roundNumber: this.gameState.roundNumber,
			word: this.gameState.currentWord ?? '',
			winnerSessionId,
			winnerName: winnerSessionId ? this.gameState.players[winnerSessionId]?.name ?? null : null,
			screenshots: {}, // Will be populated by client final screenshots
			winningGuess: winnerGuess?.guess ?? null,
		}
		this.gameState.roundResults.push(roundResult)
		console.log(`[Game] Round ${roundResult.roundNumber} ended - word: "${roundResult.word}", winner: ${roundResult.winnerName ?? 'none'}`)

		await this.persistGameState()

		// Broadcast round end
		this.broadcastGameMessage({
			type: 'round_end',
			winnerSessionId,
			word: this.gameState.currentWord ?? '',
		})

		// Check if game is over
		if (this.gameState.roundNumber >= this.gameState.totalRounds) {
			await this.endGame()
		} else {
			// Auto-start next round after delay
			this.ctx.storage.setAlarm(Date.now() + 5000)
		}
	}

	// End the game
	private async endGame(): Promise<void> {
		this.gameState.phase = 'game_over'
		await this.persistGameState()

		const finalScores: Record<string, number> = {}
		for (const [sessionId, player] of Object.entries(this.gameState.players)) {
			finalScores[sessionId] = player.score
		}

		this.broadcastGameMessage({ type: 'game_over', finalScores })

		// Also broadcast full state so client updates phase
		this.broadcastGameMessage({
			type: 'game_state',
			state: toClientGameState(this.gameState),
		})
	}

	// Get current game state
	private handleGetGameState(): Response {
		return Response.json({ gameState: toClientGameState(this.gameState) })
	}

	// Reset game to lobby
	private async handleResetGame(): Promise<Response> {
		// Keep players but reset scores and state
		for (const player of Object.values(this.gameState.players)) {
			player.score = 0
		}

		this.gameState.phase = 'lobby'
		this.gameState.roundNumber = 0
		this.gameState.currentWord = null
		this.gameState.usedWords = []
		this.gameState.roundStartTime = null
		this.gameState.assessmentResults = {}
		this.gameState.latestGuesses = {}
		this.gameState.winnerSessionId = null
		this.gameState.roundResults = []
		this.playerScreenshots.clear()
		this.assessmentAlarmScheduled = false // Reset the alarm flag

		console.log('[Game] Game reset to lobby, assessmentAlarmScheduled reset to false')

		await this.persistGameState()

		this.broadcastGameMessage({
			type: 'game_state',
			state: toClientGameState(this.gameState),
		})

		return Response.json({ success: true, gameState: toClientGameState(this.gameState) })
	}

	// Clear all players and reset to lobby
	private async handleClearPlayers(): Promise<Response> {
		this.gameState.players = {}
		this.gameState.phase = 'lobby'
		this.gameState.roundNumber = 0
		this.gameState.currentWord = null
		this.gameState.usedWords = []
		this.gameState.roundStartTime = null
		this.gameState.assessmentResults = {}
		this.gameState.latestGuesses = {}
		this.gameState.winnerSessionId = null
		this.gameState.roundResults = []
		this.playerScreenshots.clear()
		this.assessmentAlarmScheduled = false

		console.log('[Game] Cleared all players, reset to lobby')

		await this.persistGameState()

		this.broadcastGameMessage({
			type: 'game_state',
			state: toClientGameState(this.gameState),
		})

		return Response.json({ success: true, gameState: toClientGameState(this.gameState) })
	}

	// Start next round immediately (skip the auto-timer)
	private async handleNextRound(): Promise<Response> {
		if (this.gameState.phase !== 'round_end') {
			return error(400, 'Can only start next round during round_end phase')
		}

		// Check if game should end
		if (this.gameState.roundNumber >= this.gameState.totalRounds) {
			await this.endGame()
			return Response.json({ success: true, gameState: toClientGameState(this.gameState) })
		}

		// Start the next round
		await this.startNewRound()

		return Response.json({ success: true, gameState: toClientGameState(this.gameState) })
	}

	// WebSocket connection for game messages
	private handleGameWebSocket(request: IRequest): Response {
		const sessionId = request.query.sessionId as string
		if (!sessionId) {
			return error(400, 'Missing sessionId')
		}

		const { 0: clientWebSocket, 1: serverWebSocket } = new WebSocketPair()
		serverWebSocket.accept()

		// Store connection
		this.gameConnections.set(sessionId, serverWebSocket)

		// Send current state immediately
		serverWebSocket.send(
			JSON.stringify({
				type: 'game_state',
				state: toClientGameState(this.gameState),
			})
		)

		// Handle incoming messages from client
		serverWebSocket.addEventListener('message', (event) => {
			this.handleClientMessage(sessionId, event.data as string)
		})

		// Handle close
		serverWebSocket.addEventListener('close', () => {
			this.gameConnections.delete(sessionId)
			this.playerScreenshots.delete(sessionId)
			// Optionally handle player disconnect
			this.handlePlayerDisconnect(sessionId)
		})

		return new Response(null, { status: 101, webSocket: clientWebSocket })
	}

	// Handle incoming messages from clients
	private handleClientMessage(sessionId: string, data: string): void {
		try {
			const message = JSON.parse(data) as ClientMessage

			if (message.type === 'submit_screenshot') {
				// Store the latest screenshot for this player
				this.playerScreenshots.set(message.sessionId, message.imageBase64)
				console.log(
					`[Assessment] Received screenshot from ${message.sessionId}, size: ${message.imageBase64.length} chars`
				)
			} else if (message.type === 'submit_final_screenshot') {
				// Store the final screenshot in the round result
				const roundResult = this.gameState.roundResults.find(r => r.roundNumber === message.roundNumber)
				if (roundResult) {
					roundResult.screenshots[message.sessionId] = message.imageBase64
					console.log(
						`[Game] Received final screenshot from ${message.sessionId} for round ${message.roundNumber}, size: ${message.imageBase64.length} chars`
					)
					// Persist and broadcast updated state
					this.persistGameState()
					this.broadcastGameMessage({
						type: 'game_state',
						state: toClientGameState(this.gameState),
					})
				} else {
					console.log(`[Game] No round result found for round ${message.roundNumber}`)
				}
			}
		} catch (e) {
			console.error(`[Assessment] Failed to parse message from ${sessionId}:`, e)
		}
	}

	// Handle player disconnecting
	private async handlePlayerDisconnect(sessionId: string): Promise<void> {
		// Only remove from lobby, not during active game
		if (this.gameState.phase === 'lobby' && this.gameState.players[sessionId]) {
			delete this.gameState.players[sessionId]

			// Reindex remaining players
			const players = Object.values(this.gameState.players)
			this.gameState.players = {}
			players.forEach((player, index) => {
				player.playerIndex = index
				player.canvasBounds = getPlayerCanvasBounds({ playerIndex: index })
				this.gameState.players[player.sessionId] = player
			})

			await this.persistGameState()
			this.broadcastGameMessage({ type: 'player_left', sessionId })
		}
	}

	// Schedule AI assessment alarm
	private scheduleAssessmentAlarm(): void {
		console.log(`[Assessment] scheduleAssessmentAlarm called - alarmScheduled: ${this.assessmentAlarmScheduled}, phase: ${this.gameState.phase}`)
		if (!this.assessmentAlarmScheduled && this.gameState.phase === 'playing') {
			this.assessmentAlarmScheduled = true
			const alarmTime = Date.now() + DEFAULT_GAME_CONFIG.assessmentIntervalMs
			console.log(`[Assessment] Scheduling alarm for ${DEFAULT_GAME_CONFIG.assessmentIntervalMs}ms from now`)
			this.ctx.storage.setAlarm(alarmTime)
		} else {
			console.log(`[Assessment] Alarm NOT scheduled - already scheduled or not in playing phase`)
		}
	}

	// Durable Object alarm handler
	async alarm(): Promise<void> {
		console.log(`[Assessment] ALARM FIRED - phase: ${this.gameState.phase}`)

		// Handle next round alarm
		if (this.gameState.phase === 'round_end') {
			console.log('[Assessment] Alarm: Starting new round from round_end')
			await this.startNewRound()
			return
		}

		// Handle assessment alarm
		if (this.gameState.phase === 'playing') {
			console.log('[Assessment] Alarm: Processing assessment in playing phase')
			this.assessmentAlarmScheduled = false

			// Check if round time expired
			const elapsed = Date.now() - (this.gameState.roundStartTime ?? 0)
			console.log(`[Assessment] Elapsed time: ${elapsed}ms, duration: ${this.gameState.roundDurationMs}ms`)
			if (elapsed >= this.gameState.roundDurationMs) {
				console.log('[Assessment] Round time expired, ending round with no winner')
				// Time's up - no winner this round
				await this.endRound(null)
				return
			}

			// Perform AI assessment for all players with screenshots
			console.log('[Assessment] About to call performAIAssessment')
			await this.performAIAssessment()

			// Schedule next assessment
			this.scheduleAssessmentAlarm()
		} else {
			console.log(`[Assessment] Alarm fired but phase is ${this.gameState.phase}, ignoring`)
		}
	}

	// Perform AI assessment on all player screenshots
	private async performAIAssessment(): Promise<void> {
		const currentWord = this.gameState.currentWord
		if (!currentWord) {
			console.log('[Assessment] No current word, skipping assessment')
			return
		}

		const playerCount = this.playerScreenshots.size
		if (playerCount === 0) {
			console.log('[Assessment] No screenshots to assess')
			return
		}

		console.log(`[Assessment] Assessing ${playerCount} player screenshots for word: "${currentWord}"`)

		// Assess each player's drawing
		for (const [sessionId, imageBase64] of this.playerScreenshots) {
			try {
				console.log(`[Assessment] Processing player ${sessionId}...`)

				const result = await assessDrawing({
					imageBase64,
					apiKey: this.googleApiKey,
				})

				const guessResult = createGuessResult({
					guess: result.guess,
					confidence: result.confidence,
					targetWord: currentWord,
				})

				// Store the guess result
				this.gameState.latestGuesses[sessionId] = guessResult

				console.log(
					`[Assessment] Player ${sessionId}: guess="${result.guess}", confidence=${result.confidence}, word="${currentWord}", isCorrect=${guessResult.isCorrect}`
				)

				// Check for winner
				if (guessResult.isCorrect) {
					console.log(`[Assessment] MATCH! Player ${sessionId} guessed correctly with "${result.guess}"`)

					// Broadcast the winning guess before ending round
					this.broadcastGameMessage({
						type: 'guess_update',
						guesses: { ...this.gameState.latestGuesses },
					})

					await this.endRound(sessionId)
					return
				}
			} catch (e) {
				console.error(`[Assessment] Error assessing player ${sessionId}:`, e)
			}
		}

		// No winner yet, broadcast current guesses
		console.log('[Assessment] No match yet, broadcasting guess updates')
		this.broadcastGameMessage({
			type: 'guess_update',
			guesses: { ...this.gameState.latestGuesses },
		})
	}
}

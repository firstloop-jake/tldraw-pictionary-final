// Game phase states
export type GamePhase = 'lobby' | 'playing' | 'round_end' | 'game_over'

// Player information
export interface Player {
	sessionId: string
	name: string
	score: number
	playerIndex: number
	canvasBounds: CanvasBounds
}

// Bounds for a player's drawing area
export interface CanvasBounds {
	x: number
	y: number
	w: number
	h: number
}

// AI assessment result for a player
export interface AssessmentResult {
	sessionId: string
	score: number
	timestamp: number
}

// AI guess result for a player
export interface GuessResult {
	guess: string
	confidence: number
	timestamp: number
	isCorrect: boolean
}

// Result of a completed round (for game summary)
export interface RoundResult {
	roundNumber: number
	word: string
	winnerSessionId: string | null
	winnerName: string | null
	// Screenshots from each player at round end (sessionId -> base64 image)
	screenshots: Record<string, string>
	// The winning guess that matched
	winningGuess: string | null
}

// Complete game state
export interface GameState {
	phase: GamePhase
	players: Record<string, Player>
	currentWord: string | null
	usedWords: string[]
	roundNumber: number
	totalRounds: number
	roundStartTime: number | null
	roundDurationMs: number
	assessmentResults: Record<string, AssessmentResult>
	latestGuesses: Record<string, GuessResult>
	winnerSessionId: string | null
	winThreshold: number
	// Results from completed rounds (for game summary)
	roundResults: RoundResult[]
}

// Message types for broadcasting game updates to clients (server -> client)
export type GameMessage =
	| { type: 'game_state'; state: ClientGameState }
	| { type: 'round_start'; word: string; roundNumber: number }
	| { type: 'round_end'; winnerSessionId: string | null; word: string }
	| { type: 'assessment_update'; results: Record<string, AssessmentResult> }
	| { type: 'guess_update'; guesses: Record<string, GuessResult> }
	| { type: 'game_over'; finalScores: Record<string, number> }
	| { type: 'player_joined'; player: Player }
	| { type: 'player_left'; sessionId: string }
	| { type: 'clear_canvas' }

// Message types for client -> server communication
export type ClientMessage =
	| { type: 'submit_screenshot'; sessionId: string; imageBase64: string }
	| { type: 'submit_final_screenshot'; sessionId: string; roundNumber: number; imageBase64: string }

// Client-safe game state (excludes sensitive info like word during play for spectators if needed)
export interface ClientGameState {
	phase: GamePhase
	players: Record<string, Player>
	currentWord: string | null
	roundNumber: number
	totalRounds: number
	roundStartTime: number | null
	roundDurationMs: number
	assessmentResults: Record<string, AssessmentResult>
	latestGuesses: Record<string, GuessResult>
	winnerSessionId: string | null
	roundResults: RoundResult[]
}

// Canvas layout configuration - fixed positions for 2 players max
export const CANVAS_CONFIG = {
	playerAreaWidth: 800,
	playerAreaHeight: 600,
	maxPlayers: 2,
} as const

// Fixed player positions - hardcoded for exactly 2 players
const PLAYER_POSITIONS: [CanvasBounds, CanvasBounds] = [
	{ x: 0, y: 0, w: CANVAS_CONFIG.playerAreaWidth, h: CANVAS_CONFIG.playerAreaHeight },
	{ x: 5000, y: 5000, w: CANVAS_CONFIG.playerAreaWidth, h: CANVAS_CONFIG.playerAreaHeight },
]

// Get canvas bounds for a player based on their index (0 or 1 only)
export function getPlayerCanvasBounds(params: { playerIndex: number }): CanvasBounds {
	const { playerIndex } = params
	if (playerIndex < 0 || playerIndex > 1) {
		throw new Error('Only 2 players allowed (index 0 or 1)')
	}
	return PLAYER_POSITIONS[playerIndex]
}

// Word list for the game
export const WORD_LIST = [
	'elephant',
	'pizza',
	'rocket',
	'rainbow',
	'bicycle',
	'snowman',
	'butterfly',
	'lighthouse',
	'volcano',
	'penguin',
	'castle',
	'dinosaur',
	'hamburger',
	'airplane',
	'sunflower',
	'octopus',
	'treehouse',
	'waterfall',
	'robot',
	'pirate',
	'dragon',
	'cupcake',
	'telescope',
]

// Get a random word from the list, excluding already used words
export function getRandomWord(params: { usedWords: string[] }): string {
	const { usedWords } = params
	const availableWords = WORD_LIST.filter((word) => !usedWords.includes(word))

	// If all words have been used, reset and pick from full list
	if (availableWords.length === 0) {
		return WORD_LIST[Math.floor(Math.random() * WORD_LIST.length)]
	}

	return availableWords[Math.floor(Math.random() * availableWords.length)]
}

// Default game configuration
export const DEFAULT_GAME_CONFIG = {
	totalRounds: 3,
	roundDurationMs: 60_000, // 60 seconds per round
	winThreshold: 80, // AI confidence score needed to win (0-100)
	assessmentIntervalMs: 4_000, // Check drawings every 4 seconds
} as const

// Create initial game state
export function createInitialGameState(): GameState {
	return {
		phase: 'lobby',
		players: {},
		currentWord: null,
		usedWords: [],
		roundNumber: 0,
		totalRounds: DEFAULT_GAME_CONFIG.totalRounds,
		roundStartTime: null,
		roundDurationMs: DEFAULT_GAME_CONFIG.roundDurationMs,
		assessmentResults: {},
		latestGuesses: {},
		winnerSessionId: null,
		winThreshold: DEFAULT_GAME_CONFIG.winThreshold,
		roundResults: [],
	}
}

// Convert game state to client-safe version
export function toClientGameState(state: GameState): ClientGameState {
	return {
		phase: state.phase,
		players: state.players,
		currentWord: state.currentWord,
		roundNumber: state.roundNumber,
		totalRounds: state.totalRounds,
		roundStartTime: state.roundStartTime,
		roundDurationMs: state.roundDurationMs,
		assessmentResults: state.assessmentResults,
		latestGuesses: state.latestGuesses,
		winnerSessionId: state.winnerSessionId,
		roundResults: state.roundResults,
	}
}

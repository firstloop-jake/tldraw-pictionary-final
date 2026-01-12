// Re-export types from worker for client use
// These mirror the worker types but are kept separate for client bundle

export type GamePhase = 'lobby' | 'playing' | 'round_end' | 'game_over'

export interface CanvasBounds {
	x: number
	y: number
	w: number
	h: number
}

export interface Player {
	sessionId: string
	name: string
	score: number
	playerIndex: number
	canvasBounds: CanvasBounds
}

export interface AssessmentResult {
	sessionId: string
	score: number
	timestamp: number
}

export interface GuessResult {
	guess: string
	confidence: number
	timestamp: number
	isCorrect: boolean
}

export interface RoundResult {
	roundNumber: number
	word: string
	winnerSessionId: string | null
	winnerName: string | null
	screenshots: Record<string, string>
	winningGuess: string | null
}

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

// Client -> Server messages
export type ClientMessage =
	| { type: 'submit_screenshot'; sessionId: string; imageBase64: string }
	| { type: 'submit_final_screenshot'; sessionId: string; roundNumber: number; imageBase64: string }

export interface JoinGameResponse {
	success: boolean
	player: Player
	gameState: ClientGameState
}

export interface GameStateResponse {
	gameState: ClientGameState
}

// Canvas layout config (must match server)
export const CANVAS_CONFIG = {
	playerAreaWidth: 600,
	playerAreaHeight: 500,
	gapBetweenPlayers: 40,
	startX: 0,
	startY: 0,
} as const

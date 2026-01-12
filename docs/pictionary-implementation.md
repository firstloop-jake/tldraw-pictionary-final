# Pictionary Race Implementation

This document describes the implementation of the multiplayer Pictionary game built on top of tldraw's sync infrastructure.

## Overview

Pictionary Race is a competitive drawing game where N players (typically 2) race to draw the same word simultaneously. An AI periodically assesses the drawings and the first player to reach a confidence threshold wins the round.

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                   TldrawDurableObject                           │
├─────────────────────────────────────────────────────────────────┤
│  Game State:                                                    │
│  - phase: 'lobby' | 'playing' | 'round_end' | 'game_over'      │
│  - players: Record<sessionId, Player>                          │
│  - currentWord, roundNumber, scores, etc.                      │
│                                                                 │
│  TLSocketRoom (tldraw sync - handles drawing)                  │
│  Game WebSocket connections (handles game state broadcasts)    │
│  Alarm system (handles round timers and AI assessment polling) │
└─────────────────────────────────────────────────────────────────┘
```

## Worker Changes

### New Files

#### `worker/gameTypes.ts`
Defines all TypeScript types for the game:

- **GamePhase**: `'lobby' | 'playing' | 'round_end' | 'game_over'`
- **Player**: Session ID, name, score, player index, canvas bounds
- **GameState**: Complete game state including players, current word, round info
- **GameMessage**: Union type for all WebSocket messages
- **CANVAS_CONFIG**: Configuration for player drawing areas (800x400 per player)
- **WORD_LIST**: Array of words for players to draw
- **Helper functions**: `getPlayerCanvasBounds()`, `getRandomWord()`, `createInitialGameState()`

#### Key Configuration
```typescript
const CANVAS_CONFIG = {
  playerAreaWidth: 800,
  playerAreaHeight: 400,
  gapBetweenPlayers: 50,
}

const DEFAULT_GAME_CONFIG = {
  totalRounds: 5,
  roundDurationMs: 60_000,    // 60 seconds per round
  winThreshold: 80,            // AI confidence score to win
  assessmentIntervalMs: 4_000, // Check drawings every 4 seconds
}
```

### Modified Files

#### `worker/TldrawDurableObject.ts`

Added game state management alongside the existing tldraw sync:

**New Properties:**
```typescript
private gameState: GameState = createInitialGameState()
private gameConnections: Map<string, WebSocket> = new Map()
private assessmentAlarmScheduled = false
```

**New Routes:**
```typescript
.post('/api/game/:roomId/join', handleJoinGame)
.post('/api/game/:roomId/start', handleStartGame)
.get('/api/game/:roomId/state', handleGetGameState)
.post('/api/game/:roomId/reset', handleResetGame)
.get('/api/game/:roomId/ws', handleGameWebSocket)
```

**Key Methods:**

1. **`handleJoinGame()`**: Registers a player, assigns canvas bounds based on player index
2. **`handleStartGame()`**: Validates player count, starts first round
3. **`startNewRound()`**: Picks random word, resets state, broadcasts to clients, schedules AI assessment
4. **`endRound()`**: Awards points, broadcasts winner, schedules next round or ends game
5. **`handleGameWebSocket()`**: Separate WebSocket for game state updates (not drawing sync)
6. **`alarm()`**: Handles round timers and AI assessment scheduling

**Canvas Bounds Calculation:**
Each player gets a horizontal slice of the canvas, stacked vertically:
- Player 0: y=0
- Player 1: y=450 (400 height + 50 gap)
- Player N: y=N*(400+50)

#### `worker/worker.ts`

Added routing for game API endpoints to the Durable Object:
```typescript
.post('/api/game/:roomId/join', ...)
.post('/api/game/:roomId/start', ...)
.get('/api/game/:roomId/state', ...)
.post('/api/game/:roomId/reset', ...)
.get('/api/game/:roomId/ws', ...)
```

## Client Changes

### New Files

#### `client/game/types.ts`
Client-side TypeScript types mirroring the worker types.

#### `client/game/useGame.ts`
React hook for game state management:

```typescript
function useGame({ roomId, sessionId }): {
  gameState: ClientGameState | null
  currentPlayer: Player | null
  isConnected: boolean
  error: string | null
  joinGame: (params: { name: string }) => Promise<void>
  startGame: () => Promise<void>
  resetGame: () => Promise<void>
}
```

Features:
- WebSocket connection to `/api/game/:roomId/ws` for real-time game updates
- Automatic reconnection on disconnect
- Message handlers for all game events (round_start, round_end, player_joined, etc.)

#### `client/game/Lobby.tsx`
Pre-game lobby UI:
- Name entry form
- Player list showing all connected players
- "Start Game" button (requires 2+ players)
- Room ID display with copy link button

#### `client/game/GameHeader.tsx`
In-game header showing:
- Current word to draw
- Round number (e.g., "Round 2 of 5")
- Countdown timer with warning state when < 10 seconds
- All players' scores

#### `client/game/RoundEndOverlay.tsx`
Displayed between rounds:
- The word that was being drawn
- Winner announcement (or "no winner" if time ran out)
- "Next round starting..." message

#### `client/game/GameOverOverlay.tsx`
Displayed when game ends:
- Final scores (sorted by points)
- Winner highlight
- "Play Again" button

### Modified Files

#### `client/pages/Room.tsx`
Complete rewrite to integrate game state:

1. **Session ID**: Generated and stored in localStorage for persistence
2. **Game Hook**: Uses `useGame()` to manage game state
3. **Conditional Rendering**:
   - Lobby phase → Show `<Lobby />` component
   - Playing phase → Show tldraw canvas with `<GameHeader />`
   - Round end → Show canvas with `<RoundEndOverlay />`
   - Game over → Show `<GameOverOverlay />`

4. **Camera Options**: Constrains the canvas view to show all players' drawing areas:
```typescript
const cameraOptions: TLCameraOptions = {
  constraints: {
    bounds: { x: 0, y: 0, w: 800, h: totalHeight },
    behavior: { x: 'contain', y: 'contain' },
    initialZoom: 'fit-max',
  }
}
```

#### `client/index.css`
Added extensive styling for:
- `.lobby-*` classes: Purple gradient background, card layout, form styling
- `.game-*` classes: Header bar, timer, scores
- `.round-end-*` classes: Modal overlay styling
- `.game-over-*` classes: Final results display

## Game Flow

1. **Lobby Phase**
   - Players navigate to `/:roomId`
   - Enter name, click "Join Game"
   - See list of other players
   - Any player can click "Start Game" (requires 2+ players)

2. **Playing Phase**
   - Word revealed to all players
   - 60-second timer starts
   - All players draw simultaneously in their designated areas
   - AI assessment runs every 4 seconds (TODO: implement actual AI call)
   - Round ends when someone reaches threshold OR timer expires

3. **Round End Phase**
   - Winner announced (or "no winner")
   - Scores updated
   - 5-second delay before next round

4. **Game Over Phase**
   - Final scores displayed
   - "Play Again" resets to lobby with same players

## TODO: AI Assessment

The `alarm()` handler in `TldrawDurableObject.ts` has a placeholder for AI assessment:

```typescript
// TODO: Perform AI assessment here
// 1. Get canvas snapshot for each player's bounds
// 2. Send to vision AI (Claude, GPT-4V, etc.)
// 3. Get confidence score for how well drawing matches word
// 4. Update assessmentResults
// 5. If any player exceeds winThreshold, end round
```

Implementation would need:
1. Export player canvas areas as images (via tldraw's `editor.getSvg()` or similar)
2. API call to vision model
3. Score comparison and winner determination

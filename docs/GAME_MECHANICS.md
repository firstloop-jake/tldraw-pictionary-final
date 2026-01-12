# Game Mechanics

This document explains the Pictionary game flow, state management, and AI assessment system.

## Game Flow

```
┌─────────────┐
│   LOBBY     │ ◄─────────────────────────────────┐
│             │                                    │
│ • Join game │                                    │
│ • 2 players │                                    │
│   required  │                                    │
└──────┬──────┘                                    │
       │ Start Game                                │
       ▼                                           │
┌─────────────┐                                    │
│   PLAYING   │ ◄──────────┐                       │
│             │            │                       │
│ • 60 second │            │                       │
│   rounds    │            │ Next Round            │
│ • AI guesses│            │ (if rounds < 3)       │
│   every 4s  │            │                       │
└──────┬──────┘            │                       │
       │ Winner or Timeout │                       │
       ▼                   │                       │
┌─────────────┐            │                       │
│  ROUND_END  │────────────┘                       │
│             │                                    │
│ • Show word │                                    │
│ • Show      │                                    │
│   winner    │                                    │
└──────┬──────┘                                    │
       │ After 3 rounds                            │
       ▼                                           │
┌─────────────┐                                    │
│  GAME_OVER  │────────────────────────────────────┘
│             │         Reset Game
│ • Final     │
│   scores    │
└─────────────┘
```

## Game State

```typescript
// worker/gameTypes.ts
interface GameState {
  phase: 'lobby' | 'playing' | 'round_end' | 'game_over'
  players: Record<string, Player>
  currentWord: string | null
  roundNumber: number
  totalRounds: number           // Default: 3
  roundStartTime: number | null
  roundDurationMs: number       // Default: 60,000 (60 seconds)
  assessmentResults: Record<string, AssessmentResult>
  latestGuesses: Record<string, GuessResult>
  winnerSessionId: string | null
  winThreshold: number          // Default: 80 (confidence score)
}

interface Player {
  sessionId: string
  name: string
  score: number
  playerIndex: number           // 0 or 1
  canvasBounds: CanvasBounds
}

interface GuessResult {
  guess: string
  confidence: number
  timestamp: number
  isCorrect: boolean
}
```

## Configuration

```typescript
// worker/gameTypes.ts
const DEFAULT_GAME_CONFIG = {
  totalRounds: 3,
  roundDurationMs: 60_000,      // 60 seconds per round
  winThreshold: 80,             // AI confidence needed to win
  assessmentIntervalMs: 4_000,  // Check drawings every 4 seconds
}

const CANVAS_CONFIG = {
  playerAreaWidth: 800,
  playerAreaHeight: 600,
  maxPlayers: 2,
}
```

## Word List

```typescript
// worker/gameTypes.ts
const WORD_LIST = [
  'elephant', 'pizza', 'rocket', 'rainbow', 'bicycle',
  'snowman', 'guitar', 'butterfly', 'lighthouse', 'volcano',
  'penguin', 'castle', 'dinosaur', 'hamburger', 'airplane',
  'sunflower', 'octopus', 'treehouse', 'waterfall', 'robot',
  'mermaid', 'pirate', 'dragon', 'cupcake', 'telescope',
]
```

## AI Assessment Pipeline

### 1. Screenshot Capture (Client)

Every 5 seconds during `playing` phase:

```typescript
// client/pages/Room.tsx:208-294
useEffect(() => {
  if (gameState?.phase !== "playing") return;

  const captureAndSubmit = async () => {
    const editor = playerEditorRef.current;
    const shapeIds = editor.getCurrentPageShapeIds();

    if (shapeIds.size === 0) return; // Skip empty canvas

    // Get SVG from tldraw
    const svgElement = await editor.getSvgElement([...shapeIds], {
      background: true,
      padding: 16,
    });

    // Convert SVG to PNG
    const svgString = new XMLSerializer().serializeToString(svgElement.svg);
    const img = new Image();
    const svgBlob = new Blob([svgString], { type: "image/svg+xml" });

    // Draw to canvas
    const canvas = document.createElement("canvas");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);

    // Get base64 and send
    const base64 = canvas.toDataURL("image/png").split(",")[1];
    submitScreenshot({ imageBase64: base64 });
  };

  const interval = setInterval(captureAndSubmit, 5000);
  return () => clearInterval(interval);
}, [gameState?.phase]);
```

### 2. Screenshot Storage (Server)

```typescript
// worker/TldrawDurableObject.ts:449-463
private handleClientMessage(sessionId: string, data: string): void {
  const message = JSON.parse(data) as ClientMessage;

  if (message.type === 'submit_screenshot') {
    this.playerScreenshots.set(message.sessionId, message.imageBase64);
  }
}
```

### 3. AI Assessment (Server)

Triggered every 4 seconds via DO alarm:

```typescript
// worker/TldrawDurableObject.ts:523-585
private async performAIAssessment(): Promise<void> {
  const currentWord = this.gameState.currentWord;

  for (const [sessionId, imageBase64] of this.playerScreenshots) {
    // Call Gemini API
    const result = await assessDrawing({
      imageBase64,
      apiKey: this.googleApiKey,
    });

    // Check if guess matches target word
    const guessResult = createGuessResult({
      guess: result.guess,
      confidence: result.confidence,
      targetWord: currentWord,
    });

    this.gameState.latestGuesses[sessionId] = guessResult;

    // Winner found!
    if (guessResult.isCorrect) {
      this.broadcastGameMessage({
        type: 'guess_update',
        guesses: { ...this.gameState.latestGuesses },
      });
      await this.endRound(sessionId);
      return;
    }
  }

  // No winner, broadcast current guesses
  this.broadcastGameMessage({
    type: 'guess_update',
    guesses: { ...this.gameState.latestGuesses },
  });
}
```

### 4. Gemini Integration

```typescript
// worker/aiAssessment.ts
const SYSTEM_PROMPT = `You are playing Pictionary. Look at this drawing and guess what object or thing is being drawn.
Give your best single-word guess. Be specific - if you see an animal, say which animal.
Only respond with common English nouns.
If the canvas appears empty or you can't identify anything, guess "unknown" with low confidence.`;

export async function assessDrawing(params: AssessDrawingParams): Promise<AssessDrawingResult> {
  const google = createGoogleGenerativeAI({ apiKey: params.apiKey });

  const { object } = await generateObject({
    model: google('gemini-2.0-flash-lite'),
    schema: z.object({
      guess: z.string(),
      confidence: z.number().min(0).max(100),
    }),
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: SYSTEM_PROMPT },
        { type: 'image', image: params.imageBase64 },
      ],
    }],
  });

  return {
    guess: object.guess.toLowerCase().trim(),
    confidence: object.confidence,
  };
}
```

### 5. Match Detection

```typescript
// worker/aiAssessment.ts:91-114
export function checkGuessMatch(params: { guess: string; targetWord: string }): boolean {
  const normalizedGuess = params.guess.toLowerCase().trim();
  const normalizedTarget = params.targetWord.toLowerCase().trim();

  // Exact match
  if (normalizedGuess === normalizedTarget) {
    return true;
  }

  // Partial match (e.g., "plane" matches "airplane")
  if (normalizedGuess.includes(normalizedTarget) ||
      normalizedTarget.includes(normalizedGuess)) {
    return true;
  }

  return false;
}
```

## Message Types

### Server → Client

```typescript
type GameMessage =
  | { type: 'game_state'; state: ClientGameState }
  | { type: 'round_start'; word: string; roundNumber: number }
  | { type: 'round_end'; winnerSessionId: string | null; word: string }
  | { type: 'assessment_update'; results: Record<string, AssessmentResult> }
  | { type: 'guess_update'; guesses: Record<string, GuessResult> }
  | { type: 'game_over'; finalScores: Record<string, number> }
  | { type: 'player_joined'; player: Player }
  | { type: 'player_left'; sessionId: string }
  | { type: 'clear_canvas' }
```

### Client → Server

```typescript
type ClientMessage =
  | { type: 'submit_screenshot'; sessionId: string; imageBase64: string }
```

## Player Management

### Join Game

```typescript
// POST /api/game/:roomId/join
// Body: { name: string, sessionId: string }

// Server creates player with assigned index and canvas bounds
const player: Player = {
  sessionId,
  name,
  score: 0,
  playerIndex: Object.keys(this.gameState.players).length,
  canvasBounds: getPlayerCanvasBounds({ playerIndex }),
};
```

### Canvas Bounds

```typescript
// worker/gameTypes.ts:89-92
const PLAYER_POSITIONS: [CanvasBounds, CanvasBounds] = [
  { x: 0, y: 0, w: 800, h: 600 },        // Player 1
  { x: 5000, y: 5000, w: 800, h: 600 },  // Player 2
];
```

Players are positioned far apart in the infinite canvas, though since each player has their own Durable Object instance, this is more conceptual.

### Disconnect Handling

```typescript
// worker/TldrawDurableObject.ts:466-483
private async handlePlayerDisconnect(sessionId: string): Promise<void> {
  // Only remove from lobby, not during active game
  if (this.gameState.phase === 'lobby' && this.gameState.players[sessionId]) {
    delete this.gameState.players[sessionId];

    // Reindex remaining players
    const players = Object.values(this.gameState.players);
    this.gameState.players = {};
    players.forEach((player, index) => {
      player.playerIndex = index;
      player.canvasBounds = getPlayerCanvasBounds({ playerIndex: index });
      this.gameState.players[player.sessionId] = player;
    });

    await this.persistGameState();
    this.broadcastGameMessage({ type: 'player_left', sessionId });
  }
}
```

## Round Lifecycle

### Start Round

```typescript
private async startNewRound(): Promise<void> {
  this.gameState.roundNumber++;
  this.gameState.currentWord = getRandomWord();
  this.gameState.phase = 'playing';
  this.gameState.roundStartTime = Date.now();
  this.gameState.assessmentResults = {};
  this.gameState.latestGuesses = {};
  this.gameState.winnerSessionId = null;
  this.playerScreenshots.clear();

  // Broadcast clear canvas
  this.broadcastGameMessage({ type: 'clear_canvas' });

  // Broadcast round start
  this.broadcastGameMessage({
    type: 'round_start',
    word: this.gameState.currentWord,
    roundNumber: this.gameState.roundNumber,
  });

  // Start AI assessment polling
  this.scheduleAssessmentAlarm();
}
```

### End Round

```typescript
private async endRound(winnerSessionId: string | null): Promise<void> {
  this.gameState.phase = 'round_end';
  this.gameState.winnerSessionId = winnerSessionId;

  // Award point to winner
  if (winnerSessionId && this.gameState.players[winnerSessionId]) {
    this.gameState.players[winnerSessionId].score++;
  }

  this.broadcastGameMessage({
    type: 'round_end',
    winnerSessionId,
    word: this.gameState.currentWord ?? '',
  });

  // Check if game over
  if (this.gameState.roundNumber >= this.gameState.totalRounds) {
    await this.endGame();
  } else {
    // Auto-start next round after 5 seconds
    this.ctx.storage.setAlarm(Date.now() + 5000);
  }
}
```

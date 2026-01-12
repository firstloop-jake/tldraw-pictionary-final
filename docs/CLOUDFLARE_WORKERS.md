# Cloudflare Workers Architecture

This document explains how Cloudflare Workers and Durable Objects power the Pictionary game backend.

## Entry Point

The worker uses **itty-router** for request handling:

```typescript
// worker/worker.ts
const router = AutoRouter<IRequest, [env: Env, ctx: ExecutionContext]>({
  catch: (e) => {
    console.error(e)
    return error(e)
  },
})
```

## API Routes

### Canvas Sync Routes

```typescript
// Each player's canvas is a separate Durable Object
.get('/api/connect/:roomId/:canvasId', (request, env) => {
  const canvasRoomId = `${request.params.roomId}-canvas-${request.params.canvasId}`
  const id = env.TLDRAW_DURABLE_OBJECT.idFromName(canvasRoomId)
  const room = env.TLDRAW_DURABLE_OBJECT.get(id)
  return room.fetch(request.url, { headers: request.headers })
})
```

**Key**: The canvas ID is included in the DO name, so each player gets their own Durable Object instance.

### Game State Routes

```typescript
// Game state uses a single DO per room (no canvasId)
.post('/api/game/:roomId/join', ...)
.post('/api/game/:roomId/start', ...)
.get('/api/game/:roomId/state', ...)
.post('/api/game/:roomId/reset', ...)
.post('/api/game/:roomId/clear-players', ...)
.post('/api/game/:roomId/next-round', ...)
.get('/api/game/:roomId/ws', ...)  // WebSocket for game updates
```

### Asset Routes

```typescript
.post('/api/uploads/:uploadId', handleAssetUpload)  // Upload to R2
.get('/api/uploads/:uploadId', handleAssetDownload) // Download from R2
```

### Utility Routes

```typescript
.get('/api/unfurl', handleUnfurlRequest)  // URL metadata extraction
```

## Durable Object

### Class Structure

```typescript
// worker/TldrawDurableObject.ts
export class TldrawDurableObject extends DurableObject {
  private r2: R2Bucket
  private roomId: string | null = null
  private roomPromise: Promise<TLSocketRoom<TLRecord, void>> | null = null

  // Game state
  private gameState: GameState = createInitialGameState()
  private gameConnections: Map<string, WebSocket> = new Map()
  private playerScreenshots: Map<string, string> = new Map()

  // AI assessment
  private assessmentAlarmScheduled = false
  private googleApiKey: string
}
```

### Initialization

```typescript
constructor(ctx: DurableObjectState, env: Env) {
  super(ctx, env)
  this.r2 = env.TLDRAW_BUCKET
  this.googleApiKey = env.GOOGLE_API_KEY

  // Load persisted state
  ctx.blockConcurrencyWhile(async () => {
    this.roomId = await this.ctx.storage.get('roomId')
    const savedGameState = await this.ctx.storage.get('gameState')
    if (savedGameState) {
      this.gameState = savedGameState as GameState
    }
  })
}
```

`blockConcurrencyWhile` ensures no requests are processed until state is loaded.

### Internal Router

The DO has its own router for handling requests:

```typescript
private readonly router = AutoRouter({ ... })
  .get('/api/connect/:roomId/:canvasId', ...)   // Canvas WebSocket
  .post('/api/game/:roomId/join', ...)
  .post('/api/game/:roomId/start', ...)
  .get('/api/game/:roomId/state', ...)
  .post('/api/game/:roomId/reset', ...)
  .post('/api/game/:roomId/clear-players', ...)
  .post('/api/game/:roomId/next-round', ...)
  .get('/api/game/:roomId/ws', ...)             // Game WebSocket

fetch(request: Request) {
  return this.router.fetch(request)
}
```

### State Persistence

Game state is saved to DO storage:

```typescript
private async persistGameState(): Promise<void> {
  await this.ctx.storage.put('gameState', this.gameState)
}
```

Canvas snapshots are saved to R2:

```typescript
schedulePersistToR2 = throttle(async () => {
  const room = await this.getRoom()
  const snapshot = JSON.stringify(room.getCurrentSnapshot())
  await this.r2.put(`rooms/${this.roomId}`, snapshot)
}, 10_000)  // Every 10 seconds
```

### Alarms

Durable Objects use alarms for scheduled tasks:

```typescript
// Schedule AI assessment
private scheduleAssessmentAlarm(): void {
  if (!this.assessmentAlarmScheduled && this.gameState.phase === 'playing') {
    this.assessmentAlarmScheduled = true
    this.ctx.storage.setAlarm(Date.now() + 4000)  // 4 seconds
  }
}

// Alarm handler
async alarm(): Promise<void> {
  if (this.gameState.phase === 'round_end') {
    await this.startNewRound()
    return
  }

  if (this.gameState.phase === 'playing') {
    this.assessmentAlarmScheduled = false

    // Check timeout
    const elapsed = Date.now() - (this.gameState.roundStartTime ?? 0)
    if (elapsed >= this.gameState.roundDurationMs) {
      await this.endRound(null)
      return
    }

    // Run AI assessment
    await this.performAIAssessment()

    // Schedule next
    this.scheduleAssessmentAlarm()
  }
}
```

### Broadcasting

Game updates are broadcast to all connected clients:

```typescript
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
      this.gameConnections.delete(sessionId)
    }
  }
}
```

## Wrangler Configuration

```toml
# wrangler.toml
name = "tldraw-pictionary"
main = "worker/worker.ts"
compatibility_date = "2024-01-01"

[durable_objects]
bindings = [
  { name = "TLDRAW_DURABLE_OBJECT", class_name = "TldrawDurableObject" }
]

[[r2_buckets]]
binding = "TLDRAW_BUCKET"
bucket_name = "tldraw-pictionary"

[vars]
# Non-secret environment variables

# Secrets (set via wrangler secret put)
# GOOGLE_API_KEY
```

## Environment Types

```typescript
// worker-configuration.d.ts
interface Env {
  TLDRAW_DURABLE_OBJECT: DurableObjectNamespace
  TLDRAW_BUCKET: R2Bucket
  GOOGLE_API_KEY: string
}
```

## Deployment

```bash
# Build the project
bun run build

# Deploy to Cloudflare
bun wrangler deploy

# Set secrets
wrangler secret put GOOGLE_API_KEY
```

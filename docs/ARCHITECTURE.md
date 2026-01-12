# Pictionary Game Architecture

This document covers the technical architecture of the tldraw-based multiplayer Pictionary game.

## Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                         CLIENT (React)                          │
├─────────────────────────────────────────────────────────────────┤
│  Room.tsx                                                       │
│  ├── PlayerCanvas ──────┐                                       │
│  │   └── useSync() ─────┼──► WebSocket: /api/connect/:room/:me  │
│  │                      │                                       │
│  ├── OpponentCanvas ────┤                                       │
│  │   └── useSync() ─────┼──► WebSocket: /api/connect/:room/:opp │
│  │                      │                                       │
│  └── useGame() ─────────┼──► WebSocket: /api/game/:room/ws      │
│      (game state)       │    (screenshots, guesses, scores)     │
└─────────────────────────┼───────────────────────────────────────┘
                          │
                          ▼
┌─────────────────────────────────────────────────────────────────┐
│                 CLOUDFLARE WORKERS                              │
├─────────────────────────────────────────────────────────────────┤
│  worker.ts (itty-router)                                        │
│  └── Routes requests to Durable Objects                         │
│                                                                 │
│  TldrawDurableObject (one per room + canvas)                    │
│  ├── TLSocketRoom (tldraw sync protocol)                        │
│  ├── Game state (phases, players, scores)                       │
│  ├── Alarm-based AI assessment (every 4s)                       │
│  └── R2 persistence (snapshots every 10s)                       │
└─────────────────────────────────────────────────────────────────┘
```

## Technology Stack

- **Frontend**: React 18 + TypeScript + Vite
- **Whiteboard**: tldraw v4.2.1 with `@tldraw/sync` for real-time collaboration
- **Backend**: Cloudflare Workers + Durable Objects
- **Storage**: Cloudflare R2 for room snapshots and assets
- **AI**: Google Gemini 2.0 Flash Lite for drawing recognition
- **Routing**: itty-router for API endpoints

## Key Architectural Decisions

| Decision | Rationale |
|----------|-----------|
| Separate DO per canvas | True isolation - each player's sync is independent |
| Two WebSocket channels | Separates CRDT doc sync from game logic |
| DO alarms for AI polling | Server-side scheduling without client coordination |
| Screenshot via SVG→PNG | Browser handles conversion, server receives base64 |
| Gemini Flash Lite | Fast, cheap image recognition for real-time game |
| R2 for persistence | Durable storage for room snapshots + assets |
| Locked camera | Prevents players from navigating away from draw area |

## Durable Objects

The game uses a single `TldrawDurableObject` class, but Cloudflare creates **multiple instances** based on the ID passed to `idFromName()`. Each instance runs independently with its own state.

### Instance Layout

For a 2-player game in room "abc123" with players sess-111 and sess-222:

```
┌─────────────────────────────────────────────────────────────┐
│                    Durable Objects                          │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  idFromName("abc123")              ◄── Game State DO        │
│  ┌─────────────────────────────┐                            │
│  │ gameState: {                │                            │
│  │   phase: 'playing',         │                            │
│  │   players: {...},           │                            │
│  │   currentWord: 'elephant',  │                            │
│  │   scores, guesses, etc.     │                            │
│  │ }                           │                            │
│  │ gameConnections: Map        │  ◄── Both players' WS      │
│  │ playerScreenshots: Map      │  ◄── Screenshots for AI    │
│  └─────────────────────────────┘                            │
│                                                             │
│  idFromName("abc123-canvas-sess-111")  ◄── Player 1 Canvas  │
│  ┌─────────────────────────────┐                            │
│  │ TLSocketRoom (tldraw sync)  │                            │
│  │ R2: rooms/abc123-canvas-... │                            │
│  └─────────────────────────────┘                            │
│                                                             │
│  idFromName("abc123-canvas-sess-222")  ◄── Player 2 Canvas  │
│  ┌─────────────────────────────┐                            │
│  │ TLSocketRoom (tldraw sync)  │                            │
│  │ R2: rooms/abc123-canvas-... │                            │
│  └─────────────────────────────┘                            │
│                                                             │
└─────────────────────────────────────────────────────────────┘

Total: 3 Durable Objects per room (1 game + 2 canvases)
```

### Why One Class, Multiple Instances?

The same `TldrawDurableObject` class handles both game logic and canvas sync:

| Instance ID | Routes Used | State Used |
|-------------|-------------|------------|
| `abc123` (game) | `/api/game/*` | `gameState`, `gameConnections`, `playerScreenshots` |
| `abc123-canvas-sess-111` | `/api/connect/*` | `roomPromise` (TLSocketRoom) |
| `abc123-canvas-sess-222` | `/api/connect/*` | `roomPromise` (TLSocketRoom) |

Canvas instances never touch `gameState`. Game instances never use `TLSocketRoom`. They share the same class but only use relevant functionality.

### Routing

**Worker routes to DO instances (`worker/worker.ts`):**

```typescript
// Canvas sync - unique DO per player
.get('/api/connect/:roomId/:canvasId', (request, env) => {
    const canvasRoomId = `${request.params.roomId}-canvas-${request.params.canvasId}`
    const id = env.TLDRAW_DURABLE_OBJECT.idFromName(canvasRoomId)
    // ...
})

// Game state - shared DO for all players
.post('/api/game/:roomId/join', (request, env) => {
    const id = env.TLDRAW_DURABLE_OBJECT.idFromName(request.params.roomId)
    // ...
})
```

## Build & Deployment

### How Vite + Cloudflare Works

The `@cloudflare/vite-plugin` integrates Vite with Cloudflare Workers. The magic happens in three places:

#### 1. Vite Config

**`vite.config.ts`:**
```typescript
import { cloudflare } from '@cloudflare/vite-plugin'
import react from '@vitejs/plugin-react-swc'

export default defineConfig({
    plugins: [cloudflare(), react()],
})
```

The `cloudflare()` plugin reads your `wrangler.toml` and:
- During dev: Runs Miniflare alongside Vite, proxies `/api/*` to the worker
- During build: Bundles the worker separately from the React app

#### 2. Wrangler Config

**`wrangler.toml`:**
```toml
main = "worker/worker.ts"

[assets]
not_found_handling = "single-page-application"
directory = "./dist/client"
```

This tells Cloudflare's edge:
- `main`: Your worker entry point (handles `/api/*` routes)
- `directory`: Serve static files from `dist/client/`
- `not_found_handling`: For routes that don't match a file, return `index.html` (SPA mode)

#### 3. Worker Fallback

**`worker/worker.ts`:**
```typescript
.all('*', () => {
    return new Response('Not found', { status: 404 })
})
```

The worker's 404 fallback never actually runs for frontend routes because Cloudflare's asset serving intercepts them first.

### Request Priority

```
Request comes in
       │
       ▼
┌──────────────────┐
│ Does it match    │
│ /api/* route?    │
└────────┬─────────┘
         │
    Yes  │  No
         │
    ▼    ▼
┌────────┐  ┌─────────────────────┐
│ Worker │  │ Asset serving       │
│ handles│  │ (dist/client/)      │
└────────┘  └──────────┬──────────┘
                       │
                  File exists?
                       │
                  Yes  │  No
                       │
                  ▼    ▼
            ┌────────┐ ┌─────────────┐
            │ Serve  │ │ Serve       │
            │ file   │ │ index.html  │
            └────────┘ │ (SPA mode)  │
                       └─────────────┘
```

### Example: Visiting a Room

When you visit `pictionary.firstloop.ai/room/abc123`:

1. Not an `/api/*` route → asset serving handles it
2. No file at `dist/client/room/abc123` → SPA fallback triggers
3. Returns `dist/client/index.html`
4. React Router takes over client-side, renders Room component

### What Happens During Build

When you run `bun run build`:

1. **TypeScript Check**: `tsc` validates all types
2. **Vite Build**: Bundles React app into `dist/client/`
3. **Worker Bundle**: Cloudflare plugin bundles `worker/worker.ts`

### What Gets Deployed

When you run `bun wrangler deploy`:

```
┌─────────────────────────────────────────────────────────────┐
│                  Cloudflare Edge Network                    │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  ┌─────────────────────────────────────────────────────┐   │
│  │              Static Assets (dist/client/)           │   │
│  │  ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐   │   │
│  │  │index.html│ │ app.js │ │ app.css │ │ assets/ │   │   │
│  │  └─────────┘ └─────────┘ └─────────┘ └─────────┘   │   │
│  └─────────────────────────────────────────────────────┘   │
│           ▲                                                 │
│           │ Serves static files                             │
│           │                                                 │
│  ┌─────────────────────────────────────────────────────┐   │
│  │                    Worker                            │   │
│  │  - Routes /api/* requests to Durable Objects         │   │
│  │  - Falls back to static assets for everything else   │   │
│  └─────────────────────────────────────────────────────┘   │
│           │                                                 │
│           │ Routes to                                       │
│           ▼                                                 │
│  ┌─────────────────────────────────────────────────────┐   │
│  │              Durable Objects                         │   │
│  │  - Game state management                             │   │
│  │  - Canvas sync (TLSocketRoom)                        │   │
│  │  - AI assessment via Gemini                          │   │
│  └─────────────────────────────────────────────────────┘   │
│           │                                                 │
│           │ Persists to                                     │
│           ▼                                                 │
│  ┌─────────────────────────────────────────────────────┐   │
│  │                   R2 Storage                         │   │
│  │  - Room snapshots (rooms/*)                          │   │
│  │  - Uploaded assets (uploads/*)                       │   │
│  └─────────────────────────────────────────────────────┘   │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### Request Flow Examples

```
Browser Request                    Cloudflare Edge
───────────────                    ────────────────

GET /                         ──▶  Serve dist/client/index.html
GET /room/abc123              ──▶  Serve dist/client/index.html (SPA)
GET /assets/app.js            ──▶  Serve dist/client/assets/app.js

GET /api/connect/abc/sess     ──▶  Worker → Durable Object (canvas)
POST /api/game/abc/join       ──▶  Worker → Durable Object (game)
GET /api/uploads/xyz          ──▶  Worker → R2 bucket
```

### Local Development

`bun run dev` starts:
1. **Vite dev server** - Hot module reloading for React
2. **Miniflare** - Local Cloudflare Workers simulator
3. **Local R2** - Simulated R2 storage in `.wrangler/`

The Cloudflare Vite plugin proxies `/api/*` requests from Vite to Miniflare.

## File Structure

```
client/
├── main.tsx                 # React Router setup (/, /:roomId)
├── pages/
│   ├── Root.tsx             # Redirects to persistent room
│   └── Room.tsx             # Main game component
├── game/
│   ├── types.ts             # Client-side type definitions
│   ├── useGame.ts           # Game state WebSocket hook
│   ├── Lobby.tsx            # Join/start game UI
│   ├── GameHeader.tsx       # Word, timer, scores, AI guesses
│   ├── RoundEndOverlay.tsx  # Round winner display
│   └── GameOverOverlay.tsx  # Final scores
├── multiplayerAssetStore.tsx # Asset upload/download to R2
└── localStorage.ts          # Session persistence

worker/
├── worker.ts                # itty-router entry point
├── TldrawDurableObject.ts   # Game + canvas sync manager
├── gameTypes.ts             # Server-side types + config
├── aiAssessment.ts          # Gemini API integration
└── assetUploads.ts          # R2 asset handlers
```

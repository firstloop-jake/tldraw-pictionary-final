# Pictionary - AI-Powered Multiplayer Drawing Game

A real-time multiplayer Pictionary game built with [TLDraw](https://tldraw.dev) and the [TLDraw Multiplayer Starter Kit](https://tldraw.dev/docs/sync). Players compete to draw a word the fastest while an AI watches and guesses what each player is drawing.

## How It Works

1. Players join a room and see each other's canvases in real-time
2. A word is revealed and all players start drawing simultaneously
3. Each player has their own AI collaborator that continuously guesses what they're drawing
4. The first player whose AI correctly guesses the word wins the round
5. After all rounds, view a recap of everyone's drawings

## Tech Stack

- **Drawing Canvas**: [TLDraw SDK](https://tldraw.dev) with real-time sync via `useSync` hook
- **Backend**: [Cloudflare Workers](https://developers.cloudflare.com/workers/) with [Durable Objects](https://developers.cloudflare.com/durable-objects/)
- **Storage**: [Cloudflare R2](https://developers.cloudflare.com/r2/) for room snapshots and canvas exports
- **AI**: Google Gemini for analyzing drawings and making guesses
- **Frontend**: Vite + React
- **Runtime**: Bun

## Architecture

The app uses the TLDraw multiplayer starter kit architecture:

- **Durable Objects** manage both the canvas sync state and game state (rounds, scores, players)
- **TLSocketRoom** (from `@tldraw/sync-core`) handles all real-time synchronization
- **R2** stores room snapshots (persisted every 10 seconds) and exported canvas screenshots for AI analysis
- **Workers** provide API endpoints for joining rooms, fetching canvas state, and handling assets

Each room gets its own Durable Object instance - a mini server that handles WebSocket connections for all players in that room.

## Development

```bash
bun install          # Install dependencies
bun run dev          # Start local dev server at http://localhost:5173
```

## Deployment

1. Login to Cloudflare:
   ```bash
   bun wrangler login
   ```

2. Create an R2 bucket:
   ```bash
   bun wrangler r2 bucket create tldraw-content
   ```

3. Add your secrets:
   ```bash
   bun wrangler secret put GOOGLE_API_KEY    # For Gemini AI
   bun wrangler secret put TLDRAW_LICENSE_KEY
   ```

4. Deploy:
   ```bash
   bun run build
   bun wrangler deploy
   ```

## Project Structure

```
client/
  pages/Room.tsx          # Main game UI with player and opponent canvases
  game/                   # Game state management and UI components
  multiplayerAssetStore.tsx  # Asset upload/download to R2

worker/
  worker.ts               # API routes (connect, uploads, game endpoints)
  TldrawDurableObject.ts  # Sync + game state management
  aiAssessment.ts         # Gemini integration for guessing drawings
  assetUploads.ts         # R2 storage for images/videos
```

## Resources

- [TLDraw Docs](https://tldraw.dev)
- [TLDraw Multiplayer Starter Kit](https://tldraw.dev/starter-kits/multiplayer)
- [Cloudflare Workers Docs](https://developers.cloudflare.com/workers/)

## License

This project is provided under the MIT license. The tldraw SDK is provided under the [tldraw license](https://github.com/tldraw/tldraw/blob/main/LICENSE.md).

# Pictionary Game Documentation

A multiplayer Pictionary game built with tldraw, Cloudflare Workers, and Google Gemini AI.

## Documentation

- [Architecture Overview](./ARCHITECTURE.md) - High-level system design and technology stack
- [tldraw + useSync Setup](./TLDRAW_SYNC.md) - Real-time canvas synchronization
- [Cloudflare Workers](./CLOUDFLARE_WORKERS.md) - Backend infrastructure and Durable Objects
- [Game Mechanics](./GAME_MECHANICS.md) - Game flow, state management, and AI assessment
- [Deployment Guide](./DEPLOYMENT.md) - How to deploy the application

## Quick Start

```bash
# Install dependencies
bun install

# Start local development
bun run dev

# Build for production
bun run build

# Deploy to Cloudflare
bun wrangler deploy
```

## How It Works

1. **Two players join a room** via the lobby
2. **Each player gets their own canvas** that syncs independently
3. **A random word is chosen** and shown to both players
4. **Players draw** the word on their canvas
5. **AI (Gemini) guesses** what's being drawn every 4 seconds
6. **First correct guess wins** the round
7. **After 3 rounds**, final scores are shown

## Key Features

- **Real-time sync** via tldraw's CRDT-based sync protocol
- **Isolated canvases** - each player's drawings sync independently
- **AI-powered judging** - Gemini 2.0 Flash Lite recognizes drawings
- **Serverless architecture** - Cloudflare Workers + Durable Objects
- **Persistent state** - R2 storage for room snapshots

## Architecture Highlights

| Component | Technology |
|-----------|------------|
| Frontend | React 18 + tldraw v4.2.1 |
| Real-time Sync | @tldraw/sync + WebSockets |
| Backend | Cloudflare Workers |
| State Management | Durable Objects |
| Storage | Cloudflare R2 |
| AI | Google Gemini 2.0 Flash Lite |
| Routing | itty-router |

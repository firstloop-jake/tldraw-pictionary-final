# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
bun install          # Install dependencies
bun run dev          # Start local dev server (Vite + Cloudflare Workers) at http://localhost:5173
bun run build        # TypeScript check + Vite production build
bun run preview      # Preview production build locally
bun wrangler deploy  # Deploy to Cloudflare (after build)
```

## Architecture

This is a tldraw multiplayer whiteboard app using Cloudflare Workers, Durable Objects, and R2 for real-time collaboration.

### Client (`client/`)
- **main.tsx**: React Router setup with two routes: `/` (Root) and `/:roomId` (Room)
- **pages/Room.tsx**: Main whiteboard component using `useSync` hook to connect to WebSocket backend
- **multiplayerAssetStore.tsx**: Handles image/video uploads to `/api/uploads/:uploadId`
- **getBookmarkPreview.tsx**: Fetches URL metadata via `/api/unfurl`

### Worker (`worker/`)
- **worker.ts**: itty-router API entrypoint defining routes:
  - `GET /api/connect/:roomId` - WebSocket connection to Durable Object
  - `POST /api/uploads/:uploadId` - Asset upload to R2
  - `GET /api/uploads/:uploadId` - Asset retrieval from R2
  - `GET /api/unfurl` - Bookmark URL metadata extraction
- **TldrawDurableObject.ts**: One instance per room, manages `TLSocketRoom` for sync protocol, persists snapshots to R2 every 10 seconds
- **assetUploads.ts**: R2 storage for images/videos with edge caching

### Key Bindings (wrangler.toml)
- `TLDRAW_DURABLE_OBJECT`: Durable Object for room sync
- `TLDRAW_BUCKET`: R2 bucket for room snapshots and assets

## Adding Custom Shapes

Modify the schema in `worker/TldrawDurableObject.ts`:
```typescript
const schema = createTLSchema({
  shapes: { ...defaultShapeSchemas, myCustomShape: myCustomShapeSchema },
})
```

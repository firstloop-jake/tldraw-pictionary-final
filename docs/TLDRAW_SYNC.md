# tldraw + useSync Setup

This document explains how tldraw's real-time sync is configured for the Pictionary game.

## Core Pattern

Each player gets their own canvas that syncs independently:

```typescript
// client/pages/Room.tsx:74-77
const store = useSync({
  uri: `${window.location.origin}/api/connect/${roomId}/${canvasId}`,
  assets: multiplayerAssetStore,
});
```

**Key insight**: The `canvasId` is the player's `sessionId`, meaning:
- Player 1's drawings sync to `/api/connect/game123/session-abc`
- Player 2's drawings sync to `/api/connect/game123/session-xyz`
- Each endpoint maps to a separate Durable Object instance

## Canvas Configuration

### Locked Camera

Players cannot pan or zoom away from their drawing area:

```typescript
// client/pages/Room.tsx:85-95
const box = new Box(0, 0, 800, 600);
mountedEditor.zoomToBounds(box, { inset: 32 });

mountedEditor.setCameraOptions({
  isLocked: true,
  wheelBehavior: "none",
  panSpeed: 0,
  zoomSpeed: 0,
  zoomSteps: [mountedEditor.getZoomLevel()],
});
```

### Tool Restrictions

Only draw and eraser tools are available:

```typescript
// client/pages/Room.tsx:121-131
overrides={{
  tools: (_editor, tools) => {
    const allowedTools = ['draw', 'eraser'];
    for (const key of Object.keys(tools)) {
      if (!allowedTools.includes(key)) {
        delete tools[key];
      }
    }
    return tools;
  },
}}
```

### Stripped-Down UI

Most tldraw UI components are disabled:

```typescript
// client/pages/Room.tsx:40-61
const playerCanvasComponents: TLUiComponents = {
  ContextMenu: null,
  ActionsMenu: null,
  HelpMenu: null,
  ZoomMenu: null,
  MainMenu: null,
  Minimap: null,
  PageMenu: null,
  NavigationPanel: null,
  KeyboardShortcutsDialog: null,
  QuickActions: null,
  HelperButtons: null,
  DebugPanel: null,
  DebugMenu: null,
  SharePanel: null,
  MenuPanel: null,
  TopPanel: null,
  CursorChatBubble: null,
  RichTextToolbar: null,
  ImageToolbar: null,
  VideoToolbar: null,
};
```

## Dual Canvas Rendering

The game shows two canvases side-by-side:

### Player Canvas (Editable)

```tsx
<PlayerCanvas
  roomId={roomId}
  canvasId={currentPlayer.sessionId}
  editorRef={playerEditorRef}
/>
```

- Full toolbar visible
- Click/draw enabled
- Connected to player's own sync room

### Opponent Canvas (Read-Only)

```tsx
<OpponentCanvas
  roomId={roomId}
  canvasId={opponents[0].sessionId}
/>
```

- `hideUi={true}` - no toolbar
- `pointerEvents: "none"` - no interaction
- Connected to opponent's sync room (view only)

## Focus Management

When multiple tldraw editors exist, focus must be managed explicitly:

```typescript
// client/pages/Room.tsx:24-37
const FocusedEditorContext = createContext<{
  focusedEditor: Editor | null;
  setFocusedEditor: (editor: Editor | null) => void;
}>({ ... });

function blurEditor(editor: Editor) {
  editor.blur({ blurContainer: false });
  editor.selectNone();
}
```

When a canvas receives focus, the other is blurred:

```typescript
// client/pages/Room.tsx:103-109
onFocus={() => {
  if (focusedEditor && focusedEditor !== editor) {
    blurEditor(focusedEditor);
  }
  editor.focus({ focusContainer: false });
  setFocusedEditor(editor);
}}
```

## Server-Side Sync

### TLSocketRoom

The Durable Object uses `TLSocketRoom` from `@tldraw/sync-core`:

```typescript
// worker/TldrawDurableObject.ts:122-150
getRoom() {
  if (!this.roomPromise) {
    this.roomPromise = (async () => {
      // Load from R2 if exists
      const roomFromBucket = await this.r2.get(`rooms/${roomId}`)
      const initialSnapshot = roomFromBucket
        ? await roomFromBucket.json()
        : undefined

      return new TLSocketRoom<TLRecord, void>({
        schema,
        initialSnapshot,
        onDataChange: () => {
          this.schedulePersistToR2()
        },
      })
    })()
  }
  return this.roomPromise
}
```

### WebSocket Connection

```typescript
// worker/TldrawDurableObject.ts:103-120
async handleConnect(request: IRequest) {
  const sessionId = request.query.sessionId as string
  if (!sessionId) return error(400, 'Missing sessionId')

  const { 0: clientWebSocket, 1: serverWebSocket } = new WebSocketPair()
  serverWebSocket.accept()

  const room = await this.getRoom()
  room.handleSocketConnect({ sessionId, socket: serverWebSocket })

  return new Response(null, { status: 101, webSocket: clientWebSocket })
}
```

### Persistence to R2

Room state is saved every 10 seconds (throttled):

```typescript
// worker/TldrawDurableObject.ts:152-160
schedulePersistToR2 = throttle(async () => {
  if (!this.roomPromise || !this.roomId) return
  const room = await this.getRoom()
  const snapshot = JSON.stringify(room.getCurrentSnapshot())
  await this.r2.put(`rooms/${this.roomId}`, snapshot)
}, 10_000)
```

## Schema Configuration

The game uses default tldraw shapes:

```typescript
// worker/TldrawDurableObject.ts:26-29
const schema = createTLSchema({
  shapes: { ...defaultShapeSchemas },
})
```

To add custom shapes, modify this schema:

```typescript
const schema = createTLSchema({
  shapes: {
    ...defaultShapeSchemas,
    myCustomShape: myCustomShapeSchema,
  },
})
```

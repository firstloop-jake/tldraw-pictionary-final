# Dual Canvas Solution for Tldraw Pictionary

## Problem

We needed two tldraw canvas components on the same page:
- **Player canvas**: Where the user draws (interactive)
- **Opponent canvas**: Shows opponent's drawing in real-time (read-only)

Both canvases needed to display the same synced document but with different viewport positions (player sees their bounds, opponent sees opponent's bounds).

## Challenges Encountered

### 1. Separate Stores (TAB_ID Conflict)
Using two separate `useSync()` calls caused `push_result` queue errors because tldraw uses a shared `TAB_ID` constant as the sessionId for WebSocket connections. Two connections with the same sessionId in the same tab conflict.

### 2. Custom SessionId via ClientWebSocketAdapter
Attempted to use `ClientWebSocketAdapter` with custom sessionIds, but React StrictMode's double mount/unmount cycle caused "WebSocket closed before connection established" errors.

### 3. Shared Store Breaking Drawing
When both `<Tldraw>` components share the same store, drawing stopped working entirely. The two Editor instances fight over the shared `instance:instance` record which contains viewport-specific data like `screenBounds`.

### 4. Document-Level Event Listeners (Root Cause)
Tldraw attaches a `pointermove` listener to `document.body` (not the canvas element) in `useCanvasEvents.ts`:

```typescript
// From node_modules/@tldraw/editor/src/lib/hooks/useCanvasEvents.ts
useEffect(() => {
    function onPointerMove(e: PointerEvent) {
        // ...
        editor.dispatch({
            type: 'pointer',
            target: 'canvas',
            name: 'pointer_move',
            ...getPointerInfo(editor, e),
        })
    }

    document.body.addEventListener('pointermove', onPointerMove)
    return () => {
        document.body.removeEventListener('pointermove', onPointerMove)
    }
}, [editor, currentTool])
```

This means BOTH editors receive pointer events regardless of which canvas the mouse is over, causing them to interfere with each other.

## Final Solution: Custom ReadOnlyCanvas Component

The solution is to create a custom `Canvas` component that renders shapes but **does not register the document body event listeners**.

### How It Works

1. **Copy DefaultCanvas without useCanvasEvents**: We created `ReadOnlyCanvas.tsx` which is a copy of tldraw's `DefaultCanvas` but without the `useCanvasEvents()` hook call. This means no `document.body.addEventListener('pointermove', ...)` is registered.

2. **Use Component Override**: Tldraw's `components` prop allows replacing internal components. We replace `Canvas` with our `ReadOnlyCanvas` for the opponent view:

```typescript
const opponentCanvasComponents = {
    Canvas: ReadOnlyCanvas,
};

<Tldraw
    store={store}
    components={opponentCanvasComponents}
    // ...
/>
```

3. **Single Shared Store**: Both canvases use the same `useSync()` store, so they see the same shapes.

### Key Files

#### `client/components/ReadOnlyCanvas.tsx`
A simplified copy of tldraw's DefaultCanvas that:
- Renders shapes using the same Shape component pattern
- Positions layers based on camera position
- Does NOT call `useCanvasEvents()` - no document.body listeners
- Has no pointer event handlers on the canvas div

```typescript
// Main difference from DefaultCanvas:
// NO useCanvasEvents() here - this is the key difference from DefaultCanvas
// This means no document.body pointermove listener will be registered

const shapeSvgDefs = useValue(/* ... */);
const renderingShapes = useValue("rendering shapes", () => editor.getRenderingShapes(), [editor]);

return (
    <div
        ref={rCanvas}
        className={classNames("tl-canvas", className)}
        // No {...events} spread - completely passive
    >
        {/* ... shape rendering ... */}
    </div>
);
```

#### `client/pages/Room.tsx`

```typescript
import { ReadOnlyCanvas } from "../components/ReadOnlyCanvas";

// Components config for opponent canvas
const opponentCanvasComponents = {
    Canvas: ReadOnlyCanvas,
};

function OpponentCanvas(props: { store: ReturnType<typeof useSync>; bounds: CanvasBounds }) {
    const { store, bounds } = props;

    const handleMount = useCallback((editor: Editor) => {
        // Zoom to opponent's bounds and lock camera
        const box = new Box(bounds.x, bounds.y, bounds.w, bounds.h);
        editor.zoomToBounds(box, { inset: 32 });

        editor.setCameraOptions({
            isLocked: true,
            wheelBehavior: "none",
            panSpeed: 0,
            zoomSpeed: 0,
            zoomSteps: [editor.getZoomLevel()],
        });

        editor.updateInstanceState({ isReadonly: true });
    }, [bounds]);

    return (
        <div tabIndex={-1} style={{ width: "100%", height: "100%", pointerEvents: "none" }}>
            <Tldraw
                store={store}
                onMount={handleMount}
                autoFocus={false}
                hideUi={true}
                components={opponentCanvasComponents}  // <-- Uses ReadOnlyCanvas
            />
        </div>
    );
}
```

## Why This Works

1. **No Event Listener Conflict**: The opponent canvas doesn't register any document-level event listeners, so only the player's canvas processes pointer events.

2. **Shared Store**: Both canvases read from the same synced store, so shapes drawn on one appear on the other.

3. **Separate Viewports**: Each editor has its own camera position, so they can show different areas of the canvas.

4. **Render Order Independent**: Unlike previous approaches that required specific render order, this solution works regardless of which canvas renders first.

## Failed Approaches (Don't Retry These)

1. **Dual `useSync()` calls** - TAB_ID conflict errors
2. **ClientWebSocketAdapter with custom sessionId** - WebSocket lifecycle issues with React StrictMode
3. **Shared store without custom Canvas** - Drawing breaks entirely
4. **`editor.dispatch = () => editor` override** - Only worked with specific render order
5. **CSS `pointerEvents: 'none'`** - Doesn't prevent document.body listener
6. **`editor.blur()` on opponent** - Still receives pointermove events
7. **sideEffects handlers on instance record** - Broke player tools (shared record)

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│                         Room.tsx                            │
│                                                             │
│  useSync() ─────────────────┐                               │
│      │                      │                               │
│      ▼                      ▼                               │
│  ┌─────────────┐    ┌─────────────────┐                     │
│  │PlayerCanvas │    │  OpponentCanvas │                     │
│  │             │    │                 │                     │
│  │ <Tldraw     │    │ <Tldraw         │                     │
│  │   store={}  │    │   store={}      │                     │
│  │   ...       │    │   components={  │                     │
│  │ />          │    │     Canvas:     │                     │
│  │             │    │     ReadOnly... │                     │
│  │ Uses        │    │   }             │                     │
│  │ DefaultCanvas│   │ />              │                     │
│  │ (with events)│   │                 │                     │
│  └─────────────┘    │ Uses            │                     │
│        │            │ ReadOnlyCanvas  │                     │
│        │            │ (NO events)     │                     │
│        │            └─────────────────┘                     │
│        │                                                    │
│        ▼                                                    │
│  document.body.addEventListener('pointermove', ...)         │
│  (Only ONE listener from player canvas)                     │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

## Canvas Layout

Players are positioned side-by-side with bounds defined in `worker/gameTypes.ts`:

```typescript
CANVAS_CONFIG = {
    playerAreaWidth: 600,
    playerAreaHeight: 500,
    gapBetweenPlayers: 40,
    startX: 0,
    startY: 0,
}

// Player 0: { x: 0, y: 0, w: 600, h: 500 }
// Player 1: { x: 640, y: 0, w: 600, h: 500 }
```

Each canvas zooms to show only their player's bounds using `editor.zoomToBounds()`.

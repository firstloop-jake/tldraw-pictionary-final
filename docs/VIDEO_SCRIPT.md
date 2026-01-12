# Full Video Script: Building Multiplayer Pictionary with tldraw

**Target Length:** ~9 minutes
**Audience:** Developers new to tldraw
**Format:** Demo + live code walkthrough

---


## INTRO (0:00 - 0:30)

**[SCREEN: Game in action - two browsers, players drawing, AI guessing live]**

> "I built a real-time multiplayer Pictionary game where an AI watches you draw and tries to guess what it is - and the whole thing runs on the edge with zero servers."

> "Two players, two canvases, one AI judge. Every few seconds, Gemini looks at your drawing and makes a guess. First one to make the AI say the right word wins."

**[SCREEN: Show a round completing - AI guesses correctly, winner announced]**

> "The crazy part? The entire frontend is under 500 lines of code. And that's because of one library that does all the heavy lifting - tldraw."

> "Let me show you how this works."

---

## PART 1: tldraw Setup (0:45 - 3:30)

**[SCREEN: tldraw.dev homepage briefly]**

> "tldraw is an open-source infinite canvas library for React. You've probably seen it - it powers whiteboards, diagramming tools, collaborative drawing apps. Out of the box you get drawing, shapes, selection, undo/redo - everything you'd expect."

> "But here's what makes it perfect for this project: one hook called `useSync` that gives you real-time multiplayer for free."

**[SCREEN: Open VS Code, `client/pages/Room.tsx`, highlight lines 74-77]**

> "Look at this. This is the entire multiplayer setup:"

```typescript
const store = useSync({
  uri: `${window.location.origin}/api/connect/${roomId}/${canvasId}`,
  assets: multiplayerAssetStore,
});
```

> "You call `useSync`, point it at your backend, and you're done. It returns a store that syncs over WebSocket using CRDTs. Two people can draw on the same canvas and everything just works - no conflict resolution code, no operational transforms, nothing."

> "Now here's the interesting design decision. See how the URL has both `roomId` AND `canvasId`? In our game, each player gets their own canvas. Player one's drawings go to one sync endpoint, player two's go to another. They're completely isolated."

**[SCREEN: Show the two canvas panels in the game UI]**

> "So you're watching your opponent draw in real-time, but you can't mess with their canvas. Perfect for a competitive game."

**[SCREEN: Scroll to `playerCanvasComponents`, lines 40-61]**

> "Now tldraw gives you a full-featured editor by default - menus, toolbars, minimaps, keyboard shortcuts. For a game, we want to strip all that out."

```typescript
const playerCanvasComponents: TLUiComponents = {
  ContextMenu: null,
  ActionsMenu: null,
  MainMenu: null,
  Minimap: null,
  NavigationPanel: null,
  // ... everything set to null
};
```

> "We just null out every component we don't need. Clean canvas, no distractions."

**[SCREEN: Scroll to tool overrides, lines 121-131]**

> "Same thing with tools. Pictionary is drawing only - no shapes, no text, no sticky notes. Just a pen and an eraser:"

```typescript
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

**[SCREEN: Show camera options, lines 89-95]**

> "One more thing. tldraw has an infinite canvas - you can pan and zoom forever. But for our game, we want a fixed drawing area. So we lock the camera:"

```typescript
mountedEditor.setCameraOptions({
  isLocked: true,
  wheelBehavior: "none",
  panSpeed: 0,
  zoomSpeed: 0,
});
```

> "Now players can't scroll away from their 800 by 600 drawing box. They're focused on one thing: drawing that word."

---

## PART 2: Cloudflare Architecture (3:30 - 6:30)

**[SCREEN: Draw or show architecture diagram]**

> "Okay, let's talk about the backend. This is where it gets interesting."

> "We have two separate WebSocket connections per player. The first one is tldraw's sync - that handles all the drawing data. CRDTs, conflict resolution, the whole sync protocol. We don't touch any of that, it just works."

> "The second WebSocket is our custom game channel. This handles everything else - game state, player scores, which word you're drawing, and the AI guesses. We built this ourselves."

```
Client
├── useSync() ────► WebSocket 1: Canvas sync (tldraw handles this)
└── useGame() ────► WebSocket 2: Game state (we handle this)
```

> "Why two channels? Because we don't want to fight tldraw. Their sync protocol is optimized for document collaboration. Our game logic is different - phases, rounds, winners. Keeping them separate means each system does what it's good at."

**[SCREEN: Open `worker/worker.ts`]**

> "Now all of this runs on Cloudflare Workers with Durable Objects. If you haven't used Durable Objects before, think of them as tiny stateful servers that live at the edge."

**[SCREEN: Highlight routing code, lines 18-24]**

```typescript
.get('/api/connect/:roomId/:canvasId', (request, env) => {
  const canvasRoomId = `${request.params.roomId}-canvas-${request.params.canvasId}`
  const id = env.TLDRAW_DURABLE_OBJECT.idFromName(canvasRoomId)
  const room = env.TLDRAW_DURABLE_OBJECT.get(id)
  return room.fetch(request.url, ...)
})
```

> "See what's happening here? Each unique room-plus-canvas combination gets its own Durable Object instance. Player one's canvas - that's one DO. Player two's canvas - different DO. The game state for the room - that's another DO."

> "They all run independently at the edge, closest to your users. No central server, no database to poll. The state lives right there in the Durable Object."

**[SCREEN: Open `worker/TldrawDurableObject.ts`, scroll through]**

> "Inside the Durable Object, we're doing three main things."

**[SCREEN: Highlight TLSocketRoom, around line 138]**

> "First, we create a `TLSocketRoom` from tldraw's sync-core package. This handles the actual sync protocol - all the CRDT magic happens here."

**[SCREEN: Highlight game state persistence, around line 166]**

> "Second, we persist game state to Durable Object storage. Players, scores, current word, what phase we're in. This survives even if the DO hibernates."

**[SCREEN: Highlight alarm, around line 494]**

> "Third - and this is cool - we use Cloudflare's alarm API for scheduled tasks. Every four seconds during a round, an alarm fires and triggers the AI assessment. No external cron service, no polling. Just set an alarm, it fires, you reschedule it."

**[SCREEN: Show R2 persistence, around line 153]**

```typescript
schedulePersistToR2 = throttle(async () => {
  const snapshot = JSON.stringify(room.getCurrentSnapshot())
  await this.r2.put(`rooms/${this.roomId}`, snapshot)
}, 10_000)
```

> "Canvas snapshots also get saved to R2 every ten seconds. So the full drawing state persists across DO hibernation. Player refreshes the page? Canvas is still there."

> "This is the serverless dream. No servers to manage, automatic scaling, state distributed across the edge. You pay for what you use."

---

## PART 3: The AI Loop (6:30 - 8:00)

**[SCREEN: Back to game demo, show AI guesses updating]**

> "Alright, the fun part. How does the AI actually see what you're drawing?"

**[SCREEN: Open `Room.tsx`, scroll to screenshot effect, around line 208]**

> "Every five seconds during the playing phase, we capture the canvas. tldraw gives us this nice method called `getSvgElement` - it exports your drawing as SVG."

> "We take that SVG, draw it onto an HTML canvas element, convert it to PNG, base64 encode it, and ship it over the game WebSocket to the server."

```typescript
const svgElement = await editor.getSvgElement([...shapeIds], {
  background: true,
  padding: 16,
});
// ... convert SVG to PNG via Canvas API
const base64 = canvas.toDataURL("image/png").split(",")[1];
submitScreenshot({ imageBase64: base64 });
```

> "The server stores the latest screenshot from each player. Then when the assessment alarm fires..."

**[SCREEN: Open `worker/aiAssessment.ts`]**

> "...we call Gemini. Specifically Gemini 2.0 Flash Lite - it's fast and cheap, perfect for real-time guessing."

```typescript
const { object } = await generateObject({
  model: google('gemini-2.0-flash-lite'),
  schema: guessSchema,
  messages: [{
    role: 'user',
    content: [
      { type: 'text', text: SYSTEM_PROMPT },
      { type: 'image', image: imageBase64 },
    ],
  }],
});
```

> "We're using Vercel's AI SDK with structured output. The model returns a guess and a confidence score. If the guess matches the target word - even partial matches like 'plane' matching 'airplane' - that player wins the round."

> "The guess gets broadcast to all players instantly, so you see what the AI is thinking in real-time. It's weirdly fun to watch it go from 'scribble' to 'circle' to 'sun' to 'sunflower' as you draw."

---

## OUTRO (8:00 - 9:00)

**[SCREEN: Game demo or architecture diagram]**

> "So that's the whole system. Let's recap:"

> "tldraw's `useSync` hook gives us real-time multiplayer with one line of code. We customize the editor by nulling out components and restricting tools."

> "On the backend, Cloudflare Durable Objects give us stateful edge compute. We run two WebSocket channels - one for canvas sync that tldraw handles, one for game logic that we control."

> "Durable Object alarms handle the AI polling loop. Gemini looks at your drawing every few seconds and makes a guess. First correct guess wins."

> "All serverless, all at the edge, scales to zero when nobody's playing."

**[SCREEN: GitHub repo or link]**

> "The code is open source - link in the description. If you want me to go deeper on any of this - tldraw customization, Durable Objects patterns, building with Gemini - drop a comment and let me know."

> "Thanks for watching. Go draw something."

---

## REFERENCE: Key Files & Line Numbers

| Section | File | Lines |
|---------|------|-------|
| useSync setup | `client/pages/Room.tsx` | 74-77 |
| UI components | `client/pages/Room.tsx` | 40-61 |
| Tool overrides | `client/pages/Room.tsx` | 121-131 |
| Camera lock | `client/pages/Room.tsx` | 89-95 |
| DO routing | `worker/worker.ts` | 18-24 |
| TLSocketRoom | `worker/TldrawDurableObject.ts` | ~138 |
| Game persistence | `worker/TldrawDurableObject.ts` | ~166 |
| Alarm handler | `worker/TldrawDurableObject.ts` | ~494 |
| R2 persistence | `worker/TldrawDurableObject.ts` | ~153 |
| Screenshot capture | `client/pages/Room.tsx` | ~208 |
| Gemini call | `worker/aiAssessment.ts` | 50-68 |

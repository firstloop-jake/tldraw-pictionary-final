import { useSync } from "@tldraw/sync";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Box, Editor, Tldraw, TLUiComponents } from "tldraw";
import { GameHeader } from "../game/GameHeader";
import { GameOverOverlay } from "../game/GameOverOverlay";
import { Lobby } from "../game/Lobby";
import { RoundEndOverlay } from "../game/RoundEndOverlay";
import { useGame } from "../game/useGame";
import { getLocalStorageItem, setLocalStorageItem } from "../localStorage";
import { multiplayerAssetStore } from "../multiplayerAssetStore";

// Generate or retrieve a persistent session ID
function getSessionId(): string {
    const key = "pictionary-session-id";
    let sessionId = getLocalStorageItem(key);
    if (!sessionId) {
        sessionId = `session-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        setLocalStorageItem(key, sessionId);
    }
    return sessionId;
}

// Focus context for managing multiple editors
const FocusedEditorContext = createContext<{
    focusedEditor: Editor | null;
    setFocusedEditor: (editor: Editor | null) => void;
}>({
    focusedEditor: null,
    setFocusedEditor: () => {},
});

// Helper to properly blur an editor
function blurEditor(editor: Editor) {
    editor.blur({ blurContainer: false });
    editor.selectNone();
}

// Simplified UI components - only keep toolbar and style panel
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

// Player's canvas component - connects to their own canvas with write access
function PlayerCanvas(props: {
    roomId: string;
    canvasId: string;
    editorRef: React.MutableRefObject<Editor | null>;
}) {
    const { roomId, canvasId, editorRef } = props;
    const { focusedEditor, setFocusedEditor } = useContext(FocusedEditorContext);
    const [editor, setEditor] = useState<Editor | null>(null);

    // Each player's canvas is a separate sync room
    const store = useSync({
        uri: `${window.location.origin}/api/connect/${roomId}/${canvasId}`,
        assets: multiplayerAssetStore,
    });

    const handleMount = useCallback(
        (mountedEditor: Editor) => {
            editorRef.current = mountedEditor;
            setEditor(mountedEditor);

            // Zoom to fit the drawing area (centered at origin)
            const box = new Box(0, 0, 800, 600);
            mountedEditor.zoomToBounds(box, { inset: 32 });

            // Lock camera so player can't pan/zoom away
            mountedEditor.setCameraOptions({
                isLocked: true,
                wheelBehavior: "none",
                panSpeed: 0,
                zoomSpeed: 0,
                zoomSteps: [mountedEditor.getZoomLevel()],
            });

            // Auto-select the draw tool
            mountedEditor.setCurrentTool("draw");
        },
        [editorRef]
    );

    return (
        <div
            tabIndex={-1}
            onFocus={() => {
                if (!editor) return;
                if (focusedEditor && focusedEditor !== editor) {
                    blurEditor(focusedEditor);
                }
                editor.focus({ focusContainer: false });
                setFocusedEditor(editor);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            style={{ width: "100%", height: "100%" }}
        >
            <Tldraw
                store={store}
                onMount={handleMount}
                autoFocus={false}
                licenseKey={import.meta.env.VITE_TLDRAW_LICENSE_KEY}
                components={playerCanvasComponents}
                overrides={{
                    tools: (_editor, tools) => {
                        // Keep only draw and eraser tools
                        const allowedTools = ['draw', 'eraser'];
                        const toolKeys = Object.keys(tools);
                        for (const key of toolKeys) {
                            if (!allowedTools.includes(key)) {
                                delete tools[key];
                            }
                        }
                        return tools;
                    },
                }}
            />
        </div>
    );
}

// Opponent's canvas component - connects to opponent's canvas as read-only viewer
function OpponentCanvas(props: {
    roomId: string;
    canvasId: string;
}) {
    const { roomId, canvasId } = props;

    // Connect to opponent's canvas (separate sync room)
    const store = useSync({
        uri: `${window.location.origin}/api/connect/${roomId}/${canvasId}`,
        assets: multiplayerAssetStore,
    });

    const handleMount = useCallback((mountedEditor: Editor) => {
        // Zoom to fit the same drawing area as player
        const box = new Box(0, 0, 800, 600);
        mountedEditor.zoomToBounds(box, { inset: 32 });

        // Lock camera
        mountedEditor.setCameraOptions({
            isLocked: true,
            wheelBehavior: "none",
            panSpeed: 0,
            zoomSpeed: 0,
            zoomSteps: [mountedEditor.getZoomLevel()],
        });
    }, []);

    return (
        <div tabIndex={-1} style={{ width: "100%", height: "100%", pointerEvents: "none" }}>
            <Tldraw
                store={store}
                onMount={handleMount}
                autoFocus={false}
                hideUi={true}
                licenseKey={import.meta.env.VITE_TLDRAW_LICENSE_KEY}
            />
        </div>
    );
}

export function Room() {
    const { roomId } = useParams<{ roomId: string }>();
    const [searchParams] = useSearchParams();
    const nameFromUrl = searchParams.get("name");
    const sessionId = useMemo(() => getSessionId(), []);
    const playerEditorRef = useRef<Editor | null>(null);
    const hasAutoJoined = useRef(false);

    // Focus management state
    const [focusedEditor, setFocusedEditor] = useState<Editor | null>(null);

    // Reference to submitFinalScreenshot - we'll set it after useGame is called
    const submitFinalScreenshotRef = useRef<((params: { roundNumber: number; imageBase64: string }) => void) | null>(null);

    // Clear all shapes from the canvas
    const handleClearCanvas = useCallback(() => {
        console.log("[Room] handleClearCanvas called");
        const editor = playerEditorRef.current;
        if (!editor) {
            console.log("[Room] No editor ref, cannot clear canvas");
            return;
        }

        const allShapeIds = editor.getCurrentPageShapeIds();
        console.log(`[Room] Clearing ${allShapeIds.size} shapes from canvas`);
        if (allShapeIds.size > 0) {
            editor.deleteShapes([...allShapeIds]);
        }
    }, []);

    // Capture final screenshot when round ends
    const handleRoundEnd = useCallback(async (roundNumber: number) => {
        console.log("[Room] handleRoundEnd called for round:", roundNumber);
        const editor = playerEditorRef.current;
        if (!editor) {
            console.log("[FinalScreenshot] No editor available");
            return;
        }

        const shapeIds = editor.getCurrentPageShapeIds();
        if (shapeIds.size === 0) {
            console.log("[FinalScreenshot] No shapes on canvas, skipping capture");
            return;
        }

        try {
            // Use tldraw's built-in toImage method
            const { blob } = await editor.toImage([...shapeIds], {
                format: "png",
                background: true,
                padding: 16,
            });

            // Convert blob to base64
            const reader = new FileReader();
            reader.readAsDataURL(blob);
            reader.onloadend = () => {
                const base64 = (reader.result as string).split(",")[1];
                console.log("[FinalScreenshot] Captured final PNG for round", roundNumber, "size:", base64.length, "chars");
                submitFinalScreenshotRef.current?.({ roundNumber, imageBase64: base64 });
            };
        } catch (err) {
            console.error("[FinalScreenshot] Error capturing canvas:", err);
        }
    }, []);

    const { gameState, currentPlayer, joinGame, startGame, resetGame, clearPlayers, nextRound, submitScreenshot, submitFinalScreenshot } = useGame({
        roomId: roomId ?? "",
        sessionId,
        onClearCanvas: handleClearCanvas,
        onRoundEnd: handleRoundEnd,
    });

    // Update the ref so handleRoundEnd can access submitFinalScreenshot
    submitFinalScreenshotRef.current = submitFinalScreenshot;

    // Capture and submit canvas screenshot every 5 seconds during playing phase
    useEffect(() => {
        if (gameState?.phase !== "playing") return;

        const captureAndSubmit = async () => {
            const editor = playerEditorRef.current;
            if (!editor) {
                console.log("[Screenshot] No editor available");
                return;
            }

            const shapeIds = editor.getCurrentPageShapeIds();
            if (shapeIds.size === 0) {
                console.log("[Screenshot] No shapes on canvas, skipping capture");
                return;
            }

            try {
                // Use tldraw's built-in toImage method
                const { blob } = await editor.toImage([...shapeIds], {
                    format: "png",
                    background: true,
                    padding: 16,
                });

                // Convert blob to base64
                const reader = new FileReader();
                reader.readAsDataURL(blob);
                reader.onloadend = () => {
                    const base64 = (reader.result as string).split(",")[1];
                    console.log("[Screenshot] Captured PNG, size:", base64.length, "chars");
                    submitScreenshot({ imageBase64: base64 });
                };
            } catch (err) {
                console.error("[Screenshot] Error capturing canvas:", err);
            }
        };

        // Initial capture after a short delay
        const initialTimeout = setTimeout(captureAndSubmit, 1000);

        // Capture every 5 seconds
        const interval = setInterval(captureAndSubmit, 5000);

        return () => {
            clearTimeout(initialTimeout);
            clearInterval(interval);
        };
    }, [gameState?.phase, submitScreenshot]);

    // Auto-join if name is in URL and not already joined
    useEffect(() => {
        if (nameFromUrl && !currentPlayer && !hasAutoJoined.current && gameState) {
            hasAutoJoined.current = true;
            console.log("[Room] Auto-joining with name:", nameFromUrl);
            joinGame({ name: nameFromUrl }).catch((err) => {
                console.error("[Room] Auto-join failed:", err);
                hasAutoJoined.current = false; // Allow retry
            });
        }
    }, [nameFromUrl, currentPlayer, gameState, joinGame]);

    // Get opponent player(s)
    const opponents = useMemo(() => {
        if (!gameState) return [];
        return Object.values(gameState.players).filter((p) => p.sessionId !== sessionId);
    }, [gameState, sessionId]);

    // Debug logging
    useEffect(() => {
        console.log("[Room] State:", {
            nameFromUrl,
            sessionId,
            currentPlayer: currentPlayer?.name,
            currentPlayerCanvasId: currentPlayer?.sessionId,
            opponentCanvasId: opponents[0]?.sessionId,
            gamePhase: gameState?.phase,
            playerCount: gameState ? Object.keys(gameState.players).length : 0,
        });
    }, [nameFromUrl, sessionId, currentPlayer, opponents, gameState]);

    // Show lobby join screen if no game state or not yet joined
    if (!gameState || (!currentPlayer && gameState.phase === "lobby")) {
        return (
            <Lobby
                gameState={
                    gameState ?? {
                        phase: "lobby",
                        players: {},
                        currentWord: null,
                        roundNumber: 0,
                        totalRounds: 3,
                        roundStartTime: null,
                        roundDurationMs: 60000,
                        assessmentResults: {},
                        latestGuesses: {},
                        winnerSessionId: null,
                        roundResults: [],
                    }
                }
                currentPlayer={currentPlayer}
                onJoin={joinGame}
                onStart={startGame}
                onClearPlayers={clearPlayers}
                roomId={roomId ?? ""}
            />
        );
    }

    // Game is in progress but player hasn't joined - show join screen overlay
    if (!currentPlayer) {
        return (
            <div className="late-join-screen">
                <div className="late-join-card">
                    <h2>Game in Progress</h2>
                    <p>Enter your name to join:</p>
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            const form = e.target as HTMLFormElement;
                            const input = form.elements.namedItem("name") as HTMLInputElement;
                            if (input.value.trim()) {
                                joinGame({ name: input.value.trim() });
                            }
                        }}
                    >
                        <input
                            type="text"
                            name="name"
                            placeholder="Your name"
                            autoFocus
                            required
                            minLength={1}
                            maxLength={20}
                        />
                        <button type="submit">Join Game</button>
                    </form>
                </div>
            </div>
        );
    }

    return (
        <FocusedEditorContext.Provider value={{ focusedEditor, setFocusedEditor }}>
            <div
                className="RoomWrapper"
                onPointerDown={() => {
                    if (!focusedEditor) return;
                    blurEditor(focusedEditor);
                    setFocusedEditor(null);
                }}
            >
                <GameHeader
                    gameState={gameState}
                    onResetRoom={resetGame}
                    onStartGame={startGame}
                />

                <div className="game-canvas-container">
                    {/* Player's canvas - left side */}
                    <div className="game-canvas-panel">
                        <div className="game-canvas-label">
                            P{(currentPlayer?.playerIndex ?? 0) + 1}: You
                            {currentPlayer?.name ? ` (${currentPlayer.name})` : ""}
                        </div>
                        <div className="game-canvas">
                            {currentPlayer && roomId && (
                                <PlayerCanvas
                                    roomId={roomId}
                                    canvasId={currentPlayer.sessionId}
                                    editorRef={playerEditorRef}
                                />
                            )}
                            {/* AI Guess overlay for player's canvas */}
                            <div className="canvas-guess-overlay">
                                {gameState.phase === "lobby" ? (
                                    <div className="canvas-guess canvas-guess-preview">
                                        <span className="canvas-guess-preview-text">AI Guesses Will Appear Here</span>
                                    </div>
                                ) : gameState.phase === "playing" && currentPlayer ? (
                                    <div
                                        key={gameState.latestGuesses?.[currentPlayer.sessionId]?.guess ?? "thinking"}
                                        className={`canvas-guess canvas-guess-animate ${gameState.latestGuesses?.[currentPlayer.sessionId]?.isCorrect ? "canvas-guess-correct" : ""}`}
                                    >
                                        <span className="canvas-guess-label">AI Guess</span>
                                        <span className="canvas-guess-word">
                                            {gameState.latestGuesses?.[currentPlayer.sessionId]?.guess ?? "thinking..."}
                                        </span>
                                    </div>
                                ) : null}
                            </div>
                        </div>
                    </div>

                    {/* Opponent's canvas - right side */}
                    <div className="game-canvas-panel game-canvas-panel-opponent">
                        <div className="game-canvas-label">
                            {opponents[0]
                                ? `P${opponents[0].playerIndex + 1}: ${opponents[0].name}`
                                : "Waiting for opponent..."}
                        </div>
                        <div className="game-canvas">
                            {opponents[0] && roomId && (
                                <OpponentCanvas
                                    roomId={roomId}
                                    canvasId={opponents[0].sessionId}
                                />
                            )}
                            {/* AI Guess overlay for opponent's canvas */}
                            <div className="canvas-guess-overlay">
                                {gameState.phase === "lobby" ? (
                                    <div className="canvas-guess canvas-guess-preview canvas-guess-opponent">
                                        <span className="canvas-guess-preview-text">AI Guesses Will Appear Here</span>
                                    </div>
                                ) : gameState.phase === "playing" && opponents[0] ? (
                                    <div
                                        key={gameState.latestGuesses?.[opponents[0].sessionId]?.guess ?? "thinking"}
                                        className={`canvas-guess canvas-guess-opponent canvas-guess-animate ${gameState.latestGuesses?.[opponents[0].sessionId]?.isCorrect ? "canvas-guess-correct" : ""}`}
                                    >
                                        <span className="canvas-guess-label">AI Guess</span>
                                        <span className="canvas-guess-word">
                                            {gameState.latestGuesses?.[opponents[0].sessionId]?.guess ?? "thinking..."}
                                        </span>
                                    </div>
                                ) : null}
                            </div>
                        </div>
                    </div>
                </div>

                {gameState.phase === "round_end" && <RoundEndOverlay gameState={gameState} onNextRound={nextRound} />}

                {gameState.phase === "game_over" && <GameOverOverlay gameState={gameState} onPlayAgain={resetGame} />}
            </div>
        </FocusedEditorContext.Provider>
    );
}

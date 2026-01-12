import { generateObject } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { z } from "zod";
import type { GuessResult } from "./gameTypes";

// Schema for AI guess response
const guessSchema = z.object({
    guess: z.string().describe("Your single-word guess of what is being drawn"),
    confidence: z.number().min(0).max(100).describe("How confident you are in this guess, 0-100"),
});

export type GuessResponse = z.infer<typeof guessSchema>;

// System prompt for the AI
const SYSTEM_PROMPT = `You are playing Pictionary. Look at this drawing and guess what object or thing is being drawn.
Give your best single-word guess. Be specific - if you see an animal, say which animal.
Only respond with common English nouns.
If the canvas appears empty or you can't identify anything, guess "unknown" with low confidence.`;

interface AssessDrawingParams {
    imageBase64: string;
    apiKey: string;
}

interface AssessDrawingResult {
    guess: string;
    confidence: number;
    error?: string;
}

/**
 * Assess a drawing using Gemini Flash Lite and return a guess
 */
export async function assessDrawing(params: AssessDrawingParams): Promise<AssessDrawingResult> {
    const { imageBase64, apiKey } = params;

    console.log("[AI Assessment] Starting assessment, image size:", imageBase64.length, "chars");

    try {
        const google = createGoogleGenerativeAI({
            apiKey,
        });

        const { object } = await generateObject({
            model: google("gemini-2.5-flash-lite"),
            schema: guessSchema,
            messages: [
                {
                    role: "user",
                    content: [
                        {
                            type: "text",
                            text: SYSTEM_PROMPT,
                        },
                        {
                            type: "image",
                            image: imageBase64,
                        },
                    ],
                },
            ],
        });

        console.log("[AI Assessment] Got response:", object);

        return {
            guess: object.guess.toLowerCase().trim(),
            confidence: object.confidence,
        };
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error";
        console.error("[AI Assessment] Error:", errorMessage);
        return {
            guess: "unknown",
            confidence: 0,
            error: errorMessage,
        };
    }
}

/**
 * Check if a guess matches the target word
 * Uses case-insensitive comparison and handles some common variations
 */
export function checkGuessMatch(params: { guess: string; targetWord: string }): boolean {
    const { guess, targetWord } = params;
    const normalizedGuess = guess.toLowerCase().trim();
    const normalizedTarget = targetWord.toLowerCase().trim();

    // Exact match
    if (normalizedGuess === normalizedTarget) {
        return true;
    }

    // Check if guess contains the target word or vice versa
    // This handles cases like "airplane" vs "plane"
    if (normalizedGuess.includes(normalizedTarget) || normalizedTarget.includes(normalizedGuess)) {
        return true;
    }

    return false;
}

/**
 * Create a GuessResult object from an assessment
 */
export function createGuessResult(params: { guess: string; confidence: number; targetWord: string }): GuessResult {
    const { guess, confidence, targetWord } = params;

    return {
        guess,
        confidence,
        timestamp: Date.now(),
        isCorrect: checkGuessMatch({ guess, targetWord }),
    };
}

import { Editor, TLShape } from 'tldraw'
import { CanvasBounds } from './types'

interface UseCanvasBoundsOptions {
	editor: Editor
	bounds: CanvasBounds | null
	enabled: boolean
}

// Clamp a value between min and max
function clamp(value: number, min: number, max: number): number {
	return Math.min(Math.max(value, min), max)
}

// Set up side effects to constrain shapes to player's bounds
export function setupBoundsEnforcement(options: UseCanvasBoundsOptions): () => void {
	const { editor, bounds, enabled } = options

	if (!enabled || !bounds) {
		return () => {}
	}

	// Register side effect for shape creation
	const removeBeforeCreate = editor.sideEffects.registerBeforeCreateHandler(
		'shape',
		(shape) => {
			return constrainShapeToBounds(shape, bounds)
		}
	)

	// Register side effect for shape changes
	const removeBeforeChange = editor.sideEffects.registerBeforeChangeHandler(
		'shape',
		(_prev, next) => {
			return constrainShapeToBounds(next, bounds)
		}
	)

	// Return cleanup function
	return () => {
		removeBeforeCreate()
		removeBeforeChange()
	}
}

// Constrain a shape's position to stay within bounds
function constrainShapeToBounds<T extends TLShape>(shape: T, bounds: CanvasBounds): T {
	// Get the shape's current position
	const x = shape.x
	const y = shape.y

	// Clamp position to bounds
	// We allow the shape to be positioned anywhere within the bounds
	// The shape might extend outside, but its anchor point must be inside
	const clampedX = clamp(x, bounds.x, bounds.x + bounds.w)
	const clampedY = clamp(y, bounds.y, bounds.y + bounds.h)

	console.log('[BoundsEnforcement] Shape position:', { original: { x, y }, clamped: { x: clampedX, y: clampedY }, bounds })

	// If position hasn't changed, return original shape
	if (x === clampedX && y === clampedY) {
		return shape
	}

	// Return shape with clamped position
	return {
		...shape,
		x: clampedX,
		y: clampedY,
	}
}


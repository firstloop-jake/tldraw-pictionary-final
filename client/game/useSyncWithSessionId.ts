import {
	TLPersistentClientSocket,
	TLSocketStatusChangeEvent,
} from '@tldraw/sync-core'
import { useSync } from '@tldraw/sync'
import { TLAssetStore } from 'tldraw'

/**
 * Simple WebSocket adapter that allows specifying a custom sessionId.
 * Implements the TLPersistentClientSocket interface.
 */
class CustomSessionWebSocketAdapter implements TLPersistentClientSocket {
	private ws: WebSocket | null = null
	private uri: string
	private messageListeners = new Set<(msg: object) => void>()
	private statusListeners = new Set<(event: TLSocketStatusChangeEvent) => void>()
	private _connectionStatus: 'online' | 'offline' | 'error' = 'offline'
	private reconnectTimeout: ReturnType<typeof setTimeout> | null = null
	private isDisposed = false

	constructor(uri: string) {
		this.uri = uri
		this.connect()
	}

	get connectionStatus() {
		return this._connectionStatus
	}

	private connect() {
		if (this.isDisposed) return

		try {
			this.ws = new WebSocket(this.uri.replace(/^http/, 'ws'))

			this.ws.onopen = () => {
				this._connectionStatus = 'online'
				this.statusListeners.forEach((cb) => cb({ status: 'online' }))
			}

			this.ws.onclose = () => {
				if (this.isDisposed) return
				this._connectionStatus = 'offline'
				this.statusListeners.forEach((cb) => cb({ status: 'offline' }))
				// Try to reconnect after a delay
				this.reconnectTimeout = setTimeout(() => this.connect(), 1000)
			}

			this.ws.onerror = () => {
				if (this.isDisposed) return
				this._connectionStatus = 'error'
				this.statusListeners.forEach((cb) => cb({ status: 'error', reason: 'WebSocket error' }))
			}

			this.ws.onmessage = (event) => {
				try {
					const data = JSON.parse(event.data)
					this.messageListeners.forEach((cb) => cb(data))
				} catch (e) {
					console.error('Failed to parse WebSocket message:', e)
				}
			}
		} catch (e) {
			console.error('Failed to create WebSocket:', e)
			this._connectionStatus = 'error'
		}
	}

	sendMessage(msg: object) {
		if (this.ws && this.ws.readyState === WebSocket.OPEN) {
			this.ws.send(JSON.stringify(msg))
		}
	}

	onReceiveMessage(cb: (msg: object) => void) {
		this.messageListeners.add(cb)
		return () => this.messageListeners.delete(cb)
	}

	onStatusChange(cb: (event: TLSocketStatusChangeEvent) => void) {
		this.statusListeners.add(cb)
		return () => this.statusListeners.delete(cb)
	}

	restart() {
		this.ws?.close()
		this.connect()
	}

	close() {
		this.isDisposed = true
		if (this.reconnectTimeout) {
			clearTimeout(this.reconnectTimeout)
		}
		this.ws?.close()
		this.ws = null
	}
}

/**
 * A wrapper around useSync that allows specifying a custom sessionId.
 * This is needed when we want multiple Tldraw instances in the same tab
 * connected to the same room - each needs its own unique sessionId.
 */
export function useSyncWithSessionId(options: {
	uri: string
	sessionId: string
	assets: TLAssetStore
}) {
	const { uri, sessionId, assets } = options

	return useSync({
		assets,
		connect: ({ storeId }) => {
			const url = new URL(uri)
			url.searchParams.set('sessionId', sessionId)
			url.searchParams.set('storeId', storeId)
			return new CustomSessionWebSocketAdapter(url.toString())
		},
	})
}

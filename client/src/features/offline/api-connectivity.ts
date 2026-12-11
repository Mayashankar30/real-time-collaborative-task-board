import { useOfflineStore } from './offline.store'
import { resolveApiUrl } from './api-url'

export class ApiUnavailableError extends Error {
  constructor() {
    super('SyncBoard API is unavailable.')
    this.name = 'ApiUnavailableError'
  }
}

function getApiUrl(path: string): string {
  return resolveApiUrl(path, import.meta.env.DEV ? undefined : import.meta.env.VITE_API_URL)
}

export async function fetchApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    const requestInput =
      typeof input === 'string' && input.startsWith('/') ? getApiUrl(input) : input
    const response = await fetch(requestInput, init)
    useOfflineStore.getState().setConnectionStatus(response.status >= 500 ? 'offline' : 'online')
    return response
  } catch {
    useOfflineStore.getState().setConnectionStatus('offline')
    throw new ApiUnavailableError()
  }
}

export function isTransientApiFailure(error: unknown): boolean {
  return error instanceof ApiUnavailableError
}

export async function checkApiConnectivity(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    useOfflineStore.getState().setConnectionStatus('offline')
    return false
  }

  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch(getApiUrl('/health/database'), {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    })
    const available = response.ok
    useOfflineStore.getState().setConnectionStatus(available ? 'online' : 'offline')
    return available
  } catch {
    useOfflineStore.getState().setConnectionStatus('offline')
    return false
  } finally {
    window.clearTimeout(timeout)
  }
}

export function startConnectivityMonitor(): () => void {
  const handleOffline = () => useOfflineStore.getState().setConnectionStatus('offline')
  const handleOnline = () => {
    useOfflineStore.getState().setConnectionStatus('checking')
    void checkApiConnectivity()
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    handleOffline()
  } else {
    void checkApiConnectivity()
  }

  window.addEventListener('offline', handleOffline)
  window.addEventListener('online', handleOnline)
  const interval = window.setInterval(() => {
    void checkApiConnectivity()
  }, 30_000)

  return () => {
    window.removeEventListener('offline', handleOffline)
    window.removeEventListener('online', handleOnline)
    window.clearInterval(interval)
  }
}

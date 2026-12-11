export interface AuthRedirectLocation {
  pathname: string
  search: string
  hash: string
}

export interface AuthRedirectState {
  from: AuthRedirectLocation
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function getAuthRedirectState(state: unknown): AuthRedirectState | null {
  if (!isRecord(state)) return null
  const from = state.from
  if (!isRecord(from)) return null

  const { pathname, search, hash } = from
  if (
    typeof pathname !== 'string' ||
    !pathname.startsWith('/') ||
    pathname.startsWith('//') ||
    (search !== undefined && typeof search !== 'string') ||
    (hash !== undefined && typeof hash !== 'string')
  ) {
    return null
  }

  const resolvedSearch = typeof search === 'string' ? search : ''
  const resolvedHash = typeof hash === 'string' ? hash : ''

  return {
    from: {
      pathname,
      search: resolvedSearch,
      hash: resolvedHash,
    },
  }
}

export function getRequestedDestination(state: unknown): string {
  const from = getAuthRedirectState(state)?.from
  return from ? `${from.pathname}${from.search}${from.hash}` : '/'
}

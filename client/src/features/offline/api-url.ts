export function resolveApiUrl(path: string, apiBaseUrl?: string): string {
  return apiBaseUrl ? new URL(path, apiBaseUrl).toString() : path
}

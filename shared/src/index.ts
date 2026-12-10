export interface HealthResponse {
  status: 'ok'
  timestamp: string
}

export interface DatabaseHealthResponse {
  status: 'ok' | 'unavailable'
  database: 'mongodb'
  timestamp: string
}

import { SignJWT, jwtVerify } from 'jose'
import { AUTH_JWT_AUDIENCE, AUTH_JWT_ISSUER, AUTH_TOKEN_TTL_SECONDS } from './auth.constants.js'
import { env } from '../config/env.js'

const jwtKey = new TextEncoder().encode(env.JWT_SECRET)

export function createAuthToken(userId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId)
    .setIssuer(AUTH_JWT_ISSUER)
    .setAudience(AUTH_JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${AUTH_TOKEN_TTL_SECONDS}s`)
    .sign(jwtKey)
}

export function verifyAuthToken(token: string) {
  return jwtVerify(token, jwtKey, {
    algorithms: ['HS256'],
    issuer: AUTH_JWT_ISSUER,
    audience: AUTH_JWT_AUDIENCE,
  })
}

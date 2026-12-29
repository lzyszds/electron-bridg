import axios, { type AxiosInstance } from 'axios'
import { getProxyAgent } from './proxy'
import { getAuthTokens, getStore } from './auth'
import { loadConfig } from './config'
import { PUREB_ROUTES, PUREB_ROUTE_TABLE_VERSION, type PureBRouteSpec } from '../shared/pureb-routes'
import type {
  PureBApiRequestPayload,
  PureBApiRequestResult,
  PureBAuthMode
} from '../shared/bridge'

const PUREB_ORIGIN = 'https://api.qqchat.com'
const ALLOWED_METHODS: ReadonlySet<string> = new Set(PUREB_ROUTES.map((route) => route.method))
const MIN_TIMEOUT_MS = 100
const MAX_TIMEOUT_MS = 120_000
const ALLOWED_HEADERS: Record<string, string> = {
  'accept-language': 'Accept-Language',
  'x-captcha-token': 'X-Captcha-Token',
  'x-appeal-resume-proof': 'X-Appeal-Resume-Proof',
  'x-request-id': 'X-Request-Id',
  'x-client-locale': 'X-Client-Locale',
  apptype: 'AppType'
}
const IDEMPOTENCY_RE = /^[A-Za-z0-9_-]{1,128}$/
const STRICT_IDEMPOTENCY_RE = /^[A-Za-z0-9_-]{16,96}$/

let frozenAppealToken = ''

function errorResult(
  httpStatus: number,
  code: string | number,
  message: string,
  options: Partial<NonNullable<PureBApiRequestResult['error']>> = {}
): PureBApiRequestResult {
  return {
    ok: false,
    httpStatus,
    error: {
      code,
      message,
      retryable: options.retryable ?? false,
      outcomeUnknown: options.outcomeUnknown ?? false,
      ...(options.errCode !== undefined ? { errCode: options.errCode } : {}),
      ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
      ...(options.retryAfterMs !== undefined ? { retryAfterMs: options.retryAfterMs } : {})
    }
  }
}

function validateRelativePath(rawPath: unknown): string | null {
  if (typeof rawPath !== 'string') return null
  const path = rawPath.trim()
  if (!path || !path.startsWith('/') || path.startsWith('//')) return null
  if (path.includes('?')) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.includes('://')) return null
  if (/[\u0000-\u001f\u007f\s#@\\]/.test(path)) return null
  if (path.includes('..') || path.includes('//') || /%2f|%2e|%5c/i.test(path)) return null
  try {
    let decoded = path.split('?', 1)[0]
    for (let i = 0; i < 2; i += 1) {
      const next = decodeURIComponent(decoded)
      if (next === decoded) break
      if (next.includes('..') || next.includes('\\') || next.includes('//') || /[\u0000-\u001f\u007f]/.test(next)) return null
      decoded = next
    }
  } catch {
    return null
  }
  return path
}

function matchRoute(method: string, path: string): PureBRouteSpec | null {
  const parts = path.split('/').filter(Boolean)
  return (
    PUREB_ROUTES.find((route) => {
      if (route.method !== method) return false
      const pattern = route.path.split('/').filter(Boolean)
      if (pattern.length !== parts.length) return false
      return pattern.every((segment, index) => {
        const actual = parts[index]
        if (segment === '{id}' || segment === '{key}') return /^[A-Za-z0-9_-]{1,96}$/.test(actual)
        if (segment === '{public_uuid}') return /^[0-9a-f-]{32,36}$/i.test(actual)
        return segment === actual
      })
    }) ?? null
  )
}

function sanitizeHeaders(raw?: Record<string, string>):
  | { headers: Record<string, string> }
  | { error: { code: string; message: string } } {
  const result: Record<string, string> = {}
  if (!raw) return { headers: result }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: { code: 'INVALID_HEADERS', message: 'headers must be an object' } }
  }
  for (const [key, rawValue] of Object.entries(raw)) {
    const canonical = ALLOWED_HEADERS[key.trim().toLowerCase()]
    if (!canonical) {
      return { error: { code: 'DISALLOWED_HEADER', message: `header "${key}" is not allowed` } }
    }
    if (typeof rawValue !== 'string') {
      return { error: { code: 'INVALID_HEADER_VALUE', message: `header "${key}" must be a string` } }
    }
    const value = rawValue.trim()
    if (!value || /[\r\n\u0000]/.test(value)) {
      return { error: { code: 'INVALID_HEADER_VALUE', message: `header "${key}" has an invalid value` } }
    }
    result[canonical] = value
  }
  return { headers: result }
}

function resolveBearerToken(env: 'prod' | 'test' | 'local'): string {
  const store = getStore(env)
  // Pure-B follows Android WalletUserTokenProvider, whose default source is chatToken.
  // IM and wallet credentials belong to other protocols and must not be mixed here.
  return (store.chatToken || store.token || '').trim()
}

function parseRetryAfter(value: unknown): number | undefined {
  const seconds = Number(value)
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined
}

function createClient(): AxiosInstance {
  const agent = getProxyAgent()
  return axios.create({
    proxy: false,
    timeout: 30_000,
    maxRedirects: 0,
    ...(agent ? { httpAgent: agent, httpsAgent: agent } : {})
  })
}

function classifyBody(body: unknown): { code?: string | number; errCode?: string | number; message?: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {}
  const obj = body as Record<string, unknown>
  return {
    code: (obj.code ?? obj.errorCode) as string | number | undefined,
    errCode: (obj.errCode ?? obj.ErrCode) as string | number | undefined,
    message: String(obj.message ?? obj.errMsg ?? obj.ErrMsg ?? obj.msg ?? obj.error ?? '').trim() || undefined
  }
}

export function setPureBFrozenAppealToken(token: string): void {
  frozenAppealToken = token.trim()
}

export function clearPureBFrozenAppealToken(): void {
  frozenAppealToken = ''
}

export function getPureBRouteTableVersion(): number {
  return PUREB_ROUTE_TABLE_VERSION
}

export async function executePureBApiRequest(payload: PureBApiRequestPayload): Promise<PureBApiRequestResult> {
  if (payload?.version !== 2) return errorResult(400, 'INVALID_VERSION', 'apiRequest version must be 2')
  const method = String(payload.method || '').toUpperCase()
  if (!ALLOWED_METHODS.has(method)) return errorResult(400, 'INVALID_METHOD', 'unsupported HTTP method')
  const path = validateRelativePath(payload.path)
  if (!path) return errorResult(400, 'INVALID_RELATIVE_PATH', 'apiRequest requires a clean relative path')

  const route = matchRoute(method, path)
  if (!route) return errorResult(403, 'ROUTE_NOT_ALLOWED', 'apiRequest route is not allowlisted')

  const auth = payload.auth || 'bearer'
  if (auth !== 'bearer' && auth !== 'anonymous' && auth !== 'frozen_appeal') {
    return errorResult(400, 'INVALID_AUTH_MODE', 'unsupported auth mode')
  }

  if (payload.idempotencyKey !== undefined && typeof payload.idempotencyKey !== 'string') {
    return errorResult(400, 'INVALID_IDEMPOTENCY_KEY', 'idempotencyKey must be a string')
  }
  const idempotencyKey = payload.idempotencyKey?.trim()
  if (idempotencyKey && !IDEMPOTENCY_RE.test(idempotencyKey)) {
    return errorResult(400, 'INVALID_IDEMPOTENCY_KEY', 'invalid idempotencyKey')
  }
  if (route.requiresIdempotencyKey && (!idempotencyKey || !STRICT_IDEMPOTENCY_RE.test(idempotencyKey))) {
    return errorResult(400, 'MISSING_IDEMPOTENCY_KEY', 'idempotencyKey must match ^[A-Za-z0-9_-]{16,96}$')
  }

  const timeoutMs = payload.timeoutMs === undefined ? 30_000 : payload.timeoutMs
  if (
    typeof timeoutMs !== 'number' ||
    !Number.isFinite(timeoutMs) ||
    timeoutMs < MIN_TIMEOUT_MS ||
    timeoutMs > MAX_TIMEOUT_MS
  ) {
    return errorResult(400, 'INVALID_TIMEOUT', `timeoutMs must be between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`)
  }

  if (auth === 'anonymous' && !route.allowAnonymousDualMode && route.category !== 'ANONYMOUS_AUTH') {
    return errorResult(403, 'AUTH_MODE_NOT_ALLOWED', 'anonymous auth is not allowed for this route')
  }
  if (auth === 'frozen_appeal' && route.category !== 'FROZEN_APPEAL') {
    return errorResult(403, 'AUTH_MODE_NOT_ALLOWED', 'frozen_appeal auth is not allowed for this route')
  }
  if (route.category === 'FROZEN_APPEAL' && auth !== 'frozen_appeal') {
    return errorResult(403, 'AUTH_MODE_NOT_ALLOWED', 'this route requires frozen_appeal auth')
  }
  if (auth === 'bearer' && route.category === 'ANONYMOUS_AUTH') {
    return errorResult(403, 'AUTH_MODE_NOT_ALLOWED', 'bearer auth is not allowed for this route')
  }

  const cfg = loadConfig()
  const env = cfg.envMode === 'local' ? (cfg.localBackend || 'test') : cfg.envMode
  const sanitizedHeaders = sanitizeHeaders(payload.headers)
  if ('error' in sanitizedHeaders) {
    return errorResult(400, sanitizedHeaders.error.code, sanitizedHeaders.error.message)
  }
  const headers = sanitizedHeaders.headers
  headers['Accept-Language'] ||= 'zh-CN'
  headers.AppType ||= 'QQLink'
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey

  if (auth === 'frozen_appeal') {
    if (!frozenAppealToken) return errorResult(401, 'UNAUTHORIZED', 'FROZEN_APPEAL token required')
    headers.Authorization = `Bearer ${frozenAppealToken}`
  } else if (auth === 'bearer') {
    const token = resolveBearerToken(env)
    if (!token) return errorResult(401, 'UNAUTHORIZED', 'unauthorized')
    headers.Authorization = `Bearer ${token.replace(/^Bearer\s+/i, '')}`
  }

  const url = `${PUREB_ORIGIN}${path}`
  const client = createClient()
  const startedAt = Date.now()
  try {
    const response = await client.request({
      url,
      method,
      params: payload.params,
      data: method === 'GET' ? undefined : payload.body ?? {},
      headers,
      timeout: timeoutMs,
      validateStatus: () => true
    })
    const body = response.data
    if (response.status >= 200 && response.status < 300) {
      return { ok: true, httpStatus: response.status, body }
    }
    const parsed = classifyBody(body)
    return errorResult(response.status, parsed.code ?? `HTTP_${response.status}`, parsed.message || `HTTP ${response.status}`, {
      errCode: parsed.errCode,
      retryable: response.status === 429 || response.status >= 500,
      outcomeUnknown: response.status >= 500,
      idempotencyKey,
      retryAfterMs: parseRetryAfter(response.headers['retry-after'])
    })
  } catch (error: any) {
    const elapsed = Date.now() - startedAt
    const timeout = error?.code === 'ECONNABORTED' || /timeout/i.test(String(error?.message || ''))
    return errorResult(0, timeout ? 'UNKNOWN' : 'NETWORK_ERROR', error?.message || 'Pure-B request failed', {
      retryable: true,
      outcomeUnknown: method !== 'GET' && method !== 'DELETE',
      idempotencyKey,
      retryAfterMs: elapsed > 0 ? undefined : undefined
    })
  }
}

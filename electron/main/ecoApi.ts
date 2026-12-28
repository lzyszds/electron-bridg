import axios from 'axios'
import { v4 as uuidv4 } from 'uuid'
import { loadConfig, type EnvMode } from './config'
import { getProxyAgent } from './proxy'
import { getAuthTokens } from './auth'
import {
  buildWalletHeaders,
  encryptRequestData,
  fetchPubKey,
  generateWalletSignature,
  getWalletSignSecret
} from './walletApi'
import type { EcoAppItemDTO } from '../shared/bridge'

/** 优先走 Electron 原生 fetch（与 HTTP_REQUEST 一致，避开 HttpsProxyAgent TLS 握手断连），失败再回退 axios + proxy */
async function requestJson(
  method: 'GET' | 'POST',
  url: string,
  headers: Record<string, string>,
  body?: Record<string, unknown>,
  timeoutMs = 15000
): Promise<{ status: number; data: unknown }> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const resp = await fetch(url, {
        method,
        headers,
        body: method === 'POST' && body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal
      })
      const text = await resp.text()
      return { status: resp.status, data: parseJsonIfString(text) }
    } finally {
      clearTimeout(timer)
    }
  } catch (fetchErr) {
    const agent = getProxyAgent()
    if (!agent) throw fetchErr
    console.warn(
      `[EcoAPI] fetch 失败，尝试通过代理回退 ${method} ${url}:`,
      fetchErr instanceof Error ? fetchErr.message : fetchErr
    )
    const resp =
      method === 'GET'
        ? await axios.get(url, {
            headers,
            timeout: timeoutMs,
            proxy: false,
            httpsAgent: agent,
            httpAgent: agent,
            validateStatus: () => true
          })
        : await axios.post(url, body, {
            headers,
            timeout: timeoutMs,
            proxy: false,
            httpsAgent: agent,
            httpAgent: agent,
            validateStatus: () => true
          })
    return { status: resp.status, data: resp.data }
  }
}

function resolveActiveEnv(envMode?: EnvMode): EnvMode {
  const cfg = loadConfig()
  const raw = envMode || cfg.envMode || 'prod'
  return raw === 'local' ? cfg.localBackend || 'test' : raw
}

function getPrimaryEntryUrl(raw: string): string {
  const trimmed = (raw || '').trim()
  if (!trimmed) return ''
  const parts = trimmed.split(',')
  for (const p of parts) {
    const link = p.trim()
    if (/^https?:\/\//i.test(link)) return link
  }
  return trimmed
}

function pickStr(obj: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = obj[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
    if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  }
  return ''
}

function pickNum(obj: Record<string, unknown>, keys: string[], fallback = 0): number {
  for (const k of keys) {
    const v = obj[k]
    if (typeof v === 'number' && Number.isFinite(v)) return v
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v)
      if (Number.isFinite(n)) return n
    }
  }
  return fallback
}

function normalizeEcoApp(raw: Record<string, unknown>, fallbackCategory = ''): EcoAppItemDTO | null {
  const id = pickNum(raw, ['id', 'appletId', 'serviceId', 'appId'], 0)
  const name = pickStr(raw, ['appName', 'name', 'title', 'serviceName'])
  const entryUrl = getPrimaryEntryUrl(pickStr(raw, ['entryUrl', 'link', 'url', 'path', 'jumpUrl', 'h5Url']))
  if (!id && !entryUrl) return null
  return {
    id,
    name: name || `应用 #${id}`,
    entryUrl,
    icon: pickStr(raw, ['icon', 'img', 'logo', 'image']),
    subtitle: pickStr(raw, ['subtitle', 'subTitle', 'explanation', 'desc', 'description']),
    categoryName: pickStr(raw, ['categoryName', 'category', 'groupName', 'typeName']) || fallbackCategory || '生态应用',
    publicKey: pickStr(raw, ['publicKey', 'pubKey', 'appPublicKey', 'app_pub_key', 'rsaPublicKey']),
    appKey: pickStr(raw, ['appKey', 'AppKey']),
    internalApp: pickNum(raw, ['InternalApp', 'internalApp', 'internal_app'], 1)
  }
}

function parseJsonIfString(val: unknown): unknown {
  if (typeof val === 'string' && val.trim()) {
    try {
      return JSON.parse(val)
    } catch {
      return val
    }
  }
  return val
}

function extractEcoApps(payload: unknown): EcoAppItemDTO[] {
  const body = parseJsonIfString(payload) as Record<string, unknown> | unknown[] | null
  if (!body) return []

  const root = Array.isArray(body)
    ? body
    : parseJsonIfString(body.ResData ?? body.resData ?? body.data ?? body.list ?? body.categories ?? body.groups ?? body)

  const seen = new Set<string>()
  const result: EcoAppItemDTO[] = []

  const pushItem = (item: EcoAppItemDTO | null) => {
    if (!item) return
    const key = `${item.id}:${item.entryUrl}`
    if (seen.has(key)) return
    seen.add(key)
    result.push(item)
  }

  const walk = (node: unknown, categoryHint = '') => {
    if (!node) return
    if (Array.isArray(node)) {
      for (const el of node) {
        if (!el || typeof el !== 'object') continue
        const obj = el as Record<string, unknown>
        // 分组结构：{ categoryName/name, apps/items/list/children: [...] }
        const children = obj.apps ?? obj.items ?? obj.list ?? obj.children ?? obj.applets ?? obj.services
        if (Array.isArray(children)) {
          const catName = pickStr(obj, ['categoryName', 'category', 'groupName', 'typeName', 'name', 'title']) || categoryHint
          walk(children, catName)
        } else {
          pushItem(normalizeEcoApp(obj, categoryHint))
        }
      }
      return
    }
    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>
      for (const k of ['list', 'categories', 'groups', 'apps', 'items', 'records', 'rows', 'data']) {
        const sub = obj[k]
        if (Array.isArray(sub)) {
          walk(sub, categoryHint)
          if (result.length > 0) return
        }
      }
      // 某些接口直接把分组作为对象键值返回
      for (const [k, v] of Object.entries(obj)) {
        if (Array.isArray(v)) {
          walk(v, k)
        }
      }
    }
  }

  walk(root)
  return result
}

function buildSignedWalletHeaders(
  envMode: EnvMode,
  signData?: unknown
): { headers: Record<string, string>; walletUrl: string; walletToken: string } {
  const cfg = loadConfig()
  const walletUrl = (cfg.walletUrl || '').replace(/\/+$/, '')
  const tokens = getAuthTokens(envMode)
  const walletToken = tokens.walletToken || tokens.token || ''
  const headers: Record<string, string> = {
    ...buildWalletHeaders(),
    operationID: uuidv4()
  }
  if (walletToken) {
    headers.Authorization = `Bearer ${walletToken}`
  }
  if (tokens.kbitToken) {
    headers['Kbit-Token'] = `Bearer ${tokens.kbitToken}`
  }
  const secret = getWalletSignSecret(walletToken, tokens.secretKey)
  if (secret) {
    const sign = generateWalletSignature({ data: signData, secret })
    headers['X-Timestamp'] = String(sign.timestamp)
    headers['X-Nonce'] = sign.nonce
    headers['X-Signature'] = sign.signature
  }
  return { headers, walletUrl, walletToken }
}

/**
 * 获取生态开放平台应用列表：GET {walletUrl}/v1/app/list
 */
export async function fetchEcoAppList(
  envMode?: EnvMode
): Promise<{ success: boolean; apps: EcoAppItemDTO[]; errMsg?: string }> {
  const env = resolveActiveEnv(envMode)
  const { headers, walletUrl, walletToken } = buildSignedWalletHeaders(env, undefined)
  if (!walletToken) {
    return { success: false, apps: [], errMsg: `【${env}】环境未登录，无法获取生态应用列表` }
  }
  if (!walletUrl) {
    return { success: false, apps: [], errMsg: '未配置 walletUrl' }
  }

  const url = `${walletUrl}/v1/app/list`
  try {
    console.log(`[EcoAPI] >>> GET ${url} (${env})`)
    const resp = await requestJson('GET', url, headers, undefined, 15000)
    const body = parseJsonIfString(resp.data) as Record<string, unknown> | null
    const errCode = body && typeof body === 'object' ? (body.ErrCode ?? body.errCode ?? body.code) : undefined
    const errMsg = body && typeof body === 'object' ? String(body.ErrMsg ?? body.errMsg ?? body.message ?? '') : ''

    if (resp.status < 200 || resp.status >= 300) {
      console.warn(`[EcoAPI] <<< ${resp.status} /v1/app/list`, errMsg)
      return { success: false, apps: [], errMsg: errMsg || `HTTP ${resp.status}` }
    }
    if (errCode !== undefined && Number(errCode) !== 0 && Number(errCode) !== 200) {
      console.warn(`[EcoAPI] <<< biz errCode=${errCode} /v1/app/list`, errMsg)
      return { success: false, apps: [], errMsg: errMsg || `接口错误 (${errCode})` }
    }

    const apps = extractEcoApps(body)
    console.log(`[EcoAPI] <<< /v1/app/list 共解析 ${apps.length} 个应用`)
    return { success: true, apps }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[EcoAPI] /v1/app/list 异常:', msg)
    return { success: false, apps: [], errMsg: msg }
  }
}

export interface FetchEcoAuthCodeParams {
  appId?: number
  entryUrl?: string
  publicKey?: string
  appKey?: string
  authScene?: string
}

/**
 * 换取开放平台一次性授权码：POST {walletUrl}/v1/openApp/authCode
 * 对齐原生 WalletApiClient.fetchEcoAppAuthCode
 */
export async function fetchEcoAuthCode(
  params: FetchEcoAuthCodeParams,
  envMode?: EnvMode
): Promise<{ success: boolean; code?: string; errCode?: string; errMsg?: string }> {
  const env = resolveActiveEnv(envMode)
  const cfg = loadConfig()
  const walletUrl = (cfg.walletUrl || '').replace(/\/+$/, '')
  const tokens = getAuthTokens(env)
  const walletToken = tokens.walletToken || tokens.token || ''

  if (!walletToken) {
    return { success: false, errCode: 'UNAUTHORIZED', errMsg: 'App user is not logged in' }
  }
  if (!walletUrl) {
    return { success: false, errCode: 'INTERNAL', errMsg: '未配置 walletUrl' }
  }

  const rawBody: Record<string, unknown> = {}
  if (params.appId && params.appId > 0) {
    rawBody.id = params.appId
    rawBody.appId = params.appId
    rawBody.appletId = params.appId
  }
  if (params.entryUrl?.trim()) {
    rawBody.entryUrl = params.entryUrl.trim()
    rawBody.url = params.entryUrl.trim()
  }
  if (params.publicKey?.trim()) {
    rawBody.publicKey = params.publicKey.trim()
    rawBody.pubKey = params.publicKey.trim()
    rawBody.appPublicKey = params.publicKey.trim()
  }
  if (params.appKey?.trim()) {
    rawBody.appKey = params.appKey.trim()
  }
  if (params.authScene?.trim()) {
    rawBody.authScene = params.authScene.trim()
    rawBody.scene = params.authScene.trim()
  }

  let finalBody: Record<string, unknown> = rawBody
  try {
    const pubKey = await fetchPubKey(walletUrl)
    finalBody = encryptRequestData(rawBody, pubKey)
  } catch (err) {
    console.warn('[EcoAPI] authCode 加密失败，保持原文发送:', err instanceof Error ? err.message : err)
  }

  const { headers } = buildSignedWalletHeaders(env, finalBody)
  const url = `${walletUrl}/v1/openApp/authCode`
  try {
    console.log(
      `[EcoAPI] >>> POST ${url} appId=${params.appId ?? ''} scene=${params.authScene ?? 'consent'} hasPubKey=${Boolean(params.publicKey)}`
    )
    const resp = await requestJson(
      'POST',
      url,
      {
        ...headers,
        'Content-Type': 'application/json'
      },
      finalBody,
      10000
    )

    const body = parseJsonIfString(resp.data) as Record<string, unknown> | null
    const resData = parseJsonIfString(body?.ResData ?? body?.resData ?? body?.data) as Record<string, unknown> | null
    const bizCode = body ? Number(body.ErrCode ?? body.errCode ?? body.code ?? 0) : 0
    const errMsg = body ? String(body.ErrMsg ?? body.errMsg ?? body.message ?? '') : ''

    if (resp.status === 401 || resp.status === 403 || bizCode === 401 || bizCode === 403) {
      return { success: false, errCode: 'UNAUTHORIZED', errMsg: errMsg || `HTTP ${resp.status}` }
    }
    if (resp.status < 200 || resp.status >= 300 || (bizCode !== 0 && bizCode !== 200)) {
      console.warn(`[EcoAPI] <<< authCode failed status=${resp.status} bizCode=${bizCode} msg=${errMsg} raw=${JSON.stringify(body)?.slice(0, 300)}`)
      return { success: false, errCode: 'APP_UNAVAILABLE', errMsg: errMsg || `HTTP ${resp.status}` }
    }

    const code =
      (typeof resData?.code === 'string' && resData.code) ||
      (typeof body?.code === 'string' && body.code) ||
      ''
    if (!code) {
      console.warn('[EcoAPI] <<< authCode missing code in response:', JSON.stringify(body)?.slice(0, 300))
      return { success: false, errCode: 'INTERNAL', errMsg: 'auth code missing in API response' }
    }
    console.log(`[EcoAPI] <<< authCode ok codeLen=${code.length}`)
    return { success: true, code }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[EcoAPI] authCode 异常:', msg)
    return { success: false, errCode: 'APP_UNAVAILABLE', errMsg: msg }
  }
}

/** 生态加密 POST 通用助手（RSA+AES 加密 + HMAC 签名 + 原生 fetch 优先） */
async function postEncryptedEcoWallet(
  path: string,
  rawBody: Record<string, unknown>,
  envMode?: EnvMode,
  timeoutMs = 15000
): Promise<{ ok: boolean; status: number; bizCode: number; errMsg: string; resData: Record<string, unknown> | null; raw: unknown }> {
  const env = resolveActiveEnv(envMode)
  const cfg = loadConfig()
  const walletUrl = (cfg.walletUrl || '').replace(/\/+$/, '')
  const tokens = getAuthTokens(env)
  const walletToken = tokens.walletToken || tokens.token || ''

  if (!walletToken) {
    return { ok: false, status: 401, bizCode: 401, errMsg: 'App user is not logged in', resData: null, raw: null }
  }
  if (!walletUrl) {
    return { ok: false, status: 0, bizCode: -1, errMsg: '未配置 walletUrl', resData: null, raw: null }
  }

  let finalBody: Record<string, unknown> = rawBody
  try {
    const pubKey = await fetchPubKey(walletUrl)
    finalBody = encryptRequestData(rawBody, pubKey)
  } catch (err) {
    console.warn(`[EcoAPI] ${path} 加密失败，保持原文发送:`, err instanceof Error ? err.message : err)
  }

  const { headers } = buildSignedWalletHeaders(env, finalBody)
  const url = `${walletUrl}${path}`
  try {
    console.log(`[EcoAPI] >>> POST ${url} (${env})`)
    const resp = await requestJson('POST', url, { ...headers, 'Content-Type': 'application/json' }, finalBody, timeoutMs)
    const body = parseJsonIfString(resp.data) as Record<string, unknown> | null
    const resData = parseJsonIfString(body?.ResData ?? body?.resData ?? body?.data) as Record<string, unknown> | null
    const bizCode = body ? Number(body.ErrCode ?? body.errCode ?? body.code ?? 0) : 0
    const errMsg = body ? String(body.ErrMsg ?? body.errMsg ?? body.message ?? '') : ''
    const ok = resp.status >= 200 && resp.status < 300 && (bizCode === 0 || bizCode === 200)
    if (!ok) {
      console.warn(`[EcoAPI] <<< ${path} failed status=${resp.status} bizCode=${bizCode} msg=${errMsg} raw=${JSON.stringify(body)?.slice(0, 300)}`)
    }
    return { ok, status: resp.status, bizCode, errMsg, resData, raw: body }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error(`[EcoAPI] ${path} 异常:`, msg)
    return { ok: false, status: 0, bizCode: -1, errMsg: msg, resData: null, raw: null }
  }
}

/** 生态支付查询订单金额：POST /v1/openApp/payAmount */
export async function fetchEcoPayAmount(
  params: { appKey?: string; orderNo: string },
  envMode?: EnvMode
): Promise<{
  success: boolean
  orderNo?: string
  amount?: string | number
  symbol?: string
  raw?: Record<string, unknown> | null
  errMsg?: string
}> {
  const res = await postEncryptedEcoWallet(
    '/v1/openApp/payAmount',
    {
      appKey: (params.appKey || '').trim(),
      orderNo: (params.orderNo || '').trim()
    },
    envMode
  )
  if (!res.ok) {
    return { success: false, errMsg: res.errMsg || `HTTP ${res.status}` }
  }
  const d = res.resData || {}
  const amountVal = d.amount ?? d.price
  return {
    success: true,
    orderNo: (typeof d.orderNo === 'string' && d.orderNo) || params.orderNo,
    amount: typeof amountVal === 'number' || typeof amountVal === 'string' ? amountVal : '',
    symbol: typeof d.symbol === 'string' ? d.symbol : '',
    raw: res.resData
  }
}

/** 生态支付确认扣款：POST /v1/openApp/payConfirm */
export async function confirmEcoPay(
  params: {
    orderNo: string
    tradePassword: string
    googleCode?: string
    emailCode?: string
    whatsappCode?: string
    chainName?: string
  },
  envMode?: EnvMode
): Promise<{ success: boolean; data?: Record<string, unknown> | null; errMsg?: string }> {
  const res = await postEncryptedEcoWallet(
    '/v1/openApp/payConfirm',
    {
      orderNo: (params.orderNo || '').trim(),
      tradePassword: params.tradePassword || '',
      googleCode: params.googleCode || '',
      emailCode: params.emailCode || '',
      whatsappCode: params.whatsappCode || '',
      chainName: (params.chainName || '').trim()
    },
    envMode
  )
  if (!res.ok) {
    return { success: false, errMsg: res.errMsg || `HTTP ${res.status}` }
  }
  return { success: true, data: res.resData }
}

/** 生态支付取消关单：POST /v1/openApp/payCancel（幂等） */
export async function cancelEcoPay(
  params: { orderNo: string },
  envMode?: EnvMode
): Promise<{ success: boolean; errMsg?: string }> {
  const res = await postEncryptedEcoWallet(
    '/v1/openApp/payCancel',
    { orderNo: (params.orderNo || '').trim() },
    envMode
  )
  return { success: res.ok, errMsg: res.ok ? undefined : res.errMsg || `HTTP ${res.status}` }
}

/** 生态 GET 通用助手（Bearer walletToken + HMAC 签名 + 原生 fetch 优先） */
async function getEcoWallet(
  path: string,
  envMode?: EnvMode
): Promise<{ ok: boolean; status: number; errMsg: string; resData: unknown; raw: unknown }> {
  const env = resolveActiveEnv(envMode)
  const { headers, walletUrl, walletToken } = buildSignedWalletHeaders(env, undefined)
  if (!walletToken) {
    return { ok: false, status: 401, errMsg: 'App user is not logged in', resData: null, raw: null }
  }
  if (!walletUrl) {
    return { ok: false, status: 0, errMsg: '未配置 walletUrl', resData: null, raw: null }
  }
  const url = `${walletUrl}${path}`
  try {
    console.log(`[EcoAPI] >>> GET ${url} (${env})`)
    const resp = await requestJson('GET', url, headers, undefined, 15000)
    const body = parseJsonIfString(resp.data) as Record<string, unknown> | null
    const resData = parseJsonIfString(body?.ResData ?? body?.resData ?? body?.data)
    const bizCode = body ? Number(body.ErrCode ?? body.errCode ?? body.code ?? 0) : 0
    const errMsg = body ? String(body.ErrMsg ?? body.errMsg ?? body.message ?? '') : ''
    const ok = resp.status >= 200 && resp.status < 300 && (bizCode === 0 || bizCode === 200)
    if (!ok) {
      console.warn(`[EcoAPI] <<< ${path} failed status=${resp.status} bizCode=${bizCode} msg=${errMsg}`)
    }
    return { ok, status: resp.status, errMsg, resData, raw: body }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error(`[EcoAPI] ${path} 异常:`, msg)
    return { ok: false, status: 0, errMsg: msg, resData: null, raw: null }
  }
}

/** 生态 choosePaymentMethod 数据：GET /v1/openApp/payChainCoins */
export async function fetchEcoPayChainCoins(
  envMode?: EnvMode
): Promise<{ success: boolean; coins?: unknown[]; raw?: unknown; errMsg?: string }> {
  const res = await getEcoWallet('/v1/openApp/payChainCoins', envMode)
  if (!res.ok) {
    return { success: false, errMsg: res.errMsg || `HTTP ${res.status}` }
  }
  const d = res.resData as Record<string, unknown> | unknown[] | null
  const coins = Array.isArray(d)
    ? d
    : Array.isArray((d as Record<string, unknown>)?.coins)
      ? ((d as Record<string, unknown>).coins as unknown[])
      : Array.isArray((d as Record<string, unknown>)?.list)
        ? ((d as Record<string, unknown>).list as unknown[])
        : []
  return { success: true, coins, raw: res.resData }
}

/** 生态 getUserInfo 数据：GET /v1/user/getUserInfo */
export async function fetchEcoUserInfo(
  envMode?: EnvMode
): Promise<{
  success: boolean
  nickName?: string
  avatarUrl?: string
  raw?: Record<string, unknown> | null
  errMsg?: string
}> {
  const res = await getEcoWallet('/v1/user/getUserInfo', envMode)
  if (!res.ok) {
    return { success: false, errMsg: res.errMsg || `HTTP ${res.status}` }
  }
  const d = (res.resData && typeof res.resData === 'object' ? res.resData : {}) as Record<string, unknown>
  const user = (d.user && typeof d.user === 'object' ? d.user : d) as Record<string, unknown>
  return {
    success: true,
    nickName: String(user.nickName ?? user.nickname ?? user.name ?? '').trim(),
    avatarUrl: String(user.avatarUrl ?? user.avatar ?? user.faceURL ?? user.headUrl ?? '').trim(),
    raw: user
  }
}

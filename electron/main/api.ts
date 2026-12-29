import { createHash, generateKeyPairSync, publicEncrypt, sign as signData, constants, type KeyObject } from 'node:crypto'
import axios, { type AxiosInstance, type InternalAxiosRequestConfig } from 'axios'
import { v4 as uuidv4 } from 'uuid'
import pkg from 'node-machine-id'
const { machineIdSync } = pkg
import { app } from 'electron'
import { loadConfig, getClientVersion, ENV_PRESETS, type EnvMode } from './config'
import { getProxyAgent } from './proxy'
import {
  DEFAULT_VERIFY_TYPES,
  ERR_NEED_SECURITY_VERIFY,
  VERIFY_TYPE_EMAIL,
  VERIFY_TYPE_GOOGLE,
  parseCaptchaRequirement,
  parseVerifyRequirement,
  type CaptchaRequirement,
  type VerifyRequirement
} from '../shared/verify'

let cachedMachineId = ''

/** 宽松转数字：兼容服务端把错误码返回成字符串的情况，无法转换时返回 undefined */
function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value)
    if (Number.isFinite(n)) return n
  }
  return undefined
}

/**
 * 生成与 Flutter 端一致的设备 ID。
 *
 * Flutter 端（packages/common/lib/src/utils/device_info_helper.dart）的规则是：
 *   1. 拼出硬件标识串（Android 用 ANDROID_ID + 品牌/型号/制造商等）
 *   2. 对字节做两轮滚动哈希（hash1 乘 31、hash2 乘 37，均 & 0xFFFFFFFF）
 *   3. 拼成 `phone_<hash1:8位hex>_<hash2:8位hex>`，超 32 字符则截断
 *
 * 服务端按这个格式校验设备 ID：既不是 phone_ 前缀、长度又超过 32 的，
 * 一律判「设备ID无效或缺失」(ErrCode 50)。此处必须对齐，
 * 直接用 node-machine-id 的 64 位裸十六进制会全部被拒。
 */
function buildPhoneDeviceId(identifier: string): string {
  const bytes = Buffer.from(identifier, 'utf8')
  let hash1 = 0
  let hash2 = 0
  for (const byte of bytes) {
    hash1 = ((hash1 * 31) + byte) & 0xffffffff
    hash2 = ((hash2 * 37) + byte) & 0xffffffff
  }
  const hashedId1 = (hash1 >>> 0).toString(16).padStart(8, '0')
  const hashedId2 = (hash2 >>> 0).toString(16).padStart(8, '0')
  const finalDeviceId = `phone_${hashedId1}_${hashedId2}`
  return finalDeviceId.length > 32 ? finalDeviceId.substring(0, 32) : finalDeviceId
}

function getMachineId(): string {
  if (!cachedMachineId) {
    try {
      // 桌面端无 ANDROID_ID，用机器唯一标识喂进同一套哈希，
      // 保证「同一台机器稳定、格式与手机端一致」
      cachedMachineId = buildPhoneDeviceId(`macos_${machineIdSync()}`)
    } catch {
      cachedMachineId = 'phone_unknown'
    }
  }
  return cachedMachineId
}

/** 不走 token 鉴权的 axios 实例（登录用） */
const requestSkipToken: AxiosInstance = axios.create({
  timeout: 15000,
  proxy: false
})

const PUREB_API_ORIGIN = 'https://api.qqchat.com'
const pureBAuthClient: AxiosInstance = axios.create({
  timeout: 20_000,
  proxy: false,
  validateStatus: () => true
})

interface PendingPureBLogin {
  loginId: string
  loginToken: string
  email: string
  requiresEmailOtp: boolean
  requiresTotp: boolean
  requiresWhatsApp: boolean
  requiresDeviceProof: boolean
  deviceKey?: { privateKey: KeyObject; publicKey: string }
}

const pendingPureBLogins = new Map<EnvMode, PendingPureBLogin>()

function parsePureBExpiresAt(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const numeric = Number(value)
    if (Number.isFinite(numeric)) return numeric
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return Math.floor(parsed / 1000)
  }
  return Math.floor(Date.now() / 1000) + 7_776_000
}

function normalizePureBAuthData(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {}
  const root = raw as Record<string, unknown>
  const nested = root.data ?? root.ResData
  return nested && typeof nested === 'object' ? (nested as Record<string, unknown>) : root
}

function normalizePureBAuthError(raw: unknown, status: number): { errCode: number; errMsg: string; errDlt: string } {
  const root = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const data = normalizePureBAuthData(raw)
  const code = toNumber(root.errCode ?? root.ErrCode ?? root.code ?? root.Code ?? data.code)
  const message = String(
    root.errMsg ?? root.ErrMsg ?? root.message ?? root.msg ?? data.message ?? `HTTP ${status}`
  ).trim()
  const detail = String(root.errDlt ?? root.ErrDlt ?? data.errDlt ?? '').trim()
  return { errCode: code ?? status, errMsg: message || `HTTP ${status}`, errDlt: detail }
}

function base64Url(value: Buffer): string {
  return value.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function createPureBDeviceKey(): { privateKey: KeyObject; publicKey: string } {
  const pair = generateKeyPairSync('ed25519')
  const der = pair.publicKey.export({ type: 'spki', format: 'der' }) as Buffer
  return { privateKey: pair.privateKey, publicKey: base64Url(der.subarray(-32)) }
}

async function buildPureBDeviceProof(pending: PendingPureBLogin): Promise<{
  devicePurpose: 'ENROLL'
  deviceProof: { challenge_uuid: string; signature: string }
} | null> {
  const deviceKey = pending.deviceKey ?? createPureBDeviceKey()
  pending.deviceKey = deviceKey
  const response = await pureBAuthRequest(`/v1/auth/login/${encodeURIComponent(pending.loginId)}/device-challenge`, {
    login_token: pending.loginToken,
    purpose: 'ENROLL',
    public_key: deviceKey.publicKey
  })
  if (response.status < 200 || response.status >= 300) return null
  const data = normalizePureBAuthData(response.data)
  const challengeUuid = String(data.challenge_uuid ?? data.challengeUuid ?? '').trim()
  const signingPayload = String(data.signing_payload ?? data.signingPayload ?? '').trim()
  if (!challengeUuid || !signingPayload) return null
  let payload: Buffer
  try {
    payload = Buffer.from(signingPayload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(signingPayload.length / 4) * 4, '='), 'base64')
  } catch {
    return null
  }
  const signature = signData(null, payload, deviceKey.privateKey)
  return {
    devicePurpose: 'ENROLL',
    deviceProof: { challenge_uuid: challengeUuid, signature: base64Url(signature) }
  }
}

async function pureBAuthRequest(path: string, body: Record<string, unknown>) {
  const agent = getProxyAgent()
  return pureBAuthClient.post(`${PUREB_API_ORIGIN}${path}`, body, {
    headers: {
      operationID: uuidv4(),
      AppType: 'QQLink',
      DeviceId: getMachineId(),
      'Accept-Language': 'zh-CN',
      'User-Agent': 'okhttp/4.12.0',
      'Content-Type': 'application/json'
    },
    ...(agent ? { httpsAgent: agent, httpAgent: agent } : {})
  })
}

requestSkipToken.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const appConfig = loadConfig()
  const { version, fullVersion } = getClientVersion(appConfig)
  if (!config.baseURL) {
    config.baseURL = appConfig.apiBaseUrl || appConfig.walletUrl
  }
  config.headers = config.headers ?? {}
  config.headers['operationID'] = uuidv4()
  config.headers['Version'] = fullVersion
  config.headers['Terminal-Version'] = version
  config.headers['AppType'] = 'QQLink'
  config.headers['DeviceId'] = getMachineId()
  config.headers['Accept-Language'] = 'zh-CN'
  // qlyngo 网关按移动端客户端特征放行登录接口；Node 默认 User-Agent 会直接得到 HTML 403。
  config.headers['User-Agent'] = 'okhttp/4.12.0'
  const agent = getProxyAgent()
  if (agent) {
    config.httpsAgent = agent
    config.httpAgent = agent
  }

  // 打印请求日志
  const sanitized = config.data && typeof config.data === 'object'
    ? { ...config.data, password: config.data.password ? '******' : undefined }
    : config.data
  console.log(`[API Request] POST ${config.baseURL}${config.url}`)
  console.log(`[API Request Data]`, JSON.stringify(sanitized))

  return config
})

requestSkipToken.interceptors.response.use(
  (response) => {
    console.log(`[API Response] POST ${response.config.baseURL}${response.config.url} -> Status: ${response.status}`)
    console.log(`[API Response Data]`, JSON.stringify(response.data))
    return response
  },
  (error) => {
    const respData = error?.response?.data
    console.error(`[API Error] POST ${error?.config?.baseURL}${error?.config?.url} -> Status: ${error?.response?.status || 'No Response'}, Message: ${error.message}`)
    if (respData) {
      console.error(`[API Error Data]`, JSON.stringify(respData))
    }
    return Promise.reject(error)
  }
)

export interface LoginParams {
  email?: string
  password: string
  emailCode?: string
  googleCode?: string
  envMode?: EnvMode
  captchaProvider?: string
  captchaToken?: string
  captchaAction?: string
}

export interface LoginResult {
  errCode: number
  errMsg: string
  errDlt: string
  data: {
    token: string
    refreshToken: string
    expireTime: number
    userID: string
    walletToken?: string
    secretKey?: string
    kbitToken?: string
    chatToken?: string
    [key: string]: unknown
  }
  /** errCode 为 20016 时，服务端要求的安全验证；解析失败时按邮箱验证兜底 */
  verify?: VerifyRequirement
  /** 服务端要求 Cloudflare Turnstile 人机验证时返回 */
  captcha?: CaptchaRequirement
}

/**
 * 登录密码 RSA 信封（见《登录密码RSA信封规范》）：
 *   plainPwd -> md5Hex(小写32) -> RSA_PKCS1v15(utf8(md5Hex)) -> Base64_Std -> "l7k." + payload
 * 公钥由 IM 独立接口下发（POST /account/login/public_key），不走钱包 getConfig。
 * 公钥取不到或加密失败时，过渡期降级为裸 MD5，保证仍可登录。
 */
const LOGIN_ENVELOPE_TAG = 'l7k.'

/** 各环境登录公钥缓存（按 baseUrl 区分 prod/test），避免每次登录都拉一次 */
const loginPubKeyCache = new Map<string, string>()
const loginPubKeyInflight = new Map<string, Promise<string>>()

async function fetchLoginPublicKey(baseUrl: string): Promise<string> {
  const cached = loginPubKeyCache.get(baseUrl)
  if (cached) return cached
  const inflight = loginPubKeyInflight.get(baseUrl)
  if (inflight) return inflight
  const task = requestSkipToken
    .post<any>('/account/login/public_key', {}, { baseURL: baseUrl })
    .then((r) => {
      const body = r.data ?? {}
      const data = body.data ?? body.ResData ?? {}
      const key = data.publicKey ?? data.pubKey
      if (typeof key !== 'string' || !key.includes('PUBLIC KEY')) {
        throw new Error('登录公钥为空或格式异常')
      }
      loginPubKeyCache.set(baseUrl, key)
      return key
    })
    .finally(() => {
      loginPubKeyInflight.delete(baseUrl)
    })
  loginPubKeyInflight.set(baseUrl, task)
  return task
}

/** 构造登录 password 字段：优先 l7k. RSA 信封，失败回退裸 MD5（过渡期兼容） */
async function buildLoginPassword(plainPwd: string, baseUrl: string): Promise<string> {
  const md5Hex = createHash('md5').update(plainPwd, 'utf8').digest('hex')
  try {
    const pubKey = await fetchLoginPublicKey(baseUrl)
    const cipher = publicEncrypt(
      { key: pubKey, padding: constants.RSA_PKCS1_PADDING },
      Buffer.from(md5Hex, 'utf8')
    )
    return LOGIN_ENVELOPE_TAG + cipher.toString('base64')
  } catch (err) {
    console.warn(
      '[API] 登录公钥获取/加密失败，降级为裸 MD5:',
      err instanceof Error ? err.message : err
    )
    return md5Hex
  }
}

async function tryPureBLogin(params: LoginParams, targetEnv: EnvMode): Promise<LoginResult | null> {
  const identifier = (params.email ?? '').trim()
  if (!identifier || !params.password) return null

  const pending = pendingPureBLogins.get(targetEnv)
  const body: Record<string, unknown> = pending
    ? {
        login_token: pending.loginToken,
        client_type: 'mobile',
        installation_id: getMachineId(),
        device_name: 'macOS Electron',
        ...(params.emailCode ? { email_code: params.emailCode } : {}),
        ...(params.googleCode ? { totp: params.googleCode } : {})
      }
    : {
        identifier_kind: 'EMAIL',
        identifier,
        password: params.password,
        client_type: 'mobile',
        installation_id: getMachineId(),
        device_name: 'macOS Electron'
      }

  if (pending?.requiresDeviceProof) {
    const proof = await buildPureBDeviceProof(pending)
    if (!proof) {
      return {
        errCode: 401,
        errMsg: '设备验证失败，请重新登录',
        errDlt: '',
        data: {} as LoginResult['data']
      }
    }
    body.device_purpose = proof.devicePurpose
    body.device_proof = proof.deviceProof
  }

  if (!pending && params.captchaToken) {
    body.captchaProvider = params.captchaProvider || 'turnstile'
    body.captchaToken = params.captchaToken
    if (params.captchaAction) body.captchaAction = params.captchaAction
  }

  const response = await pureBAuthRequest(pending ? `/v1/auth/login/${pending.loginId}/complete` : '/v1/auth/login', body)
  if (response.status === 404 || response.status === 405 || response.status === 501) return null

  const raw = response.data ?? {}
  const data = normalizePureBAuthData(raw)
  if (response.status >= 200 && response.status < 300) {
    const accessToken = String(data.access_token ?? data.accessToken ?? data.token ?? '').trim()
    const refreshToken = String(data.refresh_token ?? data.refreshToken ?? '').trim()
    if (accessToken) {
      pendingPureBLogins.delete(targetEnv)
      return {
        errCode: 0,
        errMsg: '',
        errDlt: '',
        data: {
          token: accessToken,
          chatToken: accessToken,
          refreshToken,
          expireTime: parsePureBExpiresAt(data.expires_at ?? data.expiresAt),
          userID: String(data.uuid ?? data.user_id ?? data.userID ?? '').trim(),
          ...data
        }
      }
    }
  }

  if (response.status === 201 || data.status || data.requires_email_otp || data.requires_totp || data.requires_whatsapp) {
    const loginId = String(data.login_id ?? data.loginId ?? pending?.loginId ?? '').trim()
    const loginToken = String(data.login_token ?? data.loginToken ?? pending?.loginToken ?? '').trim()
    if (loginId && loginToken) {
      pendingPureBLogins.set(targetEnv, {
        loginId,
        loginToken,
        email: identifier,
        requiresEmailOtp: data.requires_email_otp === true || String(data.status).toUpperCase() === 'EMAIL_OTP_REQUIRED',
        requiresTotp: data.requires_totp === true || String(data.status).toUpperCase() === 'TOTP_REQUIRED',
        requiresWhatsApp: data.requires_whatsapp === true || String(data.status).toUpperCase() === 'WHATSAPP_REQUIRED',
        requiresDeviceProof: data.requires_device_proof === true || data.requiresDeviceProof === true
      })
      const verifyTypes = [
        ...(data.requires_email_otp === true ? [VERIFY_TYPE_EMAIL] : []),
        ...(data.requires_totp === true ? [VERIFY_TYPE_GOOGLE] : []),
        ...(data.requires_whatsapp === true ? ['whatsapp'] : [])
      ]
      return {
        errCode: 20016,
        errMsg: '需要安全验证',
        errDlt: '',
        data: {} as LoginResult['data'],
        verify: { email: identifier, verifiys: verifyTypes.length ? verifyTypes : ['email'] }
      }
    }
  }

  const normalized = normalizePureBAuthError(raw, response.status)
  return {
    errCode: normalized.errCode,
    errMsg: normalized.errMsg,
    errDlt: normalized.errDlt,
    data: {} as LoginResult['data'],
    captcha: parseCaptchaRequirement({
      errCode: normalized.errCode,
      errMsg: normalized.errMsg,
      errDlt: normalized.errDlt,
      data,
      defaultAction: 'password_login'
    }) ?? undefined
  }
}

export interface PureBEmailCodeParams {
  email: string
  captchaProvider?: string
  captchaToken?: string
  captchaAction?: string
}

export interface PureBEmailCodeResult {
  success: boolean
  errCode?: number
  errMsg?: string
  captcha?: CaptchaRequirement
}

export async function sendPureBLoginEmailCode(
  params: PureBEmailCodeParams,
  targetEnv: EnvMode
): Promise<PureBEmailCodeResult | null> {
  const pending = pendingPureBLogins.get(targetEnv)
  if (!pending) return null

  const email = params.email.trim().toLowerCase()
  if (email && pending.email.trim().toLowerCase() !== email) {
    return { success: false, errCode: 400, errMsg: '验证邮箱与当前登录流程不一致' }
  }

  const body: Record<string, unknown> = {
    login_token: pending.loginToken
  }
  if (params.captchaToken) {
    body.captchaProvider = params.captchaProvider || 'turnstile'
    body.captchaToken = params.captchaToken
    if (params.captchaAction) body.captchaAction = params.captchaAction
  }

  const response = await pureBAuthRequest(`/v1/auth/login/${encodeURIComponent(pending.loginId)}/email/send-code`, body)
  if (response.status === 404 || response.status === 405 || response.status === 501) return null
  if (response.status >= 200 && response.status < 300) return { success: true }

  const raw = response.data ?? {}
  const data = normalizePureBAuthData(raw)
  const normalized = normalizePureBAuthError(raw, response.status)
  return {
    success: false,
    errCode: normalized.errCode,
    errMsg: normalized.errMsg,
    captcha: parseCaptchaRequirement({
      errCode: normalized.errCode,
      errMsg: normalized.errMsg,
      errDlt: normalized.errDlt,
      data,
      defaultAction: 'login_send_code'
    }) ?? undefined
  }
}

export async function login(params: LoginParams): Promise<LoginResult> {
  const cfg = loadConfig()
  const targetEnv = params.envMode || cfg.envMode || 'prod'
  const pureBResult = await tryPureBLogin(params, targetEnv)
  if (pureBResult) return pureBResult

  const preset = ENV_PRESETS[targetEnv] || ENV_PRESETS.prod
  const envCached = cfg.envDomains?.[targetEnv]
  const targetBaseUrl =
    (targetEnv === cfg.envMode ? cfg.apiBaseUrl : '') ||
    envCached?.apiBaseUrl ||
    preset.apiBaseUrl ||
    (targetEnv === cfg.envMode ? cfg.walletUrl : '') ||
    envCached?.walletUrl ||
    preset.walletUrl

  const { fullVersion } = getClientVersion(cfg)
  const body: Record<string, unknown> = {
    email: params.email ?? '',
    account: params.email ?? '',
    password: await buildLoginPassword(params.password, targetBaseUrl),
    platform: 2,
    areaCode: '+86',
    version: fullVersion,
    deviceID: getMachineId(),
    deviceType: 'phone'
  }

  // 仅在调用方明确提供了验证码时才附带。
  // 这里曾经无条件写死 emailCode: '666666'，导致首次登录（用户还没机会输入验证码）就带上了
  // 一个错误的验证码，服务端会返回「验证码错误」而不是 20016「需要安全验证」，
  // 前端拿不到验证要求，验证码弹窗自然永远弹不出来。
  if (params.emailCode) body.emailCode = params.emailCode
  if (params.googleCode) body.googleCode = params.googleCode
  if (params.captchaToken) {
    body.captchaProvider = params.captchaProvider || 'turnstile'
    body.captchaToken = params.captchaToken
    if (params.captchaAction) body.captchaAction = params.captchaAction
  }

  let response: any
  try {
    response = await requestSkipToken.post<any>('/account/login', body, { baseURL: targetBaseUrl })
  } catch (err: any) {
    if (err?.response?.status === 404) {
      console.log(`[API] /account/login 返回 404，降级尝试 /v1/user/login (${targetBaseUrl})...`)
      response = await requestSkipToken.post<any>('/v1/user/login', body, { baseURL: targetBaseUrl })
    } else {
      throw err
    }
  }
  const raw = response.data ?? {}

  // 统一规整兼容大驼峰/小驼峰；错误码统一收敛成 number，避免服务端返回字符串 "20016" 时判定失效
  const errCode = toNumber(raw.errCode ?? raw.ErrCode ?? raw.code ?? raw.Code)
    ?? (raw.data || raw.ResData ? 0 : -1)
  const errMsg = raw.errMsg ?? raw.ErrMsg ?? raw.msg ?? raw.message ?? (errCode === 0 ? '' : '未知错误')
  const errDlt = raw.errDlt ?? raw.ErrDlt ?? ''
  const rawData = (raw.data ?? raw.ResData ?? {}) as Record<string, unknown>

  // 对齐原生 LoginCredentialNormalizer.kt：拍平嵌套的 data.kbit 凭证字段
  const data = { ...rawData } as LoginResult['data']
  const nestedKbit = rawData?.kbit as Record<string, unknown> | undefined
  if (nestedKbit && typeof nestedKbit === 'object') {
    if (!data.kbitToken && typeof nestedKbit.token === 'string') {
      data.kbitToken = nestedKbit.token
    }
    if (!data.kbitAppKey && typeof nestedKbit.appKey === 'string') {
      data.kbitAppKey = nestedKbit.appKey
    }
    if (!data.kbitAppSecret && typeof nestedKbit.appSecret === 'string') {
      data.kbitAppSecret = nestedKbit.appSecret
    }
  }
  if (!data.appKey && typeof data.kbitAppKey === 'string') data.appKey = data.kbitAppKey
  if (!data.appSecret && typeof data.kbitAppSecret === 'string') data.appSecret = data.kbitAppSecret

  // 服务端要求二次安全验证时，把验证要求结构化透出给渲染进程
  let verify: VerifyRequirement | undefined
  if (errCode === ERR_NEED_SECURITY_VERIFY) {
    const parsed = parseVerifyRequirement(errDlt, params.email ?? '')
    if (parsed) {
      verify = parsed
    } else {
      // 报文里解析不出 verifiys（格式变更/字段缺失）时按邮箱验证兜底，
      // 保证前端仍能弹出验证码窗口而不是直接报「无法解析安全验证信息」
      console.warn('[API] 服务端要求安全验证但 errDlt 未解析出 verifiys，按邮箱验证兜底。errDlt:', errDlt)
      verify = { email: params.email ?? '', verifiys: [...DEFAULT_VERIFY_TYPES] }
    }
  }

  // 服务端要求 Cloudflare Turnstile 人机验证时，结构化透出给渲染进程弹窗处理
  const captcha =
    errCode !== 0
      ? parseCaptchaRequirement({
          errCode: raw.errCode ?? raw.ErrCode ?? raw.code ?? raw.Code,
          errMsg,
          errDlt,
          data: data && typeof data === 'object' ? (data as Record<string, unknown>) : undefined,
          defaultAction: 'password_login'
        }) ?? undefined
      : undefined

  return {
    errCode,
    errMsg,
    errDlt,
    data,
    verify,
    captcha
  }
}

export { getMachineId }

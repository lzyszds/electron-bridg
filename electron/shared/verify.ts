/**
 * 安全验证（邮箱验证码 / 谷歌验证器）的共享解析逻辑。
 * 主进程负责解析登录响应，渲染进程负责兜底与弹窗，两边共用同一份实现，
 * 避免出现「主进程认得出、渲染进程认不出」的分歧。
 */

/** 服务端错误码：登录需要二次安全验证 */
export const ERR_NEED_SECURITY_VERIFY = 20016

/** 服务端错误码：人机验证（对齐原生 CaptchaErrorCodes.kt） */
export const ERR_CAPTCHA_REQUIRED = 20027
export const ERR_CAPTCHA_INVALID = 20028
export const ERR_CAPTCHA_EXPIRED = 20029
export const ERR_CAPTCHA_PROVIDER_UNSUPPORTED = 20030
/** 账号或密码错误（配合 errDlt 中 needCaptcha=true） */
export const ERR_PASSWORD_WRONG = 20001
/** 密码错误次数过多已锁定（不拉起人机） */
export const ERR_PASSWORD_LOCKED = 20023

/** 验证方式：1 = 邮箱验证码 */
export const VERIFY_TYPE_EMAIL = '1'
/** 验证方式：2 = 谷歌验证器 */
export const VERIFY_TYPE_GOOGLE = '2'

/** 将旧数字编码与 Pure-B 语义值统一成弹窗使用的验证类型。 */
export function normalizeVerifyType(value: unknown): string {
  const normalized = String(value ?? '').trim().toLowerCase()
  if (['1', 'email', 'email_otp', 'email-code', 'emailcode'].includes(normalized)) {
    return VERIFY_TYPE_EMAIL
  }
  if (['2', 'google', 'totp', 'google_2fa', 'google2fa', 'google-code'].includes(normalized)) {
    return VERIFY_TYPE_GOOGLE
  }
  return normalized
}

/** 登录场景请求邮箱验证码时使用的业务类型 */
export const EMAIL_CODE_TYPE_LOGIN = 25

/** 钱包 `POST /v1/user/sendEmailCode` codeType -> captchaAction（对齐 Android CaptchaActions.forWalletCodeType） */
const WALLET_CAPTCHA_ACTIONS: Record<number, string> = {
  1: 'register_send_code',
  2: 'login_send_code',
  3: 'change_password_send_code',
  4: 'set_fund_password_send_code',
  5: 'change_fund_password_send_code',
  6: 'google2fa_send_code',
  7: 'withdraw_send_code',
  8: 'add_payment_send_code',
  9: 'update_payment_send_code',
  10: 'delete_payment_send_code',
  11: 'self_out_send_code',
  12: 'scan_pay_send_code',
  13: 'red_packet_send_code',
  14: 'transfer_send_code',
  15: 'wallet_to_contract_send_code',
  16: 'contract_to_wallet_send_code',
  17: 'phone_recharge_send_code',
  18: 'same_voice_send_code',
  19: 'quick_change_send_code',
  20: 'wallet_to_spot_send_code',
  21: 'spot_to_wallet_send_code',
  22: 'recharge_card_send_code',
  23: 'open_card_send_code',
  24: 'change_security_policy_send_code',
  25: 'new_device_send_code',
  26: 'token_exchange_send_code',
  27: 'get_card_confidential_send_code',
  28: 'open_pay_send_code',
  29: 'biometric_enroll_send_code'
}

export function getWalletCaptchaAction(codeType: number): string {
  return WALLET_CAPTCHA_ACTIONS[codeType] || `wallet_email_code_${codeType}`
}

/**
 * 服务端要求的安全验证。
 * 解析不出具体的 verifiys 时，按默认的邮箱验证兜底，保证弹窗一定能弹出。
 */
export interface VerifyRequirement {
  /** 接收验证码的邮箱 */
  email: string
  /** 验证方式列表，元素为 '1'(邮箱验证码) / '2'(谷歌验证器) */
  verifiys: string[]
}

/** 兜底验证方式：解析不出 verifiys 时按邮箱验证处理 */
export const DEFAULT_VERIFY_TYPES: string[] = [VERIFY_TYPE_EMAIL]

/**
 * 从 errDlt 中提取 verifiys。
 * 各环境报文写法不统一，这里兼容常见的几种：
 *   verifiys=1,2 | verifiys=1,2,email=xx@yy.com | verifiys="1,2" | verifiys=[1,2] | verifiys: 1|2
 */
function extractVerifiys(text: string): string[] {
  const m = text.match(/["']?verifiys["']?\s*[:=]\s*(\[[^\]]*\]|["'][^"']*["']|\d[\d,\s|]*)/i)
  if (!m) return []
  const raw = m[1]
  const types = raw
    .replace(/[\[\]"']/g, '')
    .split(/[\s,|;]+/)
    .map(normalizeVerifyType)
    .filter(Boolean)
  return Array.from(new Set(types))
}

/**
 * 从 errDlt 中提取邮箱，兼容 email=xx@yy.com / email: "xx@yy.com" / "email":"xx@yy.com"。
 * 必须含 @ 才认，避免把其他同名字段误当邮箱。
 */
function extractEmail(text: string): string {
  const m = text.match(/["']?email["']?\s*[:=]\s*["']?([^\s,;&"'}\]]+@[^\s,;&"'}\]]+)/i)
  return m?.[1] ?? ''
}

/**
 * 解析服务端下发的安全验证要求。
 * 未解析出 verifiys 时返回 null，由调用方决定是否按 DEFAULT_VERIFY_TYPES 兜底。
 */
export function parseVerifyRequirement(errDlt?: string, fallbackEmail = ''): VerifyRequirement | null {
  if (!errDlt) return null
  const verifiys = extractVerifiys(errDlt).map(normalizeVerifyType).filter(Boolean)
  if (verifiys.length === 0) return null
  return { verifiys: Array.from(new Set(verifiys)), email: extractEmail(errDlt) || fallbackEmail }
}

/**
 * Cloudflare Turnstile 人机验证要求。
 * 由服务端在需要人机验证 / token 无效 / token 过期时返回。
 */
export interface CaptchaRequirement {
  provider: string
  reason: 'required' | 'invalid' | 'expired'
  action: string
  siteKey?: string
  pageUrl?: string
  message?: string
}

function tryParseJsonObject(text?: string): Record<string, unknown> | null {
  if (!text) return null
  const trimmed = text.trim()
  if (!trimmed.startsWith('{')) return null
  try {
    const parsed = JSON.parse(trimmed)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function pickStringField(
  sources: Array<Record<string, unknown> | null | undefined>,
  keys: string[]
): string {
  for (const src of sources) {
    if (!src) continue
    for (const k of keys) {
      const val = src[k]
      if (typeof val === 'string' && val.trim()) return val.trim()
    }
  }
  return ''
}

function extractKV(text: string, keyPattern: string): string {
  const re = new RegExp(`["']?(?:${keyPattern})["']?\\s*[:=]\\s*["']?([^\\s,;&"'}\\]]+)`, 'i')
  return text.match(re)?.[1]?.trim() ?? ''
}

/**
 * 识别服务端响应是否要求 Cloudflare Turnstile 人机验证。
 * 兼容语义码（CAPTCHA_REQUIRED / CAPTCHA_INVALID / CAPTCHA_EXPIRED）、
 * 文案关键词（captcha / turnstile / 人机），并尽量提取 siteKey / action / pageUrl。
 */
export function parseCaptchaRequirement(input: {
  errCode?: number | string
  errMsg?: string
  errDlt?: string
  data?: Record<string, unknown>
  defaultAction?: string
}): CaptchaRequirement | null {
  const errCodeStr = String(input.errCode ?? '')
  const errCodeNum = Number(errCodeStr)
  const errMsg = String(input.errMsg ?? '')
  const errDlt = String(input.errDlt ?? '')
  const combined = `${errCodeStr} ${errMsg} ${errDlt}`

  // 密码锁定或不支持的 provider：直接不走人机
  if (errCodeNum === ERR_PASSWORD_LOCKED || errCodeNum === ERR_CAPTCHA_PROVIDER_UNSUPPORTED) return null
  const isUnsupported = /CAPTCHA_PROVIDER_UNSUPPORTED/i.test(combined)
  if (isUnsupported) return null

  const hasNeedCaptchaFlag = /needCaptcha\s*=\s*true/i.test(combined)
  const isCodeRequired = errCodeNum === ERR_CAPTCHA_REQUIRED
  const isCodeInvalid = errCodeNum === ERR_CAPTCHA_INVALID
  const isCodeExpired = errCodeNum === ERR_CAPTCHA_EXPIRED
  const isPasswordNeedCaptcha = errCodeNum === ERR_PASSWORD_WRONG && hasNeedCaptchaFlag

  const isExpired =
    isCodeExpired || /CAPTCHA_EXPIRED|timeout-or-duplicate|人机.{0,4}过期|验证码已过期/i.test(combined)
  const isInvalid =
    isCodeInvalid || /CAPTCHA_INVALID|invalid-input-response|人机.{0,4}(?:失败|无效)/i.test(combined)
  const isRequired =
    isCodeRequired ||
    isPasswordNeedCaptcha ||
    /CAPTCHA_REQUIRED|turnstile|cf-turnstile|cloudflare.{0,12}(?:captcha|verify|人机)|人机验证|人机校验/i.test(
      combined
    )

  if (!isExpired && !isInvalid && !isRequired) {
    // 兜底：若 data 里显式带了 captchaProvider/turnstileSiteKey/siteKey 且请求失败
    const d = input.data
    const hasExplicitCaptchaData = Boolean(
      d &&
        (String(d.captchaProvider ?? '').toLowerCase() === 'turnstile' ||
          d.turnstileSiteKey ||
          d.captchaSiteKey ||
          d.turnstileUrl ||
          d.captchaUrl)
    )
    if (!hasExplicitCaptchaData) return null
  }

  const parsedDlt = tryParseJsonObject(errDlt)
  const sources = [input.data, parsedDlt]

  const provider =
    pickStringField(sources, ['captchaProvider', 'captcha_provider', 'provider']) ||
    extractKV(errDlt, 'captchaProvider|captcha_provider|provider') ||
    'turnstile'

  const action =
    pickStringField(sources, ['captchaAction', 'captcha_action', 'action']) ||
    extractKV(errDlt, 'captchaAction|captcha_action|action') ||
    input.defaultAction ||
    'password_login'

  const siteKey =
    pickStringField(sources, ['siteKey', 'sitekey', 'captchaSiteKey', 'captcha_site_key', 'turnstileSiteKey']) ||
    extractKV(errDlt, 'siteKey|sitekey|captchaSiteKey|turnstileSiteKey') ||
    undefined

  const pageUrl =
    pickStringField(sources, ['captchaUrl', 'captcha_url', 'captchaPageUrl', 'turnstileUrl', 'turnstile_url']) ||
    extractKV(errDlt, 'captchaUrl|captchaPageUrl|turnstileUrl') ||
    undefined

  const reason: CaptchaRequirement['reason'] = isExpired
    ? 'expired'
    : isInvalid
      ? 'invalid'
      : 'required'

  return {
    provider: provider.toLowerCase(),
    reason,
    action,
    siteKey,
    pageUrl,
    message: errDlt || errMsg || '请完成 Cloudflare 人机验证'
  }
}

/** 格式化后端错误信息，避免 errDlt 已包含 errMsg 时出现重复文案 */
export function formatApiError(errMsg?: string, errDlt?: string, errCode?: number): string {
  const msg = (errMsg ?? '').trim()
  const dlt = (errDlt ?? '').trim()
  if (dlt) {
    if (!msg || dlt === msg || dlt.includes(msg)) return dlt
    return `${dlt} (${msg})`
  }
  if (msg) return msg
  if (errCode !== undefined) return `登录失败 (错误码: ${errCode})`
  return '登录失败，未获取到错误信息'
}

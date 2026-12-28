interface CaptchaRequirement {
  provider: string
  reason: 'required' | 'invalid' | 'expired'
  action: string
  siteKey?: string
  pageUrl?: string
  message?: string
}

interface AuthApi {
  login: (params: {
    email?: string
    password: string
    emailCode?: string
    googleCode?: string
    envMode?: string
    captchaProvider?: string
    captchaToken?: string
    captchaAction?: string
  }, env?: string) => Promise<{
    success: boolean
    data?: { token: string; refreshToken: string; expireTime: number; userID: string }
    errMsg?: string
    errCode?: number
    errDlt?: string
    /** errCode 为 20016 时服务端要求的安全验证 */
    verify?: { email: string; verifiys: string[] }
    /** 服务端要求 Cloudflare Turnstile 人机验证时返回 */
    captcha?: CaptchaRequirement
  }>
  solveCaptcha: (req: CaptchaRequirement) => Promise<{
    success: boolean
    provider?: string
    token?: string
    action?: string
    cancelled?: boolean
    errMsg?: string
  }>
  sendEmailCode: (params: {
    email: string
    codeType: number
    captchaProvider?: string
    captchaToken?: string
    captchaAction?: string
  }, env?: string) => Promise<{
    success: boolean
    errCode?: number
    errMsg?: string
    captcha?: CaptchaRequirement
  }>
  getToken: (env?: string) => Promise<string>
  isLoggedIn: (env?: string) => Promise<boolean>
  getAuthInfo: (env?: string) => Promise<{
    token: string
    refreshToken: string
    expireTime: number
    userID: string
    loginTime: string
    walletToken: string
    secretKey: string
    kbitToken: string
    chatToken: string
  }>
  getAuthTokens: (env?: string) => Promise<{
    token: string
    secretKey: string
    kbitToken: string
    chatToken: string
  }>
  getUserID: (env?: string) => Promise<string>
  logout: (env?: string) => void
}

/** 主进程暴露的配置 API */
interface ConfigApi {
  getConfig: () => Promise<AppConfig>
  setConfig: (patch: Partial<AppConfig>) => Promise<AppConfig>
  onConfigChanged: (callback: (cfg: AppConfig) => void) => () => void
}

interface EnvDomainConfig {
  h5BaseUrl: string
  walletUrl: string
  apiBaseUrl: string
  turnstileSiteKey?: string
  turnstilePageUrl?: string
}

interface AppConfig {
  envMode?: 'prod' | 'test' | 'local'
  localBackend?: 'prod' | 'test'
  webviewUrl: string
  apiBaseUrl: string
  walletUrl: string
  h5BaseUrl: string
  localH5BaseUrl?: string
  envDomains?: Partial<Record<'prod' | 'test' | 'local', EnvDomainConfig>>
  lastModuleId?: string
  locale: string
  withDebugParams: boolean
  appVersion?: string
  turnstileSiteKey?: string
  turnstilePageUrl?: string
  proxy: { enabled: boolean; url: string }
}

declare global {
  interface Window {
    auth: AuthApi
    appConfig: ConfigApi
  }
}

export {}

import { app } from 'electron'
import { join } from 'node:path'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

export type EnvMode = 'prod' | 'test' | 'local'

export interface EnvPreset {
  mode: EnvMode
  label: string
  tag: string
  h5BaseUrl: string
  walletUrl: string
  apiBaseUrl: string
  nodeConfigUrl: string
  nodeConfigContent: string
  turnstileSiteKey: string
  turnstilePageUrl: string
}

export const ENV_PRESETS: Record<EnvMode, EnvPreset> = {
  prod: {
    mode: 'prod',
    label: '正式环境 (main)',
    tag: 'PROD',
    h5BaseUrl: 'https://module.qlyngo.com',
    walletUrl: 'https://api.qlyngo.com',
    apiBaseUrl: 'https://chat.qlyngo.com/chat',
    nodeConfigUrl: 'https://qqlink.obs.ap-southeast-3.myhuaweicloud.com/configQQLink.txt',
    nodeConfigContent: 'qlyngo.com,qlyngo.com',
    turnstileSiteKey: '0x4AAAAAAGz0EbdXIzUBR5aH',
    turnstilePageUrl: 'https://module.qlyngo.com/captcha/turnstile.html'
  },
  test: {
    mode: 'test',
    label: '测试环境 (test)',
    tag: 'TEST',
    h5BaseUrl: 'https://module.vmorw.com',
    walletUrl: 'https://api.vmorw.com',
    apiBaseUrl: 'https://chat.vmorw.com/chat',
    nodeConfigUrl: 'https://qqlink.obs.ap-southeast-3.myhuaweicloud.com/configQQLinkTest.txt',
    nodeConfigContent: 'vmorw.com,vmorw.com',
    turnstileSiteKey: '0x4AAAAAAGEbVijwcWaoRx1p',
    turnstilePageUrl: 'https://module.vmorw.com/captcha/turnstile.html'
  },
  local: {
    mode: 'local',
    // 本地开发：H5 起在 8888，接口仍走测试环境（本地一般不提供钱包/Chat 服务）
    label: '本地开发 (local)',
    tag: 'LOCAL',
    h5BaseUrl: 'http://localhost:8888',
    walletUrl: 'https://api.vmorw.com',
    apiBaseUrl: 'https://chat.vmorw.com/chat',
    nodeConfigUrl: 'https://qqlink.obs.ap-southeast-3.myhuaweicloud.com/configQQLinkTest.txt',
    nodeConfigContent: 'vmorw.com,vmorw.com',
    turnstileSiteKey: '0x4AAAAAAGEbVijwcWaoRx1p',
    turnstilePageUrl: 'https://module.vmorw.com/captcha/turnstile.html'
  }
}

export interface EnvDomainConfig {
  h5BaseUrl: string
  walletUrl: string
  apiBaseUrl: string
  turnstileSiteKey?: string
  turnstilePageUrl?: string
}

export interface AppConfig {
  /** 运行环境模式：prod 正式环境 | test 测试环境全桥接 | local 本地开发 */
  envMode: EnvMode
  /** local 模式下实际使用的后端环境（账号与接口走它），默认 test */
  localBackend?: 'prod' | 'test'
  /** H5 镜像基础域名（如 https://module.qlyngo.com 或 https://module.vmorw.com 或 http://localhost:3000） */
  h5BaseUrl: string
  /** 本地开发 H5 基础地址（与正式/测试域名独立缓存，默认 http://localhost:8888） */
  localH5BaseUrl?: string
  /** 默认/最后访问的完整 URL */
  webviewUrl: string
  /** 默认/最后选中的模块 ID */
  lastModuleId?: string
  /** 语言前缀 */
  locale: string
  /** 是否附带调试参数 safeArea=50&vconsole=yes */
  withDebugParams: boolean
  /** 业务接口服务器地址（登录 API） */
  apiBaseUrl: string
  /** 钱包接口服务器地址（发送邮箱验证码等） */
  walletUrl: string
  /** 按环境持久化缓存的自定义域名，切环境或重启后不丢失 */
  envDomains?: Partial<Record<EnvMode, EnvDomainConfig>>
  /** 美股行情公共 WS 地址（私有地址由它推导为 /private） */
  usStockWsUrl: string
  /** 私有 WS 接入方标识（由 KeepBit 分配） */
  usStockWsApiKey: string
  /** 模拟的移动端客户端版本号（如 2.0.25，用于请求头 Version / Terminal-Version 与登录体 version） */
  appVersion: string
  /** Cloudflare Turnstile 站点公钥（后端未在错误响应中下发时兜底使用） */
  turnstileSiteKey?: string
  /** Cloudflare Turnstile 承载页 URL（如 https://static.qqlink.xxx/captcha/turnstile.html） */
  turnstilePageUrl?: string
  /** HTTP/HTTPS 代理 */
  proxy: {
    enabled: boolean
    url: string
  }
}

export const DEFAULT_CONFIG: AppConfig = {
  envMode: 'prod',
  h5BaseUrl: 'https://module.qlyngo.com',
  localH5BaseUrl: 'http://localhost:8888',
  webviewUrl: 'https://module.qlyngo.com/zh-hans/financial/usStocks?safeArea=50&vconsole=yes',
  lastModuleId: 'financial-usStocks',
  locale: 'zh-hans',
  withDebugParams: true,
  apiBaseUrl: 'https://chat.qlyngo.com/chat',
  walletUrl: 'https://api.qlyngo.com',
  usStockWsUrl: 'wss://wss.keepbit.xyz/v2/ws/public',
  usStockWsApiKey: 'kbappSys',
  appVersion: '2.0.25',
  turnstileSiteKey: '',
  turnstilePageUrl: '',
  proxy: {
    enabled: true,
    url: 'http://127.0.0.1:7890'
  }
}

let configPath = ''
let cached: AppConfig | null = null

function getPath(): string {
  if (!configPath) {
    configPath = join(app.getPath('userData'), 'app-config.json')
  }
  return configPath
}

function migrateLegacyH5Host(value: string): string {
  return value.replace(/module\.qqlink\.info/gi, 'module.qlyngo.com')
}

function isLocalOrigin(value: string): boolean {
  try {
    const host = new URL(value).hostname.toLowerCase()
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host)
    )
  } catch {
    return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(value)
  }
}

function normalizeLocalBaseUrl(value?: string): string {
  const cleaned = (value ?? '').trim().replace(/\/+$/, '')
  return cleaned || ENV_PRESETS.local.h5BaseUrl
}

export function normalizeAppVersion(value?: string): string {
  const cleaned = (value ?? '').trim().replace(/^android-/i, '').trim()
  return cleaned || DEFAULT_CONFIG.appVersion
}

export function getClientVersion(cfg?: AppConfig): { version: string; fullVersion: string } {
  const version = normalizeAppVersion(cfg?.appVersion ?? loadConfig().appVersion)
  return {
    version,
    fullVersion: `android-${version}`
  }
}

function sanitizeTurnstileSiteKey(envMode: EnvMode, value?: string): string {
  const cleaned = (value ?? '').trim()
  if (!cleaned) return ENV_PRESETS[envMode]?.turnstileSiteKey || ''
  // 防止切换环境时把另一环境的预设 siteKey 误写进当前环境缓存
  if (envMode === 'prod' && cleaned === ENV_PRESETS.test.turnstileSiteKey) {
    return ENV_PRESETS.prod.turnstileSiteKey
  }
  if (envMode !== 'prod' && cleaned === ENV_PRESETS.prod.turnstileSiteKey) {
    return ENV_PRESETS[envMode].turnstileSiteKey
  }
  return cleaned
}

function getDomainForEnv(
  envMode: EnvMode,
  envDomains?: Partial<Record<EnvMode, EnvDomainConfig>>
): EnvDomainConfig {
  const preset = ENV_PRESETS[envMode] || ENV_PRESETS.prod
  const saved = envDomains?.[envMode]
  return {
    h5BaseUrl: migrateLegacyH5Host(saved?.h5BaseUrl || preset.h5BaseUrl),
    walletUrl: saved?.walletUrl || preset.walletUrl,
    apiBaseUrl: saved?.apiBaseUrl || preset.apiBaseUrl,
    turnstileSiteKey: sanitizeTurnstileSiteKey(envMode, saved?.turnstileSiteKey),
    turnstilePageUrl: saved?.turnstilePageUrl || preset.turnstilePageUrl
  }
}

function merge(base: AppConfig, patch: Partial<AppConfig>): AppConfig {
  const prevEnvMode = base.envMode ?? 'prod'
  const envMode = patch.envMode ?? prevEnvMode
  const isModeChanged = Boolean(patch.envMode && patch.envMode !== prevEnvMode)

  const mergedEnvDomains: Partial<Record<EnvMode, EnvDomainConfig>> = {
    ...(base.envDomains ?? {}),
    ...(patch.envDomains ?? {})
  }

  // 切环境前先把旧环境的当前域名归档，避免来回切换时丢失旧环境的自定义域名（绝不把临时本地地址归档进线上环境）
  if (isModeChanged && !mergedEnvDomains[prevEnvMode]) {
    const prevBase = migrateLegacyH5Host(base.h5BaseUrl || ENV_PRESETS[prevEnvMode].h5BaseUrl)
    mergedEnvDomains[prevEnvMode] = {
      h5BaseUrl: prevEnvMode !== 'local' && isLocalOrigin(prevBase)
        ? ENV_PRESETS[prevEnvMode].h5BaseUrl
        : prevBase,
      walletUrl: base.walletUrl || ENV_PRESETS[prevEnvMode].walletUrl,
      apiBaseUrl: base.apiBaseUrl || ENV_PRESETS[prevEnvMode].apiBaseUrl,
      turnstileSiteKey: base.turnstileSiteKey || ENV_PRESETS[prevEnvMode].turnstileSiteKey,
      turnstilePageUrl: base.turnstilePageUrl || ENV_PRESETS[prevEnvMode].turnstilePageUrl
    }
  }

  const targetCached = getDomainForEnv(envMode, mergedEnvDomains)

  // 环境模式改变且 patch 未显式指定域名时，优先采用该环境已缓存的自定义域名，再回落预设
  const defaultH5Base = isModeChanged ? targetCached.h5BaseUrl : (base.h5BaseUrl ?? targetCached.h5BaseUrl)
  const defaultWallet = isModeChanged ? targetCached.walletUrl : (base.walletUrl ?? targetCached.walletUrl)
  const defaultApi = isModeChanged ? targetCached.apiBaseUrl : (base.apiBaseUrl ?? targetCached.apiBaseUrl)

  const h5BaseUrl = migrateLegacyH5Host(patch.h5BaseUrl ?? defaultH5Base)
  const walletUrl = patch.walletUrl ?? defaultWallet
  const apiBaseUrl = patch.apiBaseUrl ?? defaultApi
  const webviewUrl = migrateLegacyH5Host(patch.webviewUrl ?? base.webviewUrl)
  const localH5BaseUrl = normalizeLocalBaseUrl(
    patch.localH5BaseUrl ??
      (isLocalOrigin(h5BaseUrl) ? h5BaseUrl : undefined) ??
      base.localH5BaseUrl ??
      DEFAULT_CONFIG.localH5BaseUrl
  )

  // 仅当不是临时切本地 H5 时，把当前环境的域名同步写入 envDomains 缓存
  const isLocalTempH5 = envMode !== 'local' && isLocalOrigin(h5BaseUrl)

  mergedEnvDomains[envMode] = {
    h5BaseUrl: isLocalTempH5
      ? (mergedEnvDomains[envMode]?.h5BaseUrl || ENV_PRESETS[envMode].h5BaseUrl)
      : h5BaseUrl,
    walletUrl,
    apiBaseUrl,
    turnstileSiteKey: sanitizeTurnstileSiteKey(
      envMode,
      patch.turnstileSiteKey ?? mergedEnvDomains[envMode]?.turnstileSiteKey
    ),
    turnstilePageUrl: patch.turnstilePageUrl ?? mergedEnvDomains[envMode]?.turnstilePageUrl ?? ENV_PRESETS[envMode].turnstilePageUrl
  }

  for (const mode of ['prod', 'test', 'local'] as const) {
    if (mergedEnvDomains[mode]) {
      mergedEnvDomains[mode] = {
        ...mergedEnvDomains[mode]!,
        turnstileSiteKey: sanitizeTurnstileSiteKey(mode, mergedEnvDomains[mode]!.turnstileSiteKey)
      }
    }
  }

  return {
    envMode,
    localBackend: patch.localBackend ?? base.localBackend ?? 'test',
    h5BaseUrl,
    localH5BaseUrl,
    webviewUrl,
    lastModuleId: patch.lastModuleId ?? base.lastModuleId ?? 'financial-usStocks',
    locale: patch.locale ?? base.locale ?? 'zh-hans',
    withDebugParams: patch.withDebugParams ?? base.withDebugParams ?? true,
    apiBaseUrl,
    walletUrl,
    envDomains: mergedEnvDomains,
    usStockWsUrl: patch.usStockWsUrl ?? base.usStockWsUrl ?? DEFAULT_CONFIG.usStockWsUrl,
    usStockWsApiKey: patch.usStockWsApiKey ?? base.usStockWsApiKey ?? DEFAULT_CONFIG.usStockWsApiKey,
    appVersion: normalizeAppVersion(patch.appVersion ?? base.appVersion ?? DEFAULT_CONFIG.appVersion),
    turnstileSiteKey: sanitizeTurnstileSiteKey(
      envMode,
      patch.turnstileSiteKey ?? targetCached.turnstileSiteKey ?? base.turnstileSiteKey
    ),
    turnstilePageUrl: (patch.turnstilePageUrl ?? targetCached.turnstilePageUrl ?? base.turnstilePageUrl ?? '').trim(),
    proxy: { ...base.proxy, ...patch.proxy }
  }
}

export function loadConfig(): AppConfig {
  if (cached) return cached
  try {
    if (existsSync(getPath())) {
      const raw = JSON.parse(readFileSync(getPath(), 'utf-8'))
      cached = merge(DEFAULT_CONFIG, raw)
      if (cached.h5BaseUrl !== raw.h5BaseUrl || cached.webviewUrl !== raw.webviewUrl) {
        try {
          writeFileSync(getPath(), JSON.stringify(cached, null, 2))
        } catch {}
      }
    } else {
      cached = { ...DEFAULT_CONFIG }
    }
  } catch (e) {
    console.error('[Config] 读取失败，使用默认配置:', e)
    cached = { ...DEFAULT_CONFIG }
  }
  return cached
}

export function saveConfig(patch: Partial<AppConfig>): AppConfig {
  cached = merge(loadConfig(), patch)
  try {
    writeFileSync(getPath(), JSON.stringify(cached, null, 2), 'utf-8')
  } catch (e) {
    console.error('[Config] 保存失败:', e)
  }
  return cached
}

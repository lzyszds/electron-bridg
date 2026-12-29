/**
 * H5 模块清单定义（提取自 /Users/mac/newQQLink/qqlink_h5）
 */

export interface H5Module {
  id: string
  name: string
  category: 'financial' | 'asset' | 'business' | 'share' | 'activity' | 'dev'
  categoryName: string
  path: string
  description?: string
  icon: string
  defaultParams?: Record<string, string>
}

export interface ModuleCategory {
  id: H5Module['category']
  name: string
  icon: string
}

export const MODULE_CATEGORIES: ModuleCategory[] = [
  { id: 'financial', name: '金融行情', icon: '📈' },
  { id: 'asset', name: '资产交易', icon: '💳' },
  { id: 'business', name: '核心业务', icon: '🧩' },
  { id: 'share', name: '分享落地页', icon: '🔗' },
  { id: 'activity', name: '活动与邀请', icon: '🎁' },
  { id: 'dev', name: '支持与申诉', icon: '🛠️' }
]

export const H5_MODULES: H5Module[] = [
  // ===== 金融行情 =====
  {
    id: 'financial-usStocks',
    name: '美股行情',
    category: 'financial',
    categoryName: '金融行情',
    path: '/financial/usStocks',
    description: '美股自选、K线图表、持仓交易行情',
    icon: '📊'
  },

  // ===== 资产交易 =====
  {
    id: 'asset-trxBuy',
    name: '闪兑交易 (TRX)',
    category: 'asset',
    categoryName: '资产交易',
    path: '/trxBuy',
    description: '波场 TRX 快速闪兑买币',
    icon: '🔄'
  },
  {
    id: 'asset-tokenTransfer',
    name: '速汇',
    category: 'asset',
    categoryName: '资产交易',
    path: '/tokenTransfer',
    description: '法币币种速汇、收款人管理与汇款记录',
    icon: '💸'
  },
  {
    id: 'module-ucard',
    name: '新银行卡',
    category: 'asset',
    categoryName: '资产交易',
    path: '/module/ucard',
    description: '新版银行卡绑定、管理与账户出入金',
    icon: '🏧'
  },
  {
    id: 'asset-guarantee',
    name: '担保交易',
    category: 'asset',
    categoryName: '资产交易',
    path: '/guarantee',
    description: '点对点第三方信任担保中介',
    icon: '🛡️'
  },

  // ===== 核心业务 =====
  {
    id: 'module-vip',
    name: 'VIP 会员中心',
    category: 'business',
    categoryName: '核心业务',
    path: '/module/vip',
    description: '星轨会员等级、专属福利与特权',
    icon: '👑'
  },
  {
    id: 'module-vip-v2',
    name: 'VIP 中心首页 (v2)',
    category: 'business',
    categoryName: '核心业务',
    path: '/v2/module/vip',
    description: '新版 v2 VIP 中心首页路由',
    icon: '👑'
  },
  {
    id: 'module-scanCode',
    name: '扫码抽奖',
    category: 'business',
    categoryName: '核心业务',
    path: '/module/scanCode',
    description: '扫码参与活动与积分抽奖',
    icon: '🎁'
  },
  {
    id: 'module-join',
    name: '商家入驻',
    category: 'business',
    categoryName: '核心业务',
    path: '/module/join',
    description: '全球商家签约、接入与资质申请',
    icon: '🏪'
  },
  {
    id: 'module-reserveFund',
    name: '储备金证明',
    category: 'business',
    categoryName: '核心业务',
    path: '/module/reserveFund',
    description: '平台默克尔树资金 100% 储备公示',
    icon: '🏦'
  },
  {
    id: 'module-securityAudit',
    name: '安全审计',
    category: 'business',
    categoryName: '核心业务',
    path: '/module/securityAudit',
    description: '第三方知名安全公司智能合约审计',
    icon: '🔒'
  },

  // ===== 分享落地页 =====
  {
    id: 'share-user',
    name: '个人主页 / 加好友',
    category: 'share',
    categoryName: '分享落地页',
    path: '/module/share/shareUser',
    defaultParams: { user_id: '65488170' },
    description: '个人名片分享与扫码加好友页',
    icon: '👤'
  },
  {
    id: 'share-group',
    name: '群组分享',
    category: 'share',
    categoryName: '分享落地页',
    path: '/module/share/shareGroup',
    defaultParams: { group_id: '2364549636' },
    description: '群聊邀请与加群落地页',
    icon: '👥'
  },
  {
    id: 'share-meeting',
    name: '会议邀请',
    category: 'share',
    categoryName: '分享落地页',
    path: '/module/share/shareMeeting',
    defaultParams: { meetingId: '151932' },
    description: '音视频会议邀请落地页',
    icon: '📹'
  },
  {
    id: 'share-moment',
    name: '动态分享',
    category: 'share',
    categoryName: '分享落地页',
    path: '/module/share/shareMoment',
    defaultParams: { moment_id: '1796264231061783448' },
    description: '社区动态内容分享页',
    icon: '📝'
  },

  // ===== 活动与邀请 =====
  {
    id: 'activity-agentCenter',
    name: '邀请中心',
    category: 'activity',
    categoryName: '活动与邀请',
    path: 'https://agentcenter.qlyngo.com',
    description: '代理 / 邀请返佣中心 (独立域名)',
    icon: '🤝'
  },
  {
    id: 'activity-center',
    name: '活动中心',
    category: 'activity',
    categoryName: '活动与邀请',
    path: '/module/event',
    description: '限时/长期活动聚合、邀请活动与奖励进度',
    icon: '🎪'
  },
  {
    id: 'activity-vanitasNumber',
    name: '靓号商城',
    category: 'activity',
    categoryName: '活动与邀请',
    path: '/vanitasNumber',
    description: '稀缺 3~7 位顶级个性 QQLink 账号',
    icon: '🔢'
  },

  // ===== 支持与申诉 =====
  {
    id: 'dev-console',
    name: 'H5 Dev 调试页',
    category: 'dev',
    categoryName: '支持与申诉',
    path: '/dev',
    description: 'Nuxt 本地调试与桥接特性试验场',
    icon: '⚙️'
  },
  {
    id: 'support-feedback',
    name: '内测意见反馈',
    category: 'dev',
    categoryName: '支持与申诉',
    path: '/module/feedback',
    defaultParams: { showAppBar: '0' },
    description: '提交内测工单与产品体验反馈',
    icon: '💬'
  },
  {
    id: 'support-tradepwd-appeal',
    name: '资金密码申诉',
    category: 'dev',
    categoryName: '支持与申诉',
    path: '/module/iForget/tradepwd',
    description: '资金密码找回、曾用密码及实名申诉流程',
    icon: '🔐'
  },
  {
    id: 'support-tradepwd-appeal-v2',
    name: '申诉找回资金密码 (v2)',
    category: 'dev',
    categoryName: '支持与申诉',
    path: '/v2/module/iForget/tradepwd',
    description: '新版 v2 资金密码申诉找回路由',
    icon: '🔐'
  },
  {
    id: 'support-iForget',
    name: '登录密码申诉',
    category: 'dev',
    categoryName: '支持与申诉',
    path: '/module/iForget/password',
    description: '账号登录密码安全申诉与凭证重置',
    icon: '🔑'
  },
  {
    id: 'support-iForget-v2',
    name: '申诉找回登录密码 (v2)',
    category: 'dev',
    categoryName: '支持与申诉',
    path: '/v2/module/iForget/password',
    description: '新版 v2 登录密码申诉找回路由',
    icon: '🔑'
  },
  {
    id: 'support-banRecord',
    name: '封禁记录公示',
    category: 'dev',
    categoryName: '支持与申诉',
    path: '/module/banRecord',
    description: '违规账号公开公示列表',
    icon: '⚠️'
  }
]

/**
 * 常用环境预设
 */
export const BASE_URL_PRESETS = [
  { label: '正式环境 (module.qlyngo.com)', value: 'https://module.qlyngo.com' },
  { label: '旧正式环境 (module.qqlink.live)', value: 'https://module.qqlink.live' },
  { label: '测试环境 (module.vmorw.com)', value: 'https://module.vmorw.com' },
  { label: '本地 Vite 开发', value: 'http://localhost:8888' }
]

export type EnvMode = 'prod' | 'test' | 'local'

/** 本地模式下实际使用的后端环境：本地只提供 H5，账号与接口要选正式或测试 */
export type LocalBackend = 'prod' | 'test'

export interface EnvPresetItem {
  mode: EnvMode
  label: string
  shortLabel: string
  tag: string
  h5BaseUrl: string
  walletUrl: string
  apiBaseUrl: string
  turnstileSiteKey: string
  turnstilePageUrl: string
  desc: string
}

export const ENV_MODES: Record<EnvMode, EnvPresetItem> = {
  prod: {
    mode: 'prod',
    label: '正式环境 (main)',
    shortLabel: '正式',
    tag: 'MAIN',
    h5BaseUrl: 'https://module.qlyngo.com',
    walletUrl: 'https://api.qlyngo.com',
    apiBaseUrl: 'https://chat.qlyngo.com/chat',
    turnstileSiteKey: '0x4AAAAAAGz0EbdXIzUBR5aH',
    turnstilePageUrl: 'https://module.qlyngo.com/captcha/turnstile.html',
    desc: '正式环境新版 H5，走宿主 proxy 鉴权与签名'
  },
  test: {
    mode: 'test',
    label: '测试环境 (test)',
    shortLabel: '测试',
    tag: 'TEST',
    h5BaseUrl: 'https://module.vmorw.com',
    walletUrl: 'https://api.vmorw.com',
    apiBaseUrl: 'https://chat.vmorw.com/chat',
    turnstileSiteKey: '0x4AAAAAAGEbVijwcWaoRx1p',
    turnstilePageUrl: 'https://module.vmorw.com/captcha/turnstile.html',
    desc: '全新 SPA 架构，全方面接口代理桥接 (Proxy / NodeConfig / Ws)'
  },
  local: {
    mode: 'local',
    label: '本地开发 (local)',
    shortLabel: '本地',
    tag: 'LOCAL',
    h5BaseUrl: 'http://localhost:8888',
    // 本地只跑 H5，接口仍指向测试环境，避免本地没有钱包/Chat 服务
    walletUrl: 'https://api.vmorw.com',
    apiBaseUrl: 'https://chat.vmorw.com/chat',
    turnstileSiteKey: '0x4AAAAAAGEbVijwcWaoRx1p',
    turnstilePageUrl: 'https://module.vmorw.com/captcha/turnstile.html',
    desc: '本地 Vite 起的 H5（localhost:8888），接口仍走测试环境'
  }
}

/**
 * 根据基础 URL、路径、语言和调试参数拼接完整访问地址
 */
export function buildModuleUrl(
  baseUrl: string,
  path: string,
  locale: string = 'zh-hans',
  withDebugParams: boolean = true,
  defaultParams?: Record<string, string>
): string {
  const isAbsolute = /^https?:\/\//i.test(path)
  const cleanBase = (baseUrl || 'https://module.qlyngo.com').replace(/\/+$/, '')
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  const prefix = locale ? `/${locale}` : ''
  const fullUrlStr = isAbsolute ? path : `${cleanBase}${prefix}${cleanPath}`

  try {
    const url = new URL(fullUrlStr)
    if (defaultParams) {
      for (const [k, v] of Object.entries(defaultParams)) {
        if (!url.searchParams.has(k)) {
          url.searchParams.set(k, v)
        }
      }
    }
    if (!url.searchParams.has('channel')) {
      url.searchParams.set('channel', 'qqlink')
    }
    if (withDebugParams) {
      if (!url.searchParams.has('safeArea')) {
        url.searchParams.set('safeArea', '50')
      }
      if (!url.searchParams.has('vconsole')) {
        url.searchParams.set('vconsole', 'yes')
      }
    } else {
      // 不勾选调试参数时显式下发 safeArea=0：
      // H5 的 CustomMobileHeader 只认 safeArea 决定顶部留白，参数缺失会回落到本地缓存里的旧值（如 50），
      // 所以这里不能简单省略，必须钉成 0。
      url.searchParams.set('safeArea', '0')
    }
    return url.toString()
  } catch {
    // 降级返回
    const qs = withDebugParams ? '?channel=qqlink&safeArea=50&vconsole=yes' : '?channel=qqlink&safeArea=0'
    return `${fullUrlStr}${qs}`
  }
}

/** 是否为空白页 / 未完成导航地址（绝不能写回 url state，否则会被拼上 channel 死循环） */
export function isBlankUrl(urlStr: string): boolean {
  if (!urlStr) return true
  const lower = urlStr.toLowerCase()
  return lower === 'about:blank' || lower.startsWith('about:')
}

/** 判断是否为本地开发地址（localhost / 127.0.0.1 / 0.0.0.0 / 常见内网 IP） */
export function isLocalUrl(urlStr: string): boolean {
  if (!urlStr) return false
  try {
    const host = new URL(urlStr).hostname.toLowerCase()
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0') return true
    // 常见局域网 IP 段（192.168.x.x / 10.x.x.x / 172.16-31.x.x）
    if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host)) return true
    return false
  } catch {
    return false
  }
}

/** 仅替换 URL 的 origin（协议+域名+端口），保留当前的 path / query / hash */
export function replaceUrlOrigin(currentUrl: string, targetBaseUrl: string): string | null {
  if (!currentUrl || isBlankUrl(currentUrl) || !targetBaseUrl) return null
  try {
    const cur = new URL(currentUrl)
    const target = new URL(targetBaseUrl)
    // 独立域名模块（如邀请中心）不强行替换 origin
    const isStandaloneModule = H5_MODULES.some((m) => {
      if (!/^https?:\/\//i.test(m.path)) return false
      try {
        return new URL(m.path).hostname.toLowerCase() === cur.hostname.toLowerCase()
      } catch {
        return false
      }
    })
    if (isStandaloneModule) return null

    cur.protocol = target.protocol
    cur.hostname = target.hostname
    cur.port = target.port

    // A local H5 base may include a mounted prefix such as `/h5`; preserve it
    // when switching origins instead of navigating back to the server root.
    const targetBasePath = target.pathname.replace(/\/+$/, '')
    const currentPath = cur.pathname || '/'
    if (targetBasePath && targetBasePath !== '/') {
      if (currentPath !== targetBasePath && !currentPath.startsWith(`${targetBasePath}/`)) {
        cur.pathname = `${targetBasePath}${currentPath.startsWith('/') ? currentPath : `/${currentPath}`}`
      }
    } else if (currentPath === '/h5' || currentPath.startsWith('/h5/')) {
      cur.pathname = currentPath.slice('/h5'.length) || '/'
    }
    return withAppChannel(cur.toString())
  } catch {
    return null
  }
}

/** 按路径边界精确匹配模块，避免 /device 误匹配 /dev */
export function matchModuleByUrl(urlStr: string, modules: H5Module[] = H5_MODULES): H5Module | undefined {
  if (!urlStr || isBlankUrl(urlStr)) return undefined
  try {
    const u = new URL(urlStr)
    const pathname = u.pathname
    const sorted = [...modules].sort((a, b) => b.path.length - a.path.length)
    for (const mod of sorted) {
      if (/^https?:\/\//i.test(mod.path)) {
        try {
          if (new URL(mod.path).hostname.toLowerCase() === u.hostname.toLowerCase()) {
            return mod
          }
        } catch {
          // 忽略
        }
        continue
      }
      const cleanPath = mod.path.startsWith('/') ? mod.path : `/${mod.path}`
      const idx = pathname.indexOf(cleanPath)
      if (idx === -1) continue
      const afterChar = pathname[idx + cleanPath.length]
      // 必须落在路径边界（结束或下一个 /）
      if (afterChar === undefined || afterChar === '/') {
        return mod
      }
    }
  } catch {
    // 忽略
  }
  return undefined
}

/** 解析地址栏输入：支持完整 URL、localhost:port、局域网 IP、以及相对路径 */
export function resolveAddressBarInput(
  rawInput: string,
  baseUrl: string,
  locale: string = 'zh-hans',
  withDebugParams: boolean = true
): string {
  const target = rawInput.trim()
  if (!target) return ''
  // 已经是完整协议 URL
  if (/^https?:\/\//i.test(target)) {
    return target
  }
  // 相对路径（以 / 开头）
  if (target.startsWith('/')) {
    const cleanBase = (baseUrl || 'https://module.qlyngo.com').replace(/\/+$/, '')
    // 如果已经带有语言前缀（如 /zh-hans/... 或 /en/... 或 /zh-hant/...），直接拼到 base 后
    const hasLocalePrefix = /^\/(zh-hans|zh-hant|en)(\/|$)/i.test(target)
    if (hasLocalePrefix) {
      return withAppChannel(`${cleanBase}${target}`)
    }
    // 否则按 buildModuleUrl 规则补齐 locale 和调试参数
    const [pathAndQuery, hash] = target.split('#')
    const [pathPart, queryPart] = pathAndQuery.split('?')
    let built = buildModuleUrl(cleanBase, pathPart || '/', locale, withDebugParams)
    try {
      const u = new URL(built)
      if (queryPart) {
        const extra = new URLSearchParams(queryPart)
        extra.forEach((v, k) => u.searchParams.set(k, v))
      }
      if (hash) u.hash = hash
      built = u.toString()
    } catch {
      // 忽略
    }
    return built
  }
  // localhost / 127.0.0.1 / 0.0.0.0 / 内网 IP（默认走 http://）
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)(:\d+)?(\/|$)/i.test(target)) {
    return `http://${target}`
  }
  return `https://${target}`
}

/** 补齐 App 渠道参数，让线上 H5 在桥注入前也走 shouldUseNativeProxy */
export function withAppChannel(urlStr: string): string {
  if (isBlankUrl(urlStr)) return urlStr
  try {
    const url = new URL(urlStr)
    if (!url.searchParams.has('channel')) {
      url.searchParams.set('channel', 'qqlink')
    }
    return url.toString()
  } catch {
    return urlStr
  }
}

/** 判断 URL 是否属于当前环境（兼容用户自定义的 h5BaseUrl，避免自定义域名被当成脏地址重置） */
export function isUrlForEnv(urlStr: string, mode: EnvMode, customBaseUrl?: string): boolean {
  try {
    const host = new URL(urlStr).hostname.toLowerCase()
    const isLocal = isLocalUrl(urlStr)
    if (mode === 'local') return isLocal
    if (isLocal) return false

    if (customBaseUrl) {
      try {
        const customHost = new URL(customBaseUrl).hostname.toLowerCase()
        if (customHost && host === customHost) return true
      } catch {
        // 忽略非法 customBaseUrl
      }
    }

    // 独立域名模块（如邀请中心 agentcenter.qlyngo.com）允许直接复用
    if (
      H5_MODULES.some((m) => {
        if (!/^https?:\/\//i.test(m.path)) return false
        try {
          return new URL(m.path).hostname.toLowerCase() === host
        } catch {
          return false
        }
      })
    ) {
      return true
    }

    if (mode === 'test') return host.endsWith('vmorw.com')
    // 正式环境默认 module.qlyngo.com
    return host === 'module.qlyngo.com' || host.endsWith('.qlyngo.com')
  } catch {
    return false
  }
}

/** 把当前环境的 H5 / 钱包 / Chat 地址一并写入主进程，避免 getNodeConfig 仍读旧环境 */
export function envPresetPatch(mode: EnvMode): {
  envMode: EnvMode
  h5BaseUrl: string
  walletUrl: string
  apiBaseUrl: string
} {
  const preset = ENV_MODES[mode]
  return {
    envMode: mode,
    h5BaseUrl: preset.h5BaseUrl,
    walletUrl: preset.walletUrl,
    apiBaseUrl: preset.apiBaseUrl
  }
}

/**
 * 从完整 URL 中提取模块纯相对路径（剥除 locale 前缀与 query 参数）
 */
export function extractModulePath(urlStr: string, locale: string = 'zh-hans'): string {
  try {
    const u = new URL(urlStr)
    let pathname = u.pathname
    const localePrefix = `/${locale}`
    if (pathname.startsWith(localePrefix)) {
      pathname = pathname.substring(localePrefix.length)
    }
    return pathname || '/'
  } catch {
    return '/'
  }
}

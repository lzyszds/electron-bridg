import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { WebviewTag } from 'electron'
import { useBridgeStore } from './store/useBridgeStore'
import { defaultBridgeConfig } from './bridge/types'
import { useLogStore, extractBizError } from './store/useLogStore'
import { getDeviceProfile, DEVICE_PROFILES } from './bridge/device-profiles'
import { JsBridge, type JsBridgeEvent } from './bridge/jsbridge'
import { registerHandlers } from './bridge/handlers'
import { webviewBridgeSdk, webviewPolyfills } from './bridge/sdk'
import { EcoOpenSdkBridge, type EcoBridgeEvent } from './bridge/ecoBridge'
import { ECO_SDK_SHIM_CODE } from './bridge/ecoSdk'
import { LogPanel } from './components/LogPanel'
import { SettingsDialog, type AppConfig } from './components/SettingsDialog'
import {
  H5_MODULES,
  MODULE_CATEGORIES,
  buildModuleUrl,
  isUrlForEnv,
  isLocalUrl,
  isBlankUrl,
  withAppChannel,
  replaceUrlOrigin,
  matchModuleByUrl,
  resolveAddressBarInput,
  ENV_MODES,
  type H5Module,
  type EnvMode
} from './config/modules'
import {
  loadCustomModules,
  saveCustomModules,
  parseParamsText,
  normalizeModulePath,
  type CustomModuleInput
} from './lib/customModules'
import { ModulePicker } from './components/ModulePicker'
import { EcoAppPicker, ecoAppKey } from './components/EcoAppPicker'
import type { EcoAppItemDTO } from '../electron/shared/bridge'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger
} from './components/ui/select'
import LoginPage from './components/LoginPage'
import PaymentPasswordDialog, {
  type PaymentPasswordRequest
} from './components/PaymentPasswordDialog'
import SecurityVerifyDialog from './components/SecurityVerifyDialog'
import { loadSavedAccountsSync } from './lib/savedAccounts'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Copy,
  Check,
  Terminal,
  Settings,
  Power,
  Code,
  Bug,
  Smartphone,
  Globe,
  CornerDownLeft,
  X
} from 'lucide-react'
import { cn } from './lib/utils'

type PageState = 'checking' | 'login' | 'main'

/** 记录「用户主动退出登录」的环境，避免重启后被残留 token 自动带回主页 */
const LOGGED_OUT_KEY = 'qqlink_logged_out_env'

/** 本地 H5 开关标记：开启时 H5 走 localhost:8888，账号与接口仍由 envMode 决定 */
const LOCAL_ENABLED_KEY = 'qqlink_local_enabled'

/** 鼠标转触摸模拟开关标记：默认开启，方便用桌面鼠标直接拖测 VanPullRefresh 等触摸交互 */
const TOUCH_EMULATION_KEY = 'qqlink_touch_emulation'

/** 桥接协议模式：legacy 原生内部桥（WebViewJSBridge） | eco 开放平台 WebView SDK（QQLinkEcoNative） */
type BridgeMode = 'legacy' | 'eco'
const BRIDGE_MODE_KEY = 'qqlink_bridge_mode'
const ACTIVE_ECO_APP_KEY = 'qqlink_eco_app_id'

function App() {
  const [pageState, setPageState] = useState<PageState>('checking')
  const [userID, setUserID] = useState('')

  const webviewRef = useRef<WebviewTag | null>(null)
  /**
   * webview 的初始地址（只取第一次进入主界面时的 url）
   *
   * <webview> 的 src 是受控属性：React 每次重渲染都可能比较 src，配合前面
   * navigateToEnvModule/handleSelectModule 已经手动 loadURL，会出现「加载两次、画面闪两次」。
   * 这里固定住初始值，之后一切导航都只走 loadURL。
   */
  const initialWebviewUrlRef = useRef<string>('')
  const bridgeRef = useRef<JsBridge | null>(null)
  const ecoBridgeRef = useRef<EcoOpenSdkBridge | null>(null)
  const bridgeCallStartRef = useRef<Map<string, number>>(new Map())
  const preloadPathRef = useRef<string>('')
  const [preloadPath, setPreloadPath] = useState('')
  const [ecoPreloadPath, setEcoPreloadPath] = useState('')
  const [bridgeMode, setBridgeMode] = useState<BridgeMode>(() =>
    localStorage.getItem(BRIDGE_MODE_KEY) === 'eco' ? 'eco' : 'legacy'
  )
  // 生态开放平台应用列表（仅在 eco 模式下从 GET /v1/app/list 获取）
  const [ecoApps, setEcoApps] = useState<EcoAppItemDTO[]>([])
  const [ecoAppsLoading, setEcoAppsLoading] = useState<boolean>(false)
  const [ecoAppsError, setEcoAppsError] = useState<string>('')
  const [activeEcoAppKey, setActiveEcoAppKey] = useState<string>(
    () => localStorage.getItem(ACTIVE_ECO_APP_KEY) || ''
  )
  const ecoAppsRef = useRef<EcoAppItemDTO[]>(ecoApps)
  ecoAppsRef.current = ecoApps
  const activeEcoAppKeyRef = useRef<string>(activeEcoAppKey)
  activeEcoAppKeyRef.current = activeEcoAppKey
  const ecoAppsInflightRef = useRef<Promise<EcoAppItemDTO[]> | null>(null)

  const [url, setUrl] = useState('')
  const [inputUrl, setInputUrl] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [canGoBack, setCanGoBack] = useState(false)
  const [canGoForward, setCanGoForward] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [bridgeReady, setBridgeReady] = useState(false)
  const [paymentRequest, setPaymentRequest] = useState<PaymentPasswordRequest | null>(null)
  const paymentResolverRef = useRef<((pin: string | null) => void) | null>(null)
  const [ecoVerifyRequest, setEcoVerifyRequest] = useState<{
    email: string
    verifiys: string[]
    emailCodeType: number
    error?: string
  } | null>(null)
  const ecoVerifyResolverRef = useRef<
    ((res: { emailCode?: string; googleCode?: string } | null) => void) | null
  >(null)
  /** 非阻塞鉴权异常提示条：仅提醒，不强制退出登录 */
  const [authWarning, setAuthWarning] = useState<{
    reason: string
    count: number
  } | null>(null)

  const settlePayment = useCallback((pin: string | null) => {
    const resolve = paymentResolverRef.current
    paymentResolverRef.current = null
    setPaymentRequest(null)
    resolve?.(pin)
  }, [])

  const settleEcoVerify = useCallback((res: { emailCode?: string; googleCode?: string } | null) => {
    const resolve = ecoVerifyResolverRef.current
    ecoVerifyResolverRef.current = null
    setEcoVerifyRequest(null)
    resolve?.(res)
  }, [])

  // 模块切换与环境记忆状态
  const [envMode, setEnvMode] = useState<EnvMode>('prod')
  const [currentModuleId, setCurrentModuleId] = useState<string>('financial-usStocks')
  const [customModules, setCustomModules] = useState<H5Module[]>(() => loadCustomModules())
  const allModules = useMemo(() => [...H5_MODULES, ...customModules], [customModules])
  const allModulesRef = useRef<H5Module[]>(allModules)
  allModulesRef.current = allModules
  const [currentBaseUrl, setCurrentBaseUrl] = useState<string>('https://module.qlyngo.com')
  const [localBaseUrl, setLocalBaseUrl] = useState<string>(ENV_MODES.local.h5BaseUrl)
  const [locale, setLocale] = useState<string>('zh-hans')
  const [withDebugParams, setWithDebugParams] = useState<boolean>(true)
  const [showLogPanel, setShowLogPanel] = useState<boolean>(true)
  const [copied, setCopied] = useState<boolean>(false)
  const [zoom, setZoom] = useState<number>(0.82)
  const [useSafeArea, setUseSafeArea] = useState<boolean>(false)
  const [touchEmulation, setTouchEmulation] = useState<boolean>(
    () => localStorage.getItem(TOUCH_EMULATION_KEY) !== '0'
  )
  const touchEmulationRef = useRef<boolean>(touchEmulation)
  touchEmulationRef.current = touchEmulation

  const urlRef = useRef<string>('')
  urlRef.current = url
  const envModeRef = useRef<EnvMode>(envMode)
  envModeRef.current = envMode
  const isAddressFocusedRef = useRef<boolean>(false)
  const lastSyncedUrlRef = useRef<string>('')
  const lastSyncedModuleIdRef = useRef<string>('')

  const handleCopyUrl = useCallback(() => {
    if (!url) return
    navigator.clipboard.writeText(url)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }, [url])

  const bridgeConfig = useBridgeStore()
  const addLog = useLogStore((s) => s.addLog)
  const updateLogByCallId = useLogStore((s) => s.updateLogByCallId)

  const applyTouchEmulation = useCallback(
    async (enabled: boolean, silent: boolean = false) => {
      const wv = webviewRef.current
      if (!wv || !window.bridge?.setTouchEmulation) return
      let wcId: number
      try {
        wcId = wv.getWebContentsId()
      } catch {
        return
      }
      const res = await window.bridge.setTouchEmulation(wcId, enabled)
      if (res?.error) {
        if (!silent) {
          addLog({
            source: 'system',
            level: 'warn',
            message: `触控模拟${enabled ? '开启' : '关闭'}失败：${res.error}`
          })
        }
        setTouchEmulation(Boolean(res.enabled))
        return
      }
      setTouchEmulation(Boolean(res?.enabled))
    },
    [addLog]
  )

  const handleToggleTouchEmulation = useCallback(() => {
    const next = !touchEmulationRef.current
    localStorage.setItem(TOUCH_EMULATION_KEY, next ? '1' : '0')
    void applyTouchEmulation(next)
  }, [applyTouchEmulation])

  useEffect(() => {
    if (!window.bridge?.onTouchEmulationState) return
    return window.bridge.onTouchEmulationState((payload) => {
      if (!payload.enabled) {
        setTouchEmulation(false)
        addLog({
          source: 'system',
          level: 'system',
          message:
            payload.reason === 'replaced_by_devtools' || payload.reason === 'target_closed'
              ? '触控模拟已自动关闭（打开 H5 调试控制台会接管调试通道）'
              : `触控模拟已断开${payload.reason ? `（${payload.reason}）` : ''}`
        })
      }
    })
  }, [addLog])

  const device = getDeviceProfile(bridgeConfig.deviceId)
  const userAgent = bridgeConfig.customUserAgent || device.userAgent

  // ===== 同步 Token 并恢复上次访问的模块与路径 =====
  const syncTokensAndEnterMain = useCallback(
    async (uid: string, curEnv?: EnvMode) => {
      const mode = curEnv || envMode
      // 登录成功（含自动登录）后解除「已主动退出」标记
      localStorage.removeItem(LOGGED_OUT_KEY)
      setUserID(uid)
      try {
        const tokens = await window.auth.getAuthTokens(mode)
        useBridgeStore.getState().setAuth('token', tokens.token)
        useBridgeStore.getState().setAuth('secretKey', tokens.secretKey)
        useBridgeStore.getState().setAuth('imToken', tokens.kbitToken)
        useBridgeStore.getState().setAuth('chatToken', tokens.chatToken)
        useBridgeStore.getState().setAuth('userID', uid)
        // 登录/自动登录拿到的是最新凭据：立刻归档到该环境名下，
        // 后续本地开关、环境切换都从这里取，避免用到上一套旧 token
        useBridgeStore.getState().setAuthForEnv(mode, useBridgeStore.getState().auth)
        addLog({
          source: 'system',
          level: 'system',
          message: `已载入【${ENV_MODES[mode].label}】账号凭据 (userID: ${uid})`
        })
      } catch (e) {
        console.warn('[App] 注入 token 异常:', e)
      }

      let targetEnv: EnvMode = mode
      let targetBase = ENV_MODES[mode].h5BaseUrl
      let targetLocalBase = ENV_MODES.local.h5BaseUrl
      let targetLocale = 'zh-hans'
      let targetDebug = true
      let targetModId = 'financial-usStocks'
      let targetUrl = ''

      try {
        const cfg = await window.appConfig.getConfig()
        if (cfg.localH5BaseUrl) {
          targetLocalBase = cfg.localH5BaseUrl
        }
        const cachedBase =
          cfg.envDomains?.[mode]?.h5BaseUrl ||
          (cfg.envMode === mode && cfg.h5BaseUrl && !isLocalUrl(cfg.h5BaseUrl) ? cfg.h5BaseUrl : '')
        if (cachedBase) targetBase = cachedBase
        if (cfg.locale) targetLocale = cfg.locale
        if (cfg.withDebugParams !== undefined) targetDebug = cfg.withDebugParams
        if (cfg.lastModuleId) targetModId = cfg.lastModuleId
        if (cfg.webviewUrl && isUrlForEnv(cfg.webviewUrl, mode, targetBase) && !isBlankUrl(cfg.webviewUrl)) {
          targetUrl = cfg.webviewUrl
        }
      } catch {
        // 忽略
      }

      const localLastUrl = localStorage.getItem('qqlink_last_visited_url')
      const localLastMod = localStorage.getItem('qqlink_last_module_id')
      if (localLastUrl && isUrlForEnv(localLastUrl, mode, targetBase) && !isBlankUrl(localLastUrl)) {
        targetUrl = localLastUrl
      }
      if (localLastMod) targetModId = localLastMod

      // 自动登录成功：写入该环境对应的 token，并归档，供本地模式复用
      try {
        const saved = useBridgeStore.getState().getAuthForEnv(mode)
        if (saved && saved.userID) {
          ;(['token', 'secretKey', 'imToken', 'chatToken', 'userID'] as const).forEach((k) => {
            if (saved[k] && saved[k] !== useBridgeStore.getState().auth[k]) {
              useBridgeStore.getState().setAuth(k, saved[k])
            }
          })
        }
      } catch {
        // 忽略
      }

      // 本地开关是并联的：进入主界面时若它开着，H5 来源使用已记忆的本地地址（默认 localhost:8888），
      // 否则会出现「环境显示测试+本地，地址栏却是线上域名」的矛盾状态
      const localOn = localStorage.getItem(LOCAL_ENABLED_KEY) === '1'
      if (localOn) {
        if (localLastUrl && isLocalUrl(localLastUrl)) {
          try {
            targetLocalBase = new URL(localLastUrl).origin
          } catch {
            // 忽略
          }
          targetUrl = localLastUrl
        }
        targetBase = targetLocalBase
        // 上次访问的是线上域名就不复用了，按本地域名重拼
        if (targetUrl && /^https?:\/\//i.test(targetUrl) && !isLocalUrl(targetUrl)) {
          targetUrl = ''
        }
      }

      setEnvMode(targetEnv)
      setLocalBaseUrl(targetLocalBase)
      setCurrentBaseUrl(targetBase)
      setLocale(targetLocale)
      setWithDebugParams(targetDebug)
      setCurrentModuleId(targetModId)

      // 跨环境留下的无效地址按当前环境（含自定义域名）重拼
      if (!targetUrl || !isUrlForEnv(targetUrl, localOn ? 'local' : mode, targetBase) || isBlankUrl(targetUrl)) {
        const mod = allModulesRef.current.find((m) => m.id === targetModId) || H5_MODULES[0]
        targetUrl = withAppChannel(
          buildModuleUrl(targetBase, mod.path, targetLocale, targetDebug, mod.defaultParams)
        )
      } else {
        targetUrl = withAppChannel(targetUrl)
      }

      const matched = matchModuleByUrl(targetUrl, allModulesRef.current)
      if (matched) {
        targetModId = matched.id
        setCurrentModuleId(matched.id)
      }

      lastSyncedUrlRef.current = targetUrl
      lastSyncedModuleIdRef.current = targetModId
      localStorage.setItem('qqlink_env_mode', mode)
      localStorage.setItem('qqlink_last_visited_url', targetUrl)
      localStorage.setItem('qqlink_last_module_id', targetModId)
      try {
        // 只同步 envMode 与最近访问地址，不覆盖用户已缓存的自定义 h5BaseUrl / walletUrl / apiBaseUrl
        await window.appConfig?.setConfig({
          envMode: mode,
          localH5BaseUrl: targetLocalBase,
          ...(localOn ? { h5BaseUrl: targetLocalBase } : {}),
          lastModuleId: targetModId,
          webviewUrl: targetUrl
        })
      } catch {
        // 忽略
      }

      // 进入主界面时锁定 webview 的初始地址（此前为空则记录本次）
      if (!initialWebviewUrlRef.current) {
        initialWebviewUrlRef.current = withAppChannel(targetUrl)
      }
      setUrl(targetUrl)
      setInputUrl(targetUrl)
      setPageState('main')
    },
    [envMode, addLog]
  )

  /** 最近一次退回登录页的原因，用于在登录页顶部提示 */
  const [logoutReason, setLogoutReason] = useState<string>('')
  /** 本地 H5 开关（与正式/测试并联，不改变 envMode） */
  const [localEnabled, setLocalEnabled] = useState<boolean>(
    () => localStorage.getItem(LOCAL_ENABLED_KEY) === '1'
  )

  // ===== 用户请求切换环境模式：唤起二次确认弹窗 =====
  /**
   * 把当前内存里的凭据归档到「当前环境」名下
   *
   * 正式 / 测试各存一套，切过去时直接取出来用；本地模式归到它选择的后端名下，
   * 这样本地与对应的线上环境共享同一套账号。
   */
  const archiveCurrentAuth = useCallback((env?: string) => {
    const key = env || envMode
    const auth = useBridgeStore.getState().auth
    if (auth.userID || auth.token) {
      useBridgeStore.getState().setAuthForEnv(key, auth)
    }
  }, [envMode])

  /** 从指定环境的归档里恢复凭据；没有可用凭据返回 false */
  const restoreAuthFor = useCallback((env: string): boolean => {
    const saved = useBridgeStore.getState().getAuthForEnv(env)
    if (!saved || !saved.userID || !saved.token) return false
    const store = useBridgeStore.getState()
    ;(['token', 'secretKey', 'imToken', 'chatToken', 'userID'] as const).forEach((k) => {
      store.setAuth(k, saved[k])
    })
    setUserID(saved.userID)
    return true
  }, [])

  /** 按目标环境切换 webview 地址并导航（默认保留当前子路由与参数） */
  const navigateToEnvModule = useCallback(
    async (baseUrl: string, reason: string, preserveRoute: boolean = true) => {
      const mod = allModulesRef.current.find((m) => m.id === currentModuleId) || H5_MODULES[0]
      const preserved = preserveRoute ? replaceUrlOrigin(urlRef.current, baseUrl) : null
      const nextUrl =
        preserved ||
        withAppChannel(buildModuleUrl(baseUrl, mod.path, locale, withDebugParams, mod.defaultParams))
      const matchedMod = matchModuleByUrl(nextUrl, allModulesRef.current)
      const nextModId = matchedMod?.id || mod.id

      lastSyncedUrlRef.current = nextUrl
      lastSyncedModuleIdRef.current = nextModId
      setCurrentModuleId(nextModId)
      setUrl(nextUrl)
      setInputUrl(nextUrl)
      localStorage.setItem('qqlink_last_visited_url', nextUrl)
      localStorage.setItem('qqlink_last_module_id', nextModId)
      setBridgeReady(false)
      try {
        await window.appConfig?.setConfig({ lastModuleId: nextModId, webviewUrl: nextUrl })
        webviewRef.current?.loadURL(nextUrl)
      } catch {
        // 忽略未就绪，src 属性会兜底
      }
      addLog({ source: 'system', level: 'system', message: reason })
    },
    [currentModuleId, locale, withDebugParams, addLog]
  )

  /**
   * 本地开关：它与「正式 / 测试」**并联**，不替换这两个选项
   *
   * - envMode 始终是 prod / test（决定账号、接口、token 从哪套取）
   * - localEnabled 只决定 H5 来源：开 → 本地 H5 地址（默认 localhost:8888），关 → 当前 envMode 的线上域名
   * 因此开关过程中 envMode、凭据、authByEnv 都不变，可以在本地模式下直接点正式/测试切换账号体系，
   * 并且尽量保留当前正在访问的子路由和参数。
   */
  const handleToggleLocalMode = useCallback(async () => {
    const nextEnabled = !localEnabled
    setLocalEnabled(nextEnabled)
    localStorage.setItem(LOCAL_ENABLED_KEY, nextEnabled ? '1' : '0')

    let baseUrl = localBaseUrl || ENV_MODES.local.h5BaseUrl
    if (!nextEnabled) {
      try {
        const cfg = await window.appConfig?.getConfig()
        baseUrl = cfg?.envDomains?.[envMode]?.h5BaseUrl || ENV_MODES[envMode].h5BaseUrl
      } catch {
        baseUrl = ENV_MODES[envMode].h5BaseUrl
      }
    }
    setCurrentBaseUrl(baseUrl)
    try {
      // envMode / wallet / api 保持原样，只换 H5 来源
      await window.appConfig?.setConfig({
        h5BaseUrl: baseUrl,
        ...(nextEnabled ? { localH5BaseUrl: baseUrl } : {})
      })
    } catch {
      // 忽略
    }
    await navigateToEnvModule(
      baseUrl,
      nextEnabled
        ? `已开启本地 H5：${baseUrl}（账号与接口沿用【${ENV_MODES[envMode].label}】）`
        : `已关闭本地 H5，回到【${ENV_MODES[envMode].label}】：${baseUrl}`,
      true
    )
  }, [localEnabled, localBaseUrl, envMode, navigateToEnvModule])

  /** 从主进程磁盘 auth_<env>.json 或内存归档恢复目标环境凭据 */
  const loadTargetEnvAuth = useCallback(
    async (targetMode: EnvMode): Promise<{ ok: boolean; userID: string; source: 'disk' | 'cache' | 'none' }> => {
      try {
        const loggedIn = await window.auth?.isLoggedIn(targetMode)
        if (loggedIn) {
          const info = await window.auth?.getAuthInfo(targetMode)
          const tokens = await window.auth?.getAuthTokens(targetMode)
          if (info?.userID || tokens?.token || tokens?.chatToken) {
            const store = useBridgeStore.getState()
            const nextAuth = {
              ...store.auth,
              token: tokens?.token || info?.token || '',
              secretKey: tokens?.secretKey || info?.secretKey || '',
              imToken: tokens?.kbitToken || info?.kbitToken || '',
              chatToken: tokens?.chatToken || info?.chatToken || '',
              userID: info?.userID || ''
            }
            ;(['token', 'secretKey', 'imToken', 'chatToken', 'userID'] as const).forEach((k) => {
              store.setAuth(k, nextAuth[k])
            })
            store.setAuthForEnv(targetMode, nextAuth)
            setUserID(nextAuth.userID)
            localStorage.removeItem(LOGGED_OUT_KEY)
            return { ok: true, userID: nextAuth.userID, source: 'disk' }
          }
        }
      } catch {
        // 忽略，继续尝试渲染进程缓存
      }
      if (restoreAuthFor(targetMode)) {
        const uid = useBridgeStore.getState().auth.userID
        return { ok: true, userID: uid, source: 'cache' }
      }
      return { ok: false, userID: '', source: 'none' }
    },
    [restoreAuthFor]
  )

  // ===== 切换环境模式：优先加载目标环境本地 Token 实现无感切换 =====
  const handleSwitchEnvMode = useCallback(
    async (targetMode: EnvMode) => {
      if (targetMode === envMode) return

      const preset = ENV_MODES[targetMode]
      // 1. 先归档当前环境凭据，再从磁盘 / 缓存读取目标环境独立 Token
      archiveCurrentAuth()
      setEnvMode(targetMode)
      setAuthWarning(null)
      localStorage.setItem('qqlink_env_mode', targetMode)

      const authRes = await loadTargetEnvAuth(targetMode)
      if (!authRes.ok) {
        setAuthWarning({
          reason: `【${preset.shortLabel}】环境暂无本地登录凭据，可继续调试或点击右侧重新登录`,
          count: 1
        })
      }

      // 2. 切换主进程 envMode，自动恢复该环境缓存的自定义域名（未自定义时回落预设）
      //    若当前开着本地开关，主进程 h5BaseUrl 也保持为 localBaseUrl，避免主进程/渲染进程打架
      let nextBase = preset.h5BaseUrl
      const activeLocalBase = localBaseUrl || ENV_MODES.local.h5BaseUrl
      try {
        const updated = await window.appConfig?.setConfig({
          envMode: targetMode,
          ...(localEnabled ? { h5BaseUrl: activeLocalBase, localH5BaseUrl: activeLocalBase } : {})
        })
        if (updated) {
          nextBase = updated.envDomains?.[targetMode]?.h5BaseUrl || updated.h5BaseUrl || preset.h5BaseUrl
        }
      } catch {
        // 忽略
      }

      const effectiveBase = localEnabled ? activeLocalBase : nextBase
      setCurrentBaseUrl(effectiveBase)
      const authSuffix = authRes.ok
        ? `，已无感载入本地账号 (userID: ${authRes.userID || '已登录'})`
        : '，该环境暂无本地登录态'
      await navigateToEnvModule(
        effectiveBase,
        localEnabled
          ? `已切换接口环境至【${preset.label}】，H5 保持本地：${effectiveBase}${authSuffix}`
          : `已切换至【${preset.label}】（${effectiveBase}）${authSuffix}`,
        true
      )
    },
    [envMode, localEnabled, localBaseUrl, archiveCurrentAuth, loadTargetEnvAuth, navigateToEnvModule]
  )

  // ===== 启动时检查本地是否存储着有效 Token =====
  useEffect(() => {
    const checkAuth = async () => {
      const auth = window.auth
      if (!auth) {
        setPageState('login')
        return
      }
      try {
        let curEnv = (localStorage.getItem('qqlink_env_mode') as EnvMode) || ''
        try {
          const cfg = await window.appConfig?.getConfig()
          if (!curEnv && (cfg?.envMode === 'prod' || cfg?.envMode === 'test')) {
            curEnv = cfg.envMode
          }
          if (cfg?.localH5BaseUrl) {
            setLocalBaseUrl(cfg.localH5BaseUrl)
          }
        } catch {
          // 忽略
        }
        if (curEnv !== 'prod' && curEnv !== 'test') curEnv = 'prod'
        setEnvMode(curEnv)
        // 用户主动退出过的环境不再自动登录：即使磁盘上还残留 token（例如退出时 IPC 尚未落盘、
        // 或被其它窗口重新写回），也必须停在登录页，直到重新登录成功才解除标记。
        const loggedOutEnv = localStorage.getItem(LOGGED_OUT_KEY)
        if (loggedOutEnv && loggedOutEnv === curEnv) {
          setPageState('login')
          return
        }
        const loggedIn = await auth.isLoggedIn(curEnv)
        if (loggedIn) {
          const info = await auth.getAuthInfo(curEnv)
          await syncTokensAndEnterMain(info.userID, curEnv)
        } else {
          setPageState('login')
        }
      } catch {
        setPageState('login')
      }
    }
    checkAuth()
  }, [syncTokensAndEnterMain])

  // ===== 获取 webview preload 路径（必须先拿到再挂 <webview>，否则 preload 是 file://undefined） =====
  useEffect(() => {
    window.bridge?.getPreloadPath().then((p) => {
      if (!p) return
      preloadPathRef.current = p
      setPreloadPath(p)
    })
    window.bridge?.getEcoPreloadPath?.().then((p) => {
      if (!p) return
      setEcoPreloadPath(p)
    })
  }, [])

  const activePreloadPath = bridgeMode === 'eco' ? ecoPreloadPath : preloadPath

  const pickEcoAppForUrl = useCallback((apps: EcoAppItemDTO[], curUrl: string): EcoAppItemDTO | null => {
    if (!apps.length) return null
    let curPath = ''
    try {
      curPath = new URL(curUrl).pathname.replace(/\/+$/, '').toLowerCase()
    } catch {
      // 忽略
    }
    if (curPath && curPath !== '/') {
      const exact = apps.find((a) => {
        try {
          return a.entryUrl && new URL(a.entryUrl).pathname.replace(/\/+$/, '').toLowerCase() === curPath
        } catch {
          return false
        }
      })
      if (exact) return exact
      // 宽松后缀匹配（例如 /wealth 匹配 /app/wealth）
      const suffix = apps.find((a) => {
        try {
          const ap = a.entryUrl ? new URL(a.entryUrl).pathname.replace(/\/+$/, '').toLowerCase() : ''
          return Boolean(ap && ap !== '/' && (ap.endsWith(curPath) || curPath.endsWith(ap)))
        } catch {
          return false
        }
      })
      if (suffix) return suffix
    }
    return apps[0]
  }, [])

  const fetchEcoApps = useCallback(
    async (targetEnv?: EnvMode): Promise<EcoAppItemDTO[]> => {
      if (!window.bridge?.listEcoApps) {
        setEcoAppsError('主进程未注册 listEcoApps 通道')
        return []
      }
      if (ecoAppsInflightRef.current) return ecoAppsInflightRef.current
      const mode = targetEnv || envModeRef.current
      setEcoAppsLoading(true)
      setEcoAppsError('')
      const task = (async () => {
        try {
          const res = await window.bridge.listEcoApps!(mode)
          if (!res?.success) {
            setEcoApps([])
            setEcoAppsError(res?.errMsg || '获取生态应用列表失败')
            addLog({
              source: 'system',
              level: 'warn',
              message: `[EcoSDK] 拉取 /v1/app/list 失败: ${res?.errMsg || '未知错误'}`
            })
            return []
          }
          const apps = res.apps || []
          ecoAppsRef.current = apps
          setEcoApps(apps)
          addLog({
            source: 'system',
            level: 'system',
            message: `[EcoSDK] 已从 /v1/app/list 获取 ${apps.length} 个生态应用 (${ENV_MODES[mode].shortLabel})`
          })
          // 优先保留上次选中的生态应用；其次按当前 URL 路径自动匹配（如 /wealth → 理财账户）
          setActiveEcoAppKey((prev) => {
            if (prev && apps.some((a) => ecoAppKey(a) === prev)) return prev
            const chosen = pickEcoAppForUrl(apps, urlRef.current)
            const nextKey = chosen ? ecoAppKey(chosen) : ''
            if (nextKey) {
              activeEcoAppKeyRef.current = nextKey
              localStorage.setItem(ACTIVE_ECO_APP_KEY, nextKey)
            }
            return nextKey
          })
          return apps
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          setEcoAppsError(msg)
          return []
        } finally {
          ecoAppsInflightRef.current = null
          setEcoAppsLoading(false)
        }
      })()
      ecoAppsInflightRef.current = task
      return task
    },
    [addLog, pickEcoAppForUrl]
  )

  // 进入生态 SDK 模式或切换环境时自动拉取当前环境的生态应用列表
  useEffect(() => {
    if (pageState !== 'main') return
    if (bridgeMode !== 'eco') return
    void fetchEcoApps(envMode)
  }, [pageState, bridgeMode, envMode, fetchEcoApps])

  const handleSelectEcoApp = useCallback(
    async (app: EcoAppItemDTO) => {
      const nextKey = ecoAppKey(app)
      setActiveEcoAppKey(nextKey)
      localStorage.setItem(ACTIVE_ECO_APP_KEY, nextKey)
      if (!app.entryUrl) {
        addLog({
          source: 'system',
          level: 'warn',
          message: `[EcoSDK] 应用「${app.name}」未配置 entryUrl`
        })
        return
      }
      // 开启「本地」时只替换 origin，保留应用自己的路径和参数（绝不带入上一个内部模块的 query）
      let targetUrl = app.entryUrl
      if (localEnabled) {
        const localOrigin = (localBaseUrl || ENV_MODES.local.h5BaseUrl).replace(/\/+$/, '')
        try {
          const parsed = new URL(app.entryUrl)
          const localParsed = new URL(localOrigin)
          parsed.protocol = localParsed.protocol
          parsed.hostname = localParsed.hostname
          parsed.port = localParsed.port
          targetUrl = parsed.toString()
        } catch {
          targetUrl = localOrigin
        }
      }
      lastSyncedUrlRef.current = targetUrl
      setUrl(targetUrl)
      setInputUrl(targetUrl)
      setBridgeReady(false)
      localStorage.setItem('qqlink_last_visited_url', targetUrl)
      window.appConfig?.setConfig({ webviewUrl: targetUrl }).catch(() => {})
      try {
        webviewRef.current?.loadURL(targetUrl)
      } catch {
        // 忽略未就绪
      }
      addLog({
        source: 'system',
        level: 'info',
        message: `[EcoSDK] 切换生态应用: ${app.name} (appId=${app.id}) -> ${targetUrl}`
      })
    },
    [localEnabled, localBaseUrl, addLog]
  )

  const handleSwitchBridgeMode = useCallback(
    (nextMode: BridgeMode) => {
      if (nextMode === bridgeMode) return
      // 切换协议模式会重建 webview，这里锁住当前 URL 作为新 webview 的初始 src
      if (urlRef.current && !isBlankUrl(urlRef.current)) {
        initialWebviewUrlRef.current = urlRef.current
      }
      setBridgeMode(nextMode)
      localStorage.setItem(BRIDGE_MODE_KEY, nextMode)
      setBridgeReady(false)
      addLog({
        source: 'system',
        level: 'system',
        message:
          nextMode === 'eco'
            ? '已切换为【生态 WebView SDK】模式（QQLinkEcoNative / window.qqlink / window.sdk，已与旧内部桥完全隔离）'
            : '已切换为【原生内部桥】模式（WebViewJSBridge / FlutterWebView）'
      })
    },
    [bridgeMode, addLog]
  )

  // ===== 登录成功后进入主界面 =====
  const handleLoginSuccess = async (data: { token: string; userID: string }, fromEnv?: EnvMode) => {
    setLogoutReason('')
    const curEnv = fromEnv || envMode
    setEnvMode(curEnv)
    await syncTokensAndEnterMain(data.userID, curEnv)
  }

  /**
   * 清空登录态：主进程落盘的 auth_<env>.json + 渲染进程内存中的凭据 + 页面状态
   *
   * 只要回到登录页就必须走这里，否则登录页一刷新又会读到旧 token 直接进主页。
   */
  const resetAuthState = useCallback(
    (reason: string, targetEnv?: EnvMode) => {
      const mode = targetEnv || envMode
      // 只清「正在使用的这套」凭据；另一套环境（正式/测试）的归档保持不动，
      // 这样切回去还能直接登录，不用重新输密码。
      useBridgeStore.getState().setAuthForEnv(mode, { ...defaultBridgeConfig.auth })
      // 先打标记再清 token：启动时的自动登录会据此直接停在登录页
      localStorage.setItem(LOGGED_OUT_KEY, mode)
      window.auth?.logout(mode)
      const bridgeStore = useBridgeStore.getState()
      bridgeStore.clearAuth()
      setLogoutReason(reason)
      setUserID('')
      setUrl('')
      setInputUrl('')
      setBridgeReady(false)
      setPageState('login')
      addLog({
        source: 'system',
        level: 'warn',
        message: `已清空【${ENV_MODES[mode]?.label || mode}】登录凭据并退回登录页：${reason}`
      })
    },
    [envMode, addLog]
  )

  // ===== 退出登录 =====
  const handleLogout = useCallback(() => {
    resetAuthState('用户主动退出登录')
  }, [resetAuthState])

  /**
   * 接口鉴权异常 / 网页请求登录
   *
   * 调试工具绝不因接口报错或切域名自动清空 Token / 强制退回登录页；
   * 仅展示可关闭的顶部非阻塞提示条，由用户自行决定忽略还是重新登录。
   */
  const handleAuthExpired = useCallback((reason?: string) => {
    const msg = reason || '接口鉴权失败'
    console.warn('[App] 收到鉴权异常（已保留登录态，不自动退出）:', msg)
    setAuthWarning((prev) => ({
      reason: msg,
      count: prev ? prev.count + 1 : 1
    }))
  }, [])

  // ===== 切换选中的 H5 模块并持久化记忆 =====
  const handleSelectModule = useCallback(
    async (mod: H5Module) => {
      setCurrentModuleId(mod.id)
      localStorage.setItem('qqlink_last_module_id', mod.id)

      const modBase = localEnabled ? (localBaseUrl || ENV_MODES.local.h5BaseUrl) : currentBaseUrl
      const fullUrl = withAppChannel(buildModuleUrl(modBase, mod.path, locale, withDebugParams, mod.defaultParams))
      lastSyncedUrlRef.current = fullUrl
      lastSyncedModuleIdRef.current = mod.id
      setUrl(fullUrl)
      setInputUrl(fullUrl)
      localStorage.setItem('qqlink_last_visited_url', fullUrl)
      setBridgeReady(false)

      try {
        await window.appConfig?.setConfig({
          lastModuleId: mod.id,
          webviewUrl: fullUrl
        })
      } catch {
        // 忽略
      }

      try {
        webviewRef.current?.loadURL(fullUrl)
      } catch {
        // 忽略未就绪
      }

      addLog({
        source: 'system',
        level: 'info',
        message: `切换至模块: ${mod.name} (${mod.path})`
      })
    },
    [localEnabled, localBaseUrl, currentBaseUrl, locale, withDebugParams, addLog]
  )

  const handleAddCustomModule = useCallback(
    (input: CustomModuleInput) => {
      const cat = MODULE_CATEGORIES.find((c) => c.id === input.category)
      const newMod: H5Module = {
        id: `custom-${Date.now()}`,
        name: input.name.trim(),
        category: input.category,
        categoryName: cat?.name || '核心业务',
        path: normalizeModulePath(input.path),
        description: input.description,
        icon: cat?.icon || '🧩',
        defaultParams: parseParamsText(input.defaultParamsText)
      }
      setCustomModules((prev) => {
        const next = [...prev, newMod]
        saveCustomModules(next)
        return next
      })
      addLog({
        source: 'system',
        level: 'info',
        message: `已新增本地模块: ${newMod.name} (${newMod.path})`
      })
      void handleSelectModule(newMod)
    },
    [addLog, handleSelectModule]
  )

  const handleDeleteCustomModule = useCallback(
    (id: string) => {
      setCustomModules((prev) => {
        const next = prev.filter((m) => m.id !== id)
        saveCustomModules(next)
        return next
      })
      if (currentModuleId === id) {
        setCurrentModuleId(H5_MODULES[0].id)
        localStorage.setItem('qqlink_last_module_id', H5_MODULES[0].id)
      }
      addLog({
        source: 'system',
        level: 'info',
        message: '已删除本地自定义模块'
      })
    },
    [currentModuleId, addLog]
  )

  // ===== 地址栏手动跳转 =====
  const handleNavigate = useCallback(() => {
    const activeBase = localEnabled ? (localBaseUrl || ENV_MODES.local.h5BaseUrl) : currentBaseUrl
    const finalUrl = resolveAddressBarInput(inputUrl, activeBase, locale, withDebugParams)
    if (!finalUrl) return

    // 如果手动输入了与当前完全一致的地址，直接刷新
    if (finalUrl === urlRef.current) {
      setInputUrl(finalUrl)
      setBridgeReady(false)
      webviewRef.current?.reload()
      return
    }

    const configPatch: Partial<AppConfig> = { webviewUrl: finalUrl }

    // 如果手动输入了本地地址（如 http://localhost:5173/...），同步记忆 localBaseUrl 与本地开关，
    // 防止下一次切模块或切环境又被强制拉回旧端口
    if (isLocalUrl(finalUrl)) {
      try {
        const origin = new URL(finalUrl).origin
        setLocalBaseUrl(origin)
        setCurrentBaseUrl(origin)
        if (!localEnabled) {
          setLocalEnabled(true)
          localStorage.setItem(LOCAL_ENABLED_KEY, '1')
        }
        configPatch.localH5BaseUrl = origin
        configPatch.h5BaseUrl = origin
      } catch {
        // 忽略
      }
    }

    const matchedMod = matchModuleByUrl(finalUrl, allModulesRef.current)
    if (matchedMod) {
      setCurrentModuleId(matchedMod.id)
      localStorage.setItem('qqlink_last_module_id', matchedMod.id)
      lastSyncedModuleIdRef.current = matchedMod.id
      configPatch.lastModuleId = matchedMod.id
    }

    lastSyncedUrlRef.current = finalUrl
    setUrl(finalUrl)
    setInputUrl(finalUrl)
    setBridgeReady(false)
    localStorage.setItem('qqlink_last_visited_url', finalUrl)
    window.appConfig?.setConfig(configPatch).catch(() => {})

    try {
      webviewRef.current?.loadURL(finalUrl)
    } catch {
      // 忽略未就绪，由 src 属性响应式加载
    }
  }, [inputUrl, localEnabled, localBaseUrl, currentBaseUrl, locale, withDebugParams])

  const handleBack = () => webviewRef.current?.goBack()
  const handleForward = () => webviewRef.current?.goForward()
  /**
   * 刷新 / 跳转前先把桥接状态复位
   *
   * 页面一刷新，H5 里的 WebViewJSBridge 实例就没了，宿主这边必须把「已就绪」清掉、
   * 重新注入 SDK，否则会出现「页面刷出来了但桥接没建立」的情况。
   */
  const lastReloadAtRef = useRef<number>(0)
  const reloadWebview = useCallback(() => {
    const now = Date.now()
    if (now - lastReloadAtRef.current < 350) return
    lastReloadAtRef.current = now
    setBridgeReady(false)
    try {
      webviewRef.current?.reload()
    } catch {
      // 忽略未就绪
    }
  }, [])

  const handleRefresh = () => reloadWebview()

  // ===== 初始化 JsBridge 或 EcoOpenSdkBridge（两套协议完全隔离，仅在 main 页面） =====
  useEffect(() => {
    if (pageState !== 'main') return
    if (!activePreloadPath) return
    const wv = webviewRef.current
    if (!wv) return

    if (bridgeMode === 'eco') {
      bridgeRef.current = null
      ecoBridgeRef.current = new EcoOpenSdkBridge({
        executor: (script: string) => wv.executeJavaScript(script),
        getConfig: () => useBridgeStore.getState(),
        getLocale: () => locale,
        getEnvMode: () => envModeRef.current,
        getActiveApp: () =>
          ecoAppsRef.current.find((a) => ecoAppKey(a) === activeEcoAppKeyRef.current) ||
          null,
        ensureActiveApp: async () => {
          let apps = ecoAppsRef.current
          if (!apps.length) {
            apps = await fetchEcoApps(envModeRef.current)
          }
          if (!apps.length) return null
          const existing = apps.find((a) => ecoAppKey(a) === activeEcoAppKeyRef.current)
          if (existing) return existing
          const chosen = pickEcoAppForUrl(apps, urlRef.current)
          if (chosen) {
            const nextKey = ecoAppKey(chosen)
            activeEcoAppKeyRef.current = nextKey
            setActiveEcoAppKey(nextKey)
            localStorage.setItem(ACTIVE_ECO_APP_KEY, nextKey)
          }
          return chosen
        },
        requestPaymentPassword: (prompt) =>
          new Promise((resolve) => {
            paymentResolverRef.current?.(null)
            paymentResolverRef.current = (pin) => resolve(pin ? { pin } : null)
            setPaymentRequest(prompt)
          }),
        requestSecurityVerify: (opts) =>
          new Promise((resolve) => {
            ecoVerifyResolverRef.current?.(null)
            ecoVerifyResolverRef.current = resolve
            let email = opts.email
            if (!email) {
              const saved = loadSavedAccountsSync()
              const match =
                saved.find((a) => a.envMode === envModeRef.current && a.email.includes('@')) ||
                saved.find((a) => a.email.includes('@'))
              if (match) email = match.email
            }
            setEcoVerifyRequest({ ...opts, email })
          }),
        onEvent: (event: EcoBridgeEvent) => {
          const callId = event.callId
          if (event.kind === 'request' && callId) {
            bridgeCallStartRef.current.set(callId, Date.now())
            addLog({
              callId,
              source: 'bridge',
              level: 'info',
              action: event.action,
              message: event.action,
              direction: event.direction,
              status: 'pending',
              requestData: event.data
            })
            return
          }
          if (event.kind === 'response' && callId) {
            const startedAt = bridgeCallStartRef.current.get(callId)
            bridgeCallStartRef.current.delete(callId)
            const durationMs = startedAt ? Date.now() - startedAt : undefined
            const bizError = extractBizError(event.data)
            const ok = event.resolved !== false
            const updated = updateLogByCallId(callId, {
              status: ok ? 'success' : 'error',
              level: !ok ? 'error' : bizError ? 'warn' : 'info',
              durationMs,
              responseData: event.data,
              bizError
            })
            if (updated) return
          }
          addLog({
            source: 'bridge',
            level: event.resolved === false ? 'error' : 'info',
            action: event.action,
            message: event.action,
            detail: event.data,
            direction: event.direction,
            status: event.resolved === false ? 'error' : 'success',
            responseData: event.data
          })
        },
        onReady: () => {
          setBridgeReady(true)
          addLog({
            source: 'system',
            level: 'system',
            message: 'EcoOpenSdk ready (QQLinkEcoNative)'
          })
        },
        onClose: () => {
          addLog({
            source: 'system',
            level: 'info',
            message: '[EcoSDK] 收到 close / back 请求（桌面调试环境已拦截，不关闭窗口）'
          })
        }
      })
      return
    }

    ecoBridgeRef.current = null
    const bridge = new JsBridge({
      executor: (script: string) => wv.executeJavaScript(script),
      onEvent: (event: JsBridgeEvent) => {
        // 高频 WS 推送回调已在「WS 行情」标签中节流摘要展示，不再重复刷满「桥接调用」
        if (event.action === 'onStockListener' || event.action === 'kbPublicMessage') {
          return
        }
        const callId = event.callId
        if (event.kind === 'request') {
          bridgeCallStartRef.current.set(callId, Date.now())
          let summary = event.action
          if (event.action === 'proxy' && event.data && typeof event.data === 'object') {
            const raw = event.data as Record<string, unknown>
            const inner = (raw.data && typeof raw.data === 'object' ? raw.data : raw) as Record<string, unknown>
            const m = typeof inner.method === 'string' ? inner.method.toUpperCase() : 'POST'
            const u = typeof inner.url === 'string' ? inner.url : ''
            if (u) summary = `${m} ${u}`
          }
          addLog({
            callId,
            source: 'bridge',
            level: 'info',
            action: event.action,
            message: summary,
            direction: event.direction,
            status: 'pending',
            requestData: event.data
          })
          return
        }

        const startedAt = bridgeCallStartRef.current.get(callId)
        bridgeCallStartRef.current.delete(callId)
        const durationMs = startedAt ? Date.now() - startedAt : undefined
        const rejected = Boolean(event.message?.rejected)
        const bizError = extractBizError(event.data)
        const updated = updateLogByCallId(callId, {
          status: rejected ? 'error' : 'success',
          level: rejected ? 'error' : bizError ? 'warn' : 'info',
          ...(durationMs !== undefined ? { durationMs } : {}),
          responseData: event.data,
          bizError
        })
        if (!updated) {
          addLog({
            callId,
            source: 'bridge',
            level: rejected ? 'error' : bizError ? 'warn' : 'info',
            action: event.action,
            message: event.action,
            direction: event.direction,
            status: rejected ? 'error' : 'success',
            durationMs,
            responseData: event.data,
            bizError
          })
        }
      },
      onReady: () => {
        setBridgeReady(true)
        addLog({
          source: 'system',
          level: 'system',
          message: 'JSBridge ready'
        })
      }
    })

    registerHandlers(bridge, {
      getWebview: () => webviewRef.current,
      getConfig: () => useBridgeStore.getState(),
      requestPaymentPassword: (prompt) =>
        new Promise((resolve) => {
          paymentResolverRef.current?.(null)
          paymentResolverRef.current = (pin) => resolve(pin ? { pin } : null)
          setPaymentRequest(prompt)
        }),
      log: (message, detail) =>
        addLog({ source: 'system', level: 'system', message, detail }),
      onLog: addLog,
      attachWire: (callId, entry) => {
        const bizError = extractBizError(entry.wire?.response?.data)
        const httpStatus = entry.wire?.response?.status ?? entry.wire?.status ?? 200
        const level =
          httpStatus >= 500
            ? 'error'
            : httpStatus >= 400 || bizError
              ? 'warn'
              : entry.level || 'info'
        if (callId) {
          const updated = updateLogByCallId(callId, {
            action: entry.action,
            message: entry.message,
            level,
            durationMs: entry.wire.durationMs,
            responseData: entry.wire.response?.data,
            bizError,
            wire: entry.wire
          })
          if (updated) return
        }
        addLog({
          callId,
          source: 'electron',
          level,
          action: entry.action,
          message: entry.message,
          status: httpStatus >= 400 ? 'error' : 'success',
          durationMs: entry.wire.durationMs,
          requestData: entry.wire.request?.rawBody ?? entry.wire.request?.body,
          responseData: entry.wire.response?.data,
          bizError,
          wire: entry.wire
        })
      },
      logWire: (entry) =>
        addLog({
          source: 'electron',
          level: entry.level || 'info',
          action: entry.action,
          message: entry.message,
          detail: entry.detail,
          wire: entry.wire
        }),
      onAuthExpired: handleAuthExpired
    })

    bridgeRef.current = bridge
  }, [pageState, bridgeMode, activePreloadPath, locale, addLog, updateLogByCallId, handleAuthExpired])

  // ===== 监听 webview 事件 =====
  useEffect(() => {
    if (pageState !== 'main') return
    if (!activePreloadPath) return
    const wv = webviewRef.current
    if (!wv) return

    // 记录最近经由 preload console-hook 上报的日志，避免和 Electron 原生 console-message 重复
    const recentHookedConsole: Array<{ ts: number; level: string }> = []

    const onIpcMessage = (event: Electron.IpcMessageEvent) => {
      if (event.channel === 'console-log') {
        try {
          const parsed = JSON.parse(String(event.args[0] || '{}')) as {
            level?: 'debug' | 'log' | 'info' | 'warn' | 'error'
            text?: string
            args?: unknown[]
            hasObject?: boolean
          }
          const level = parsed.level || 'log'
          const now = Date.now()
          recentHookedConsole.push({ ts: now, level })
          if (recentHookedConsole.length > 30) recentHookedConsole.shift()
          const args = Array.isArray(parsed.args) ? parsed.args : []
          const detail =
            parsed.hasObject || args.length > 1
              ? args.length === 1
                ? args[0]
                : args
              : undefined
          addLog({
            source: 'console',
            level,
            message: parsed.text ?? '',
            detail
          })
        } catch {
          // 忽略解析异常
        }
        return
      }
      if (bridgeMode === 'eco') {
        if (event.channel === 'eco-bridge-message' && ecoBridgeRef.current) {
          void ecoBridgeRef.current.onMessageReceived(event.args[0] as string)
        }
        return
      }
      // 刷新/跳转是异步的：did-start-loading 先到，但 H5 新页面可能在旧监听器移除、
      // 新监听器挂上之前就发出第一波请求（getNodeConfig / proxy）。以前这里直接丢弃，
      // 表现就是「刷新后页面空数据、桥接无回包」。现在只复位等待队列、延迟派发，
      // 保证新页面发出的请求一定有人接。
      if (event.channel === 'bridge-message' && bridgeRef.current) {
        bridgeRef.current.onMessageReceived(event.args[0] as string)
      }
    }

    // H5 的 console 输出可能在一次交互里刷几十条，合并到下一帧统一写入
    let consoleBuffer: Array<{ level: 'debug' | 'log' | 'warn' | 'error'; message: string }> = []
    let consoleTimer: ReturnType<typeof setTimeout> | null = null
    const flushConsole = () => {
      consoleTimer = null
      if (!consoleBuffer.length) return
      const batch = consoleBuffer
      consoleBuffer = []
      for (const item of batch) {
        addLog({ source: 'console', level: item.level, message: item.message })
      }
    }
    const onConsoleMessage = (e: Electron.ConsoleMessageEvent) => {
      const levelMap = ['debug', 'log', 'warn', 'error'] as const
      const level = levelMap[e.level] ?? 'log'
      // 若 preload 的 console-hook 刚刚已经上报了同级别日志（200ms 内），跳过原生重复（保留未捕获异常/CSP 等原生报错）
      const now = Date.now()
      const idx = recentHookedConsole.findIndex(
        (item) =>
          now - item.ts < 200 &&
          (item.level === level || (level === 'log' && item.level === 'info'))
      )
      if (idx !== -1) {
        recentHookedConsole.splice(idx, 1)
        return
      }
      consoleBuffer.push({ level, message: e.message || '' })
      // 成批时等 100ms 合并写入；缓冲超过 50 条立刻冲刷，避免刷屏场景下排队
      if (consoleBuffer.length >= 50) {
        if (consoleTimer) clearTimeout(consoleTimer)
        flushConsole()
        return
      }
      if (!consoleTimer) consoleTimer = setTimeout(flushConsole, 100)
    }

    const onDidStartLoading = () => {
      // 页面开始刷新/跳转时立刻停掉旧的注入轮询，避免在页面销毁阶段并发调用 executeJavaScript 触发 DevTools 崩溃
      stopInject()
      // 记录每次开始加载的来源 URL，出现「返回要点两次」时可直接看出是否重复加载
      try {
        const target = wv.getURL?.() || ''
        addLog({ source: 'system', level: 'system', message: `开始加载: ${target || '(about:blank)'}` })
      } catch {
        // 忽略
      }
      setIsLoading(true)
      // 任何一次加载（刷新/跳转/H5 自身 location 变化）都会销毁页面里的桥，
      // 统一在这里复位，等 H5 重新发 ready 再置回已就绪
      setBridgeReady(false)
    }

    const onRenderProcessGone = (e: Event) => {
      stopInject()
      setIsLoading(false)
      setBridgeReady(false)
      const details = (e as unknown as { details?: { reason?: string; exitCode?: number } }).details
      addLog({
        source: 'system',
        level: 'error',
        message: `H5 页面进程异常退出 (${details?.reason || 'crashed'})，点击刷新按钮即可恢复`,
        detail: details
      })
    }

    const syncUrlFromWebview = () => {
      try {
        const currentUrl = wv.getURL()
        // 绝不能把 about:blank 写回 state，否则 withAppChannel 会变成 about:blank?channel=qqlink 死循环
        if (isBlankUrl(currentUrl)) return
        setCanGoBack(wv.canGoBack())
        setCanGoForward(wv.canGoForward())

        const matchedMod = matchModuleByUrl(currentUrl, allModulesRef.current)
        const urlChanged = currentUrl !== lastSyncedUrlRef.current
        const modChanged = Boolean(matchedMod && matchedMod.id !== lastSyncedModuleIdRef.current)

        if (urlChanged) {
          setUrl(currentUrl)
          // 用户正在编辑地址栏时不要强行覆盖输入内容
          if (!isAddressFocusedRef.current) {
            setInputUrl(currentUrl)
          }
          lastSyncedUrlRef.current = currentUrl
          localStorage.setItem('qqlink_last_visited_url', currentUrl)
        }
        if (modChanged && matchedMod) {
          setCurrentModuleId(matchedMod.id)
          lastSyncedModuleIdRef.current = matchedMod.id
          localStorage.setItem('qqlink_last_module_id', matchedMod.id)
        }
        if (urlChanged || modChanged) {
          const patch: Partial<AppConfig> = {}
          if (urlChanged) patch.webviewUrl = currentUrl
          if (modChanged && matchedMod) patch.lastModuleId = matchedMod.id
          window.appConfig?.setConfig(patch).catch(() => {})
        }
      } catch {
        // webview 尚未 dom-ready
      }
    }

    const onDidStopLoading = () => {
      setIsLoading(false)
      syncUrlFromWebview()
    }

    const onDidNavigate = () => {
      syncUrlFromWebview()
    }

    /**
     * 桥接 SDK 注入
     *
     * 线上 H5 自己在首屏就调 nativeCall，如果 SDK 没在它之前就位，那一波请求就发不出来
     * （刷新后偶发空数据就是这个原因）。所以 dom-ready 立刻注入一次，再用轮询兜底：
     * 页面里已有 WebViewJSBridge 就停，没有就继续补，最多补一段时间。
     */
    let injectTimer: ReturnType<typeof setInterval> | null = null
    let injectAttempts = 0
    const stopInject = () => {
      if (injectTimer) {
        clearInterval(injectTimer)
        injectTimer = null
      }
    }
    const injectBridge = () => {
      // webview 还没附着到 DOM 时访问 getWebContentsId 会同步抛错，
      // 在 effect 里属于未捕获异常，会让整个 <App> 挂掉，这里先兜住
      try {
        wv.getWebContentsId()
      } catch {
        return
      }
      if (bridgeMode === 'eco') {
        wv.executeJavaScript(
          `(function(){ if (window.__QQLinkEcoSdkShim && window.qqlink && typeof window.qqlink.postMessage === 'function') return 'ok';
             ${ECO_SDK_SHIM_CODE}
             return 'injected'; })()`
        )
          .then((r) => {
            addLog({
              source: 'system',
              level: 'system',
              message:
                r === 'ok'
                  ? '生态 SDK Shim 已存在（跳过注入）'
                  : `生态 SDK Shim 已注入（第 ${injectAttempts} 次）`
            })
            if (r === 'ok' || injectAttempts >= 10) stopInject()
          })
          .catch(() => {
            // dom-ready 前调用会抛，忽略，等下一次轮询
          })
        return
      }
      wv.executeJavaScript(
        // 用「有没有 onMessageReceived」判断，H5 的 `var WebViewJSBridge;` 占位声明不算桥
        `(function(){ if (window.WebViewJSBridge && typeof window.WebViewJSBridge.onMessageReceived === 'function') return 'ok';
           ${webviewPolyfills}
           ${webviewBridgeSdk}
           window.__QQLINK_WEBVIEW__=true; return 'injected'; })()`
      )
        .then((r) => {
          addLog({
            source: 'system',
            level: 'system',
            message: r === 'ok' ? '桥接 SDK 已存在（跳过注入）' : `桥接 SDK 已注入（第 ${injectAttempts} 次）`
          })
          if (r === 'ok' || injectAttempts >= 10) stopInject()
        })
        .catch(() => {
          // dom-ready 前调用会抛，忽略，等下一次轮询
        })
    }
    const startInject = () => {
      stopInject()
      injectAttempts = 0
      injectBridge()
      injectAttempts = 1
      injectTimer = setInterval(() => {
        injectAttempts += 1
        injectBridge()
        if (injectAttempts >= 10) stopInject()
      }, 150)
    }

    const onDomReady = () => {
      // 隐藏桌面端 Chromium 默认滚动条，还原真机 WebView 视觉体验（不影响滚轮/触控板滚动）
      try {
        void wv.insertCSS(
          'html, body, * { scrollbar-width: none !important; -ms-overflow-style: none !important; } ' +
            'html::-webkit-scrollbar, body::-webkit-scrollbar, *::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }'
        )
      } catch {
        // 忽略
      }
      if (touchEmulationRef.current) {
        void applyTouchEmulation(true, true)
      }
      // 新页面 dom-ready 时清一次旧的等待队列；此后到达的请求都是新页面发的，正常处理
      if (bridgeMode === 'eco') {
        ecoBridgeRef.current?.resetReady()
      } else {
        bridgeRef.current?.resetPending()
      }
      startInject()
    }

    // 首次挂载时页面可能已经 dom-ready，补一次
    startInject()

    wv.addEventListener('ipc-message', onIpcMessage)
    wv.addEventListener('console-message', onConsoleMessage)
    wv.addEventListener('did-start-loading', onDidStartLoading)
    wv.addEventListener('did-stop-loading', onDidStopLoading)
    wv.addEventListener('did-navigate', onDidNavigate)
    wv.addEventListener('did-navigate-in-page', onDidNavigate)
    wv.addEventListener('dom-ready', onDomReady)
    wv.addEventListener('render-process-gone', onRenderProcessGone)

    return () => {
      if (injectTimer) clearInterval(injectTimer)
      if (consoleTimer) clearTimeout(consoleTimer)
      wv.removeEventListener('ipc-message', onIpcMessage)
      wv.removeEventListener('console-message', onConsoleMessage)
      wv.removeEventListener('did-start-loading', onDidStartLoading)
      wv.removeEventListener('did-stop-loading', onDidStopLoading)
      wv.removeEventListener('did-navigate', onDidNavigate)
      wv.removeEventListener('did-navigate-in-page', onDidNavigate)
      wv.removeEventListener('dom-ready', onDomReady)
      wv.removeEventListener('render-process-gone', onRenderProcessGone)
    }
  }, [pageState, bridgeMode, activePreloadPath, addLog])

  // ===== 设置保存后的回调（优先载入目标环境本地 Token，不强制退出） =====
  const handleSettingsSaved = async (saved: AppConfig) => {
    setAuthWarning(null)
    if (saved.envMode && saved.envMode !== envMode) {
      archiveCurrentAuth()
      const authRes = await loadTargetEnvAuth(saved.envMode)
      if (!authRes.ok) {
        setAuthWarning({
          reason: `【${ENV_MODES[saved.envMode]?.shortLabel || saved.envMode}】环境暂无本地登录凭据，可继续调试或点击右侧重新登录`,
          count: 1
        })
      }
      setEnvMode(saved.envMode)
      localStorage.setItem('qqlink_env_mode', saved.envMode)
      addLog({
        source: 'system',
        level: 'system',
        message: authRes.ok
          ? `已在设置中切换为【${ENV_MODES[saved.envMode]?.label || saved.envMode}】，已无感载入本地账号 (userID: ${authRes.userID || '已登录'})`
          : `已在设置中切换为【${ENV_MODES[saved.envMode]?.label || saved.envMode}】，该环境暂无本地登录态`
      })
    } else if (saved.envMode) {
      setEnvMode(saved.envMode)
    }

    if (saved.localH5BaseUrl) {
      setLocalBaseUrl(saved.localH5BaseUrl)
    }
    if (saved.h5BaseUrl) {
      setCurrentBaseUrl(saved.h5BaseUrl)
    }
    if (saved.locale) setLocale(saved.locale)
    if (saved.withDebugParams !== undefined) setWithDebugParams(saved.withDebugParams)
    if (saved.lastModuleId) {
      setCurrentModuleId(saved.lastModuleId)
      lastSyncedModuleIdRef.current = saved.lastModuleId
      localStorage.setItem('qqlink_last_module_id', saved.lastModuleId)
    }
    if (saved.webviewUrl) {
      const nextUrl = withAppChannel(saved.webviewUrl)
      const nextIsLocal = isLocalUrl(nextUrl)
      if (nextIsLocal !== localEnabled) {
        setLocalEnabled(nextIsLocal)
        localStorage.setItem(LOCAL_ENABLED_KEY, nextIsLocal ? '1' : '0')
      }
      if (nextIsLocal) {
        try {
          const origin = new URL(nextUrl).origin
          setLocalBaseUrl(origin)
          setCurrentBaseUrl(origin)
        } catch {
          // 忽略
        }
      }
      lastSyncedUrlRef.current = nextUrl
      setUrl(nextUrl)
      setInputUrl(nextUrl)
      localStorage.setItem('qqlink_last_visited_url', nextUrl)
      if (nextUrl !== url) {
        setBridgeReady(false)
        try {
          webviewRef.current?.loadURL(nextUrl)
        } catch {
          // 忽略
        }
      }
    }
  }

  // ===== checking 状态：加载中 =====
  if (pageState === 'checking') {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-blue-500 border-t-transparent" />
      </div>
    )
  }

  // ===== login 状态：登录页 =====
  if (pageState === 'login') {
    return <LoginPage onLoginSuccess={handleLoginSuccess} initialEnvMode={envMode} notice={logoutReason} />
  }

  // 当前实际生效的 H5 host（便于在工具栏一眼看出页面来源）
  const activeHostLabel = (() => {
    try {
      const raw = url || currentBaseUrl || ENV_MODES[envMode].h5BaseUrl
      return new URL(raw).host
    } catch {
      return (localEnabled ? localBaseUrl : currentBaseUrl).replace(/^https?:\/\//i, '')
    }
  })()

  // ===== main 状态：专业 Studio 工作台全局统一亮色布局 =====
  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-100 text-slate-800 select-none">
      {/* ========================================================
          1. 全局顶部统领栏 (Apple Light Studio Header)
      ======================================================== */}
      <header className="w-full shrink-0 z-30 bg-white border-b border-slate-200 shadow-xs">
        {/* ─────────── 第一行：主控行（导航 / 地址栏 / 账号） ─────────── */}
        <div className="h-12 w-full flex items-center gap-3 px-4 border-b border-slate-100">

          {/* 地址栏区块：历史导航按钮 + 一体化 Omnibar（独占全部剩余宽度，永不挤压） */}
          <div className="flex items-center gap-2 flex-1 min-w-0">
            {/* 历史前进后退刷新 */}
            <div className="flex items-center rounded-lg bg-slate-100/80 p-0.5 border border-slate-200/80 shrink-0">
              <NavBtn onClick={handleBack} disabled={!canGoBack} title="后退">
                <ArrowLeft className="w-3.5 h-3.5" />
              </NavBtn>
              <NavBtn onClick={handleForward} disabled={!canGoForward} title="前进">
                <ArrowRight className="w-3.5 h-3.5" />
              </NavBtn>
              <NavBtn onClick={handleRefresh} title="刷新当前页面">
                <RotateCw className="w-3.5 h-3.5" />
              </NavBtn>
            </div>

            {/* 地址栏输入框 (集成一键复制与快捷跳转) */}
            <form
              className="flex items-center flex-1 min-w-[240px] bg-slate-50 hover:bg-slate-100/60 focus-within:bg-white focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/15 border border-slate-200/80 rounded-lg h-8 px-2.5 transition-all"
              onSubmit={(e) => {
                e.preventDefault()
                handleNavigate()
              }}
            >
              <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0 mr-1.5" />
              <input
                type="text"
                value={inputUrl}
                onChange={(e) => setInputUrl(e.target.value)}
                onFocus={() => {
                  isAddressFocusedRef.current = true
                }}
                onBlur={() => {
                  isAddressFocusedRef.current = false
                }}
                placeholder="输入完整 URL、localhost:端口 或 /相对路径..."
                className="w-full bg-transparent text-xs text-slate-800 placeholder:text-slate-400 font-mono outline-none min-w-0"
              />
              <div className="flex items-center gap-1 shrink-0 ml-1.5">
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer"
                  title="复制当前完整 URL"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="submit"
                  className="p-1 rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors cursor-pointer"
                  title="前往此页面 (Enter 回车)"
                >
                  <CornerDownLeft className="w-3.5 h-3.5" />
                </button>
              </div>
            </form>
          </div>

          {/* 垂直分割线 */}
          <div className="h-4 w-px bg-slate-200 shrink-0" />

          {/* 账号操作区：当前登录用户 / 设置 / 退出 */}
          <div className="flex items-center gap-2 shrink-0">
            {/* 当前登录用户标识 */}
            <div
              className="flex items-center gap-1.5 rounded-lg bg-slate-100/80 border border-slate-200/80 px-2.5 py-1 text-xs font-mono text-slate-700 select-none shrink-0"
              title={`当前登录 User ID: ${userID || '未登录'}`}
            >
              <span className="w-5 h-5 rounded-full bg-gradient-to-tr from-blue-500 to-indigo-600 flex items-center justify-center text-[10px] font-black text-white shrink-0">
                U
              </span>
              <span className="max-w-[80px] truncate font-semibold">
                {userID || '未登录'}
              </span>
            </div>

            {/* 设置按钮 */}
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 border border-slate-200/80 transition-colors cursor-pointer shrink-0"
              title="应用与 H5 域名环境配置"
            >
              <Settings className="w-4 h-4" />
            </button>

            {/* 退出登录 */}
            <button
              type="button"
              onClick={handleLogout}
              className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-slate-200/80 transition-colors cursor-pointer shrink-0"
              title="退出登录"
            >
              <Power className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* ─────────── 第二行：上下文与开发者工具行 ─────────── */}
        <div className="h-10 w-full flex items-center gap-2 px-4 bg-slate-50/70">
          {/* 环境切换胶囊开关 (正式 main / 测试 test / 本地 local) */}
          <div className="flex items-center rounded-lg bg-slate-100/90 p-0.5 border border-slate-200 shrink-0">
            {(['prod', 'test'] as EnvMode[]).map((mode) => {
              const preset = ENV_MODES[mode]
              const active = envMode === mode
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => handleSwitchEnvMode(mode)}
                  className={cn(
                    'px-2.5 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 cursor-pointer',
                    active
                      ? mode === 'test'
                        ? 'bg-white text-purple-600 shadow-xs border border-purple-200 font-bold'
                        : 'bg-white text-blue-600 shadow-xs border border-blue-200 font-bold'
                      : 'text-slate-500 hover:text-slate-800'
                  )}
                  title={`${preset.label} — ${preset.h5BaseUrl}`}
                >
                  <span
                    className={cn(
                      'w-1.5 h-1.5 rounded-full',
                      active
                        ? mode === 'test'
                          ? 'bg-purple-500'
                          : 'bg-blue-500'
                        : 'bg-slate-300'
                    )}
                  />
                  <span>{preset.shortLabel}</span>
                </button>
              )
            })}

            {/* 本地开关：开 → H5 走 localhost，后端沿用最近一次选中的正式/测试；关 → 回到原线上环境 */}
            <button
              type="button"
              onClick={() => handleToggleLocalMode()}
              className={cn(
                'ml-0.5 h-6 px-2 rounded-md transition-all flex items-center gap-1.5 cursor-pointer',
                localEnabled
                  ? 'bg-white text-emerald-600 shadow-xs border border-emerald-200'
                  : 'text-slate-400 hover:text-slate-700'
              )}
              title={
                localEnabled
                  ? `本地 H5 已开启（${localBaseUrl}），账号与接口沿用【${ENV_MODES[envMode].label}】— 点击关闭`
                  : `开启本地 H5（${localBaseUrl}）：只把页面换成本地地址，正式/测试的账号与接口保持不变`
              }
              aria-pressed={localEnabled}
            >
              <span
                className={cn(
                  'relative inline-flex h-3 w-5 items-center rounded-full transition-colors',
                  localEnabled ? 'bg-emerald-500' : 'bg-slate-300'
                )}
              >
                <span
                  className={cn(
                    'absolute h-2 w-2 rounded-full bg-white shadow transition-all',
                    localEnabled ? 'left-2.5' : 'left-0.5'
                  )}
                />
              </span>
              <span className="text-[10px] font-black tracking-wider">本地</span>
            </button>
          </div>

          {/* 当前实际 H5 来源徽章（点击可快速调整域名与本地地址） */}
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            className={cn(
              'h-7 px-2 rounded-lg text-[11px] font-mono border transition-colors flex items-center gap-1 cursor-pointer shrink-0 max-w-[180px]',
              localEnabled
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100/80'
                : 'bg-white text-slate-500 border-slate-200/80 hover:text-slate-800 hover:bg-slate-100'
            )}
            title={`当前 H5 来源: ${activeHostLabel}｜后端接口: ${ENV_MODES[envMode].label}（点击打开配置）`}
          >
            <Globe className="w-3 h-3 shrink-0 opacity-70" />
            <span className="truncate">{activeHostLabel}</span>
          </button>

          {/* 垂直分割线 */}
          <div className="h-4 w-px bg-slate-200 shrink-0" />

          {/* 内部桥显示 H5 模块选择器；生态 SDK 显示来自 GET /v1/app/list 的生态应用选择器 */}
          {bridgeMode === 'eco' ? (
            <EcoAppPicker
              apps={ecoApps}
              value={activeEcoAppKey}
              loading={ecoAppsLoading}
              error={ecoAppsError}
              onSelect={handleSelectEcoApp}
              onRefresh={() => void fetchEcoApps(envMode)}
            />
          ) : (
            <ModulePicker
              value={currentModuleId}
              modules={allModules}
              currentUrl={url}
              locale={locale}
              onSelect={handleSelectModule}
              onAddCustom={handleAddCustomModule}
              onDeleteCustom={handleDeleteCustomModule}
            />
          )}

          {/* 设备机型选择 (使用组件库 Select 下拉组件) */}
          <Select
            value={bridgeConfig.deviceId}
            onValueChange={(val) => bridgeConfig.setConfig('deviceId', val)}
          >
            <SelectTrigger className="h-7 w-auto min-w-[150px] bg-white hover:bg-slate-100 border-slate-200/80 text-xs font-medium text-slate-700 shrink-0 gap-1.5 px-2.5">
              <div className="flex items-center gap-1.5 truncate">
                <Smartphone className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span className="truncate">{device.name}</span>
              </div>
            </SelectTrigger>
            <SelectContent className="min-w-[180px]">
              <SelectGroup>
                <SelectLabel>真机规格</SelectLabel>
                {DEVICE_PROFILES.map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    <div className="flex items-center justify-between w-full gap-3">
                      <span>{d.name}</span>
                      <span className="text-[10px] text-slate-400 font-mono">
                        {d.width}×{d.height}
                      </span>
                    </div>
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          {/* 桥接协议切换：原生内部桥 vs 生态开放平台 WebView SDK（完全隔离） */}
          <div className="flex items-center rounded-lg bg-slate-100/90 p-0.5 border border-slate-200 shrink-0">
            <button
              type="button"
              onClick={() => handleSwitchBridgeMode('legacy')}
              className={cn(
                'px-2 py-0.5 text-[11px] font-semibold rounded-md transition-all cursor-pointer',
                bridgeMode === 'legacy'
                  ? 'bg-white text-slate-800 shadow-xs border border-slate-200 font-bold'
                  : 'text-slate-500 hover:text-slate-800'
              )}
              title="原生内部桥：WebViewJSBridge / FlutterWebView（proxy、getNodeConfig、walletWs）"
            >
              内部桥
            </button>
            <button
              type="button"
              onClick={() => handleSwitchBridgeMode('eco')}
              className={cn(
                'px-2 py-0.5 text-[11px] font-semibold rounded-md transition-all cursor-pointer',
                bridgeMode === 'eco'
                  ? 'bg-amber-50 text-amber-700 shadow-xs border border-amber-300 font-bold'
                  : 'text-slate-500 hover:text-slate-800'
              )}
              title="生态开放平台 WebView SDK：QQLinkEcoNative / window.qqlink / window.sdk（与内部桥完全隔离）"
            >
              生态SDK
            </button>
          </div>

          {/* 弹性占位：把开发者工具组推向右侧 */}
          <div className="flex-1 min-w-2" />

          {/* 开发者工具按钮组 */}
          <div className="flex items-center rounded-lg bg-white p-0.5 border border-slate-200/80 shrink-0">
            <button
              type="button"
              onClick={() => window.bridge?.toggleWebviewDevTools?.()}
              className="flex items-center gap-1.5 h-6 px-2.5 rounded-md text-xs font-medium text-slate-700 hover:text-blue-600 hover:bg-blue-50 transition-all cursor-pointer"
              title="切换 H5 网页内嵌控制台 (审查元素/断点/网络)"
            >
              <Bug className="w-3.5 h-3.5 text-blue-500" />
              <span>H5 调试</span>
            </button>
            <button
              type="button"
              onClick={() => window.bridge?.toggleDevTools?.()}
              className="flex items-center gap-1.5 h-6 px-2.5 rounded-md text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-all cursor-pointer"
              title="切换主窗口控制台"
            >
              <Code className="w-3.5 h-3.5 text-slate-500" />
              <span>F12</span>
            </button>
          </div>

          {/* 切换日志侧面板 */}
          <button
            type="button"
            onClick={() => setShowLogPanel(!showLogPanel)}
            className={cn(
              'h-7 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer border shrink-0',
              showLogPanel
                ? 'bg-blue-50 text-blue-600 border-blue-200 font-semibold'
                : 'bg-white text-slate-600 hover:text-slate-900 border-slate-200/80 hover:bg-slate-100'
            )}
            title="显示/隐藏控制台与桥接日志面板"
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>日志</span>
          </button>
        </div>
      </header>

      {/* 非阻塞鉴权异常提示条：不强制退出，不清空 token，可随时忽略或主动去重新登录 */}
      {authWarning && (
        <div className="shrink-0 z-20 flex items-center justify-between gap-3 px-4 py-1.5 bg-amber-50 border-b border-amber-200 text-amber-900 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span className="truncate">
              <strong className="font-semibold">鉴权提示</strong>：{authWarning.reason}
              {authWarning.count > 1 && (
                <span className="ml-1.5 px-1.5 py-0.2 rounded-full bg-amber-200/80 text-amber-900 text-[10px] font-mono">
                  ×{authWarning.count}
                </span>
              )}
              <span className="ml-2 text-amber-700">（已保留登录态，不会自动退出）</span>
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setAuthWarning(null)
                resetAuthState('用户主动选择重新登录')
              }}
              className="px-2.5 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-medium transition-colors cursor-pointer"
            >
              重新登录
            </button>
            <button
              type="button"
              onClick={() => setAuthWarning(null)}
              className="p-0.5 rounded text-amber-600 hover:bg-amber-100 hover:text-amber-900 transition-colors cursor-pointer"
              title="忽略提示，继续调试"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ========================================================
          2. 主工作区：拟真手机画布 + 日志控制台 (左侧栏已彻底删除)
      ======================================================== */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        {/* 拟真 iPhone 17 模拟器画布 (自适应尺寸，日志展开时靠左，收起时居中) */}
        <main
          className={cn(
            'h-full flex flex-col items-center justify-between p-2.5 relative studio-canvas-pattern overflow-hidden select-none transition-all',
            showLogPanel
              ? 'w-[390px] xl:w-[430px] shrink-0 border-r border-slate-200'
              : 'flex-1'
          )}
        >
          {/* 拟真手机框架容器 (严格按实际分辨率比例缩放，杜绝肥大与拉伸变形) */}
          <div className="flex-1 flex items-center justify-center w-full min-h-0 overflow-hidden py-1">
            <div
              className="relative flex items-center justify-center transition-transform"
              style={{
                width: (device.width + 16) * zoom,
                height: (device.height + 16) * zoom
              }}
            >
              <div
                style={{
                  width: device.width + 16,
                  height: device.height + 16,
                  transform: `scale(${zoom})`,
                  transformOrigin: 'center center'
                }}
                className="relative shrink-0 select-none"
              >
                {/* 真实 iPhone 17 Pro 钛金属侧边实体按键 */}
                {/* 动作按键 (Action Button) */}
                <div className="absolute -left-[5px] top-28 w-[5px] h-8 bg-gradient-to-b from-slate-400 to-slate-500 rounded-l-sm" />
                {/* 音量+ */}
                <div className="absolute -left-[5px] top-40 w-[5px] h-12 bg-gradient-to-b from-slate-400 to-slate-500 rounded-l-sm" />
                {/* 音量- */}
                <div className="absolute -left-[5px] top-56 w-[5px] h-12 bg-gradient-to-b from-slate-400 to-slate-500 rounded-l-sm" />
                {/* 电源锁定键 */}
                <div className="absolute -right-[5px] top-42 w-[5px] h-18 bg-gradient-to-b from-slate-400 to-slate-500 rounded-r-sm" />

                {/* iPhone 17 原色钛金属机身外框 */}
                <div className="w-full h-full rounded-[54px] p-[4px] bg-gradient-to-b from-slate-300 via-slate-100 to-slate-400 phone-shadow flex flex-col">
                  {/* 内层黑色极窄边框 (超窄边框设计) */}
                  <div className="w-full h-full rounded-[50px] p-[3px] bg-black relative flex flex-col overflow-hidden">
                    {/* 屏幕内容区 (纯净白底，支持 Flutter 风格 SafeArea 避让) */}
                    <div className="w-full h-full rounded-[47px] overflow-hidden bg-white relative flex flex-col">
                      {/* 1. iOS 原生状态栏 (如 Flutter SafeArea 顶部状态栏，高度 47px，避让灵动岛) */}
                      {useSafeArea ? (
                        <div className="h-[47px] w-full bg-white flex items-center justify-between px-6 shrink-0 relative z-30 select-none">
                          {/* 左侧：原生时钟 */}
                          <span className="text-[13px] font-semibold tracking-tight text-slate-900 font-sans pl-1">
                            9:41
                          </span>

                          {/* 中间：iPhone 17 灵动岛 (居中嵌入状态栏内部，绝不遮挡下方的 WebView 网页内容) */}
                          <div className="absolute top-2.5 left-1/2 -translate-x-1/2 w-28 h-6 bg-black rounded-full shadow-md flex items-center justify-between px-3 pointer-events-none">
                            {/* 前置摄像头微透镜反光 */}
                            <div className="w-2.5 h-2.5 rounded-full bg-[#0a0a0a] border border-white/20 flex items-center justify-center">
                              <div className="w-1 h-1 rounded-full bg-blue-900" />
                            </div>
                            {/* 面容 ID 传感器 */}
                            <div className="w-1.5 h-1.5 rounded-full bg-[#111]" />
                            {/* 听筒微隙 */}
                            <div className="w-6 h-1 rounded-full bg-[#1a1a1a]" />
                          </div>

                          {/* 右侧：原生蜂窝网络、5G 与电池图标 */}
                          <div className="flex items-center gap-1.5 text-slate-900 pr-1">
                            {/* 信号条 */}
                            <svg className="w-4 h-3 text-slate-900" viewBox="0 0 16 12" fill="currentColor">
                              <rect x="1" y="9" width="2.5" height="3" rx="0.5" />
                              <rect x="5" y="6" width="2.5" height="6" rx="0.5" />
                              <rect x="9" y="3" width="2.5" height="9" rx="0.5" />
                              <rect x="13" y="0.5" width="2.5" height="11.5" rx="0.5" />
                            </svg>
                            <span className="text-[10px] font-bold tracking-tighter">5G</span>
                            {/* 电池 */}
                            <div className="w-5 h-2.5 rounded-[3px] border border-slate-900 p-0.5 flex items-center">
                              <div className="h-full w-3.5 bg-slate-900 rounded-[1px]" />
                            </div>
                          </div>
                        </div>
                      ) : (
                        /* 全屏沉浸模式下的悬浮灵动岛 */
                        <div className="absolute top-2.5 left-1/2 -translate-x-1/2 w-28 h-6 bg-black rounded-full z-30 flex items-center justify-between px-3 pointer-events-none shadow-md">
                          <div className="w-2.5 h-2.5 rounded-full bg-[#0a0a0a] border border-white/20 flex items-center justify-center">
                            <div className="w-1 h-1 rounded-full bg-blue-900" />
                          </div>
                          <div className="w-1.5 h-1.5 rounded-full bg-[#111]" />
                          <div className="w-6 h-1 rounded-full bg-[#1a1a1a]" />
                        </div>
                      )}

                      {/* 2. WebView 真实网页区域 (在 SafeArea 保护下，顶部标题栏《指数》具有完整的呼吸空间) */}
                      <div className="flex-1 w-full min-h-0 relative overflow-hidden bg-white">
                        {activePreloadPath && url && !isBlankUrl(url) ? (
                        <webview
                          key={`${bridgeMode}:${activePreloadPath}`}
                          ref={webviewRef as never}
                          // 必须只绑定锁定的初始地址：切协议时在 handleSwitchBridgeMode 更新，
                          // 其余一切导航只走 loadURL，避免 src 变化触发重复加载和闪屏死循环
                          src={initialWebviewUrlRef.current || withAppChannel(url)}
                          preload={`file://${activePreloadPath}`}
                          useragent={userAgent}
                          allowpopups={"true" as unknown as boolean}
                          webpreferences="contextIsolation=no,nodeIntegration=no,webSecurity=no,allowRunningInsecureContent=yes"
                          className="h-full w-full"
                          style={{
                            width: device.width,
                            height: useSafeArea ? device.height - 47 - 18 : device.height
                          }}
                        />
                        ) : (
                          <div className="flex h-full items-center justify-center text-xs text-slate-400">
                            正在准备 WebView 桥接…
                          </div>
                        )}

                        {/* 页面加载进度条 */}
                        {isLoading && (
                          <div className="absolute top-0 left-0 h-1 w-full z-30 overflow-hidden bg-blue-100">
                            <div className="h-full bg-gradient-to-r from-blue-500 via-indigo-500 to-cyan-500 animate-pulse" />
                          </div>
                        )}
                      </div>

                      {/* 3. iOS 原生底部 Home Indicator 触控条 */}
                      {useSafeArea && (
                        <div className="h-[18px] w-full bg-white flex items-center justify-center shrink-0 select-none">
                          <div className="w-32 h-[4px] bg-slate-300 rounded-full" />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 底部紧凑悬浮信息与缩放控制胶囊 */}
          <div className="w-full flex items-center justify-between gap-1.5 px-3 py-1.5 rounded-xl bg-white/95 backdrop-blur-md border border-slate-200 shadow-sm text-[11px] font-mono text-slate-600 shrink-0">
            {/* 机型尺寸 */}
            <span className="shrink-0 text-slate-700 font-semibold text-[10px]">
              {device.name}
            </span>

            {/* Flutter 风格 SafeArea 开关 */}
            <button
              type="button"
              onClick={() => setUseSafeArea(!useSafeArea)}
              className={cn(
                'px-1.5 py-0.5 rounded text-[10px] font-sans font-medium transition-colors cursor-pointer border shrink-0',
                useSafeArea
                  ? 'bg-blue-50 text-blue-600 border-blue-200'
                  : 'bg-slate-100 text-slate-500 border-slate-200'
              )}
              title="切换 Flutter SafeArea 状态栏避让"
            >
              {useSafeArea ? 'SafeArea: 开' : '全屏'}
            </button>

            {/* 鼠标转触摸模拟开关（CDP Emulation） */}
            <button
              type="button"
              onClick={handleToggleTouchEmulation}
              className={cn(
                'px-1.5 py-0.5 rounded text-[10px] font-sans font-medium transition-colors cursor-pointer border shrink-0',
                touchEmulation
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-slate-100 text-slate-500 border-slate-200'
              )}
              title="开启后鼠标拖动会模拟手指触摸（VanPullRefresh 等可直接拖测）；打开 H5 调试时会自动关闭"
            >
              {touchEmulation ? '触控: 开' : '触控: 关'}
            </button>

            {/* 缩放比例切换 */}
            <div className="flex items-center gap-1 border-l border-slate-200 pl-1.5 shrink-0">
              {[0.75, 0.82, 0.9].map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setZoom(z)}
                  className={cn(
                    'px-1.5 py-0.5 rounded text-[10px] font-mono transition-colors cursor-pointer',
                    zoom === z
                      ? 'bg-blue-600 text-white font-bold'
                      : 'text-slate-500 hover:bg-slate-100'
                  )}
                  title={`缩放至 ${Math.round(z * 100)}%`}
                >
                  {Math.round(z * 100)}%
                </button>
              ))}
            </div>
          </div>
        </main>

        {/* 右栏：核心控制台与桥接日志面板 (占满剩余全部主要视野 flex-1，宽敞舒适) */}
        {showLogPanel && (
          <aside className="flex-1 h-full min-w-[480px] flex flex-col bg-white overflow-hidden z-20 shadow-xs">
            <LogPanel />
          </aside>
        )}
      </div>

      {/* 全局设置弹窗 */}
      {showSettings && (
        <SettingsDialog
          open={showSettings}
          onClose={() => setShowSettings(false)}
          onSaved={handleSettingsSaved}
        />
      )}

      <PaymentPasswordDialog
        open={!!paymentRequest}
        request={paymentRequest}
        onConfirm={(pin) => settlePayment(pin)}
        onCancel={() => settlePayment(null)}
      />

      <SecurityVerifyDialog
        open={!!ecoVerifyRequest}
        email={ecoVerifyRequest?.email || ''}
        verifiys={ecoVerifyRequest?.verifiys || ['1']}
        emailCodeType={ecoVerifyRequest?.emailCodeType ?? 28}
        error={ecoVerifyRequest?.error || ''}
        onClose={() => settleEcoVerify(null)}
        onSubmit={async (opts) => settleEcoVerify(opts)}
      />
    </div>
  )
}

function NavBtn({
  onClick,
  disabled,
  title,
  children
}: {
  onClick: () => void
  disabled?: boolean
  title: string
  children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="flex h-7 w-7 items-center justify-center rounded text-xs transition-colors disabled:opacity-30 hover:bg-white text-slate-600 hover:text-slate-900 cursor-pointer"
    >
      {children}
    </button>
  )
}

export default App



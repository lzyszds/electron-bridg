import { useEffect, useState } from 'react'
import { useBridgeStore } from '../store/useBridgeStore'
import { DEVICE_PROFILES } from '../bridge/device-profiles'
import type { AuthConfig } from '../bridge/types'
import { H5_MODULES, BASE_URL_PRESETS, MODULE_CATEGORIES, ENV_MODES, buildModuleUrl, isLocalUrl, type EnvMode } from '../config/modules'
import { cn } from '../lib/utils'
import { Settings, Globe, Server, ShieldCheck, X, Copy, Check } from 'lucide-react'

export interface EnvDomainConfig {
  h5BaseUrl: string
  walletUrl: string
  apiBaseUrl: string
  turnstileSiteKey?: string
  turnstilePageUrl?: string
}

export interface AppConfig {
  envMode?: EnvMode
  localBackend?: 'prod' | 'test'
  h5BaseUrl: string
  localH5BaseUrl?: string
  webviewUrl: string
  lastModuleId?: string
  locale: string
  withDebugParams: boolean
  apiBaseUrl: string
  walletUrl: string
  envDomains?: Partial<Record<EnvMode, EnvDomainConfig>>
  appVersion?: string
  turnstileSiteKey?: string
  turnstilePageUrl?: string
  proxy: {
    enabled: boolean
    url: string
  }
}

interface SettingsDialogProps {
  open: boolean
  onClose: () => void
  onSaved?: (cfg: AppConfig) => void
}

export function SettingsDialog({ open, onClose, onSaved }: SettingsDialogProps) {
  const [activeTab, setActiveTab] = useState<'h5' | 'server' | 'bridge'>('h5')
  const [cfg, setCfg] = useState<AppConfig | null>(null)
  const [saving, setSaving] = useState(false)
  const [copiedField, setCopiedField] = useState<string | null>(null)

  // 桥接 store 配置
  const bridgeConfig = useBridgeStore()
  const { auth } = bridgeConfig

  useEffect(() => {
    if (!open) return
    window.appConfig?.getConfig().then((c) => {
      const mode = c.envMode || 'prod'
      const preset = ENV_MODES[mode]
      const activeEnv = c.envDomains?.[mode]
      setCfg({
        envMode: mode,
        localBackend: c.localBackend,
        h5BaseUrl: c.h5BaseUrl || preset.h5BaseUrl,
        localH5BaseUrl: c.localH5BaseUrl || ENV_MODES.local.h5BaseUrl,
        webviewUrl: c.webviewUrl || buildModuleUrl(preset.h5BaseUrl, 'financial/usStocks', c.locale || 'zh-hans', c.withDebugParams ?? true),
        lastModuleId: c.lastModuleId || 'financial-usStocks',
        locale: c.locale || 'zh-hans',
        withDebugParams: c.withDebugParams ?? true,
        apiBaseUrl: activeEnv?.apiBaseUrl || c.apiBaseUrl || preset.apiBaseUrl,
        walletUrl: activeEnv?.walletUrl || c.walletUrl || preset.walletUrl,
        envDomains: c.envDomains || {},
        appVersion: c.appVersion || '2.0.25',
        turnstileSiteKey: activeEnv?.turnstileSiteKey || preset.turnstileSiteKey,
        turnstilePageUrl: activeEnv?.turnstilePageUrl || preset.turnstilePageUrl,
        proxy: c.proxy || { enabled: true, url: 'http://127.0.0.1:7890' }
      })
    })
  }, [open])

  // ESC 快捷键关闭
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open || !cfg) return null

  // 当环境/模块/语言变更时，辅助重新计算 URL
  const updateBaseUrl = (newBase: string) => {
    const selectedMod = H5_MODULES.find((m) => m.id === cfg.lastModuleId) || H5_MODULES[0]
    const nextUrl = buildModuleUrl(newBase, selectedMod.path, cfg.locale, cfg.withDebugParams, selectedMod.defaultParams)
    if (isLocalUrl(newBase)) {
      setCfg({ ...cfg, h5BaseUrl: newBase, localH5BaseUrl: newBase, webviewUrl: nextUrl })
    } else {
      const activeMode: EnvMode = cfg.envMode || 'prod'
      setCfg({
        ...cfg,
        h5BaseUrl: newBase,
        webviewUrl: nextUrl,
        envDomains: {
          ...(cfg.envDomains || {}),
          [activeMode]: {
            ...(cfg.envDomains?.[activeMode] || {}),
            h5BaseUrl: newBase,
            walletUrl: cfg.walletUrl,
            apiBaseUrl: cfg.apiBaseUrl,
            turnstileSiteKey: cfg.turnstileSiteKey,
            turnstilePageUrl: cfg.turnstilePageUrl
          }
        }
      })
    }
  }

  const updateLocalBaseUrl = (newLocalBase: string) => {
    const nextLocal = newLocalBase.trim()
    const isCurrentlyLocal = isLocalUrl(cfg.h5BaseUrl)
    if (isCurrentlyLocal && nextLocal) {
      const selectedMod = H5_MODULES.find((m) => m.id === cfg.lastModuleId) || H5_MODULES[0]
      const nextUrl = buildModuleUrl(nextLocal, selectedMod.path, cfg.locale, cfg.withDebugParams, selectedMod.defaultParams)
      setCfg({ ...cfg, localH5BaseUrl: newLocalBase, h5BaseUrl: nextLocal, webviewUrl: nextUrl })
    } else {
      setCfg({ ...cfg, localH5BaseUrl: newLocalBase })
    }
  }

  const updateModule = (modId: string) => {
    const selectedMod = H5_MODULES.find((m) => m.id === modId) || H5_MODULES[0]
    const nextUrl = buildModuleUrl(cfg.h5BaseUrl, selectedMod.path, cfg.locale, cfg.withDebugParams, selectedMod.defaultParams)
    setCfg({ ...cfg, lastModuleId: modId, webviewUrl: nextUrl })
  }

  const updateLocale = (newLocale: string) => {
    const selectedMod = H5_MODULES.find((m) => m.id === cfg.lastModuleId) || H5_MODULES[0]
    const nextUrl = buildModuleUrl(cfg.h5BaseUrl, selectedMod.path, newLocale, cfg.withDebugParams, selectedMod.defaultParams)
    setCfg({ ...cfg, locale: newLocale, webviewUrl: nextUrl })
  }

  const updateDebugParams = (val: boolean) => {
    const selectedMod = H5_MODULES.find((m) => m.id === cfg.lastModuleId) || H5_MODULES[0]
    const nextUrl = buildModuleUrl(cfg.h5BaseUrl, selectedMod.path, cfg.locale, val, selectedMod.defaultParams)
    setCfg({ ...cfg, withDebugParams: val, webviewUrl: nextUrl })
  }

  const switchModeInDialog = (targetMode: 'prod' | 'test') => {
    const prevMode: EnvMode = cfg.envMode || 'prod'
    // 如果当前停在本地地址，切环境时不要用 localhost 覆盖旧环境的线上域名缓存
    const prevOnlineBase = isLocalUrl(cfg.h5BaseUrl)
      ? cfg.envDomains?.[prevMode]?.h5BaseUrl || ENV_MODES[prevMode].h5BaseUrl
      : cfg.h5BaseUrl
    const nextEnvDomains: Partial<Record<EnvMode, EnvDomainConfig>> = {
      ...(cfg.envDomains || {}),
      [prevMode]: {
        h5BaseUrl: prevOnlineBase,
        walletUrl: cfg.walletUrl,
        apiBaseUrl: cfg.apiBaseUrl,
        turnstileSiteKey: cfg.turnstileSiteKey,
        turnstilePageUrl: cfg.turnstilePageUrl
      }
    }
    const cachedTarget = nextEnvDomains[targetMode]
    const preset = ENV_MODES[targetMode]
    const nextBase = cachedTarget?.h5BaseUrl || preset.h5BaseUrl
    const nextWallet = cachedTarget?.walletUrl || preset.walletUrl
    const nextApi = cachedTarget?.apiBaseUrl || preset.apiBaseUrl
    const nextTurnstileSiteKey = cachedTarget?.turnstileSiteKey || preset.turnstileSiteKey
    const nextTurnstilePageUrl = cachedTarget?.turnstilePageUrl || preset.turnstilePageUrl
    const selectedMod = H5_MODULES.find((m) => m.id === cfg.lastModuleId) || H5_MODULES[0]
    const nextUrl = buildModuleUrl(nextBase, selectedMod.path, cfg.locale, cfg.withDebugParams, selectedMod.defaultParams)
    setCfg({
      ...cfg,
      envMode: targetMode,
      h5BaseUrl: nextBase,
      walletUrl: nextWallet,
      apiBaseUrl: nextApi,
      turnstileSiteKey: nextTurnstileSiteKey,
      turnstilePageUrl: nextTurnstilePageUrl,
      webviewUrl: nextUrl,
      envDomains: nextEnvDomains
    })
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      const activeMode: EnvMode = cfg.envMode || 'prod'
      const safeOnlineBase = isLocalUrl(cfg.h5BaseUrl)
        ? cfg.envDomains?.[activeMode]?.h5BaseUrl || ENV_MODES[activeMode].h5BaseUrl
        : cfg.h5BaseUrl
      const payload: AppConfig = {
        ...cfg,
        localH5BaseUrl: (cfg.localH5BaseUrl || ENV_MODES.local.h5BaseUrl).trim().replace(/\/+$/, ''),
        envDomains: {
          ...(cfg.envDomains || {}),
          [activeMode]: {
            h5BaseUrl: safeOnlineBase,
            walletUrl: cfg.walletUrl,
            apiBaseUrl: cfg.apiBaseUrl,
            turnstileSiteKey: cfg.turnstileSiteKey,
            turnstilePageUrl: cfg.turnstilePageUrl
          }
        }
      }
      const saved = await window.appConfig?.setConfig(payload)
      if (saved) {
        setCfg(saved)
        onSaved?.(saved)
      }
      onClose()
    } catch (e) {
      console.error('[SettingsDialog] 保存配置失败:', e)
    } finally {
      setSaving(false)
    }
  }

  const handleResetDefaults = async () => {
    if (!confirm('确定要恢复默认设置吗？这会清除已缓存的自定义域名。')) return
    const defaultCfg: AppConfig = {
      envMode: 'prod',
      h5BaseUrl: 'https://module.qlyngo.com',
      localH5BaseUrl: ENV_MODES.local.h5BaseUrl,
      webviewUrl: 'https://module.qlyngo.com/zh-hans/financial/usStocks?safeArea=0&vconsole=yes',
      lastModuleId: 'financial-usStocks',
      locale: 'zh-hans',
      withDebugParams: true,
      apiBaseUrl: 'https://chat.qlyngo.com/chat',
      walletUrl: 'https://api.qlyngo.com',
      envDomains: {
        prod: {
          h5BaseUrl: ENV_MODES.prod.h5BaseUrl,
          walletUrl: ENV_MODES.prod.walletUrl,
          apiBaseUrl: ENV_MODES.prod.apiBaseUrl,
          turnstileSiteKey: ENV_MODES.prod.turnstileSiteKey,
          turnstilePageUrl: ENV_MODES.prod.turnstilePageUrl
        },
        test: {
          h5BaseUrl: ENV_MODES.test.h5BaseUrl,
          walletUrl: ENV_MODES.test.walletUrl,
          apiBaseUrl: ENV_MODES.test.apiBaseUrl,
          turnstileSiteKey: ENV_MODES.test.turnstileSiteKey,
          turnstilePageUrl: ENV_MODES.test.turnstilePageUrl
        }
      },
      appVersion: '2.0.25',
      turnstileSiteKey: '',
      turnstilePageUrl: '',
      proxy: {
        enabled: true,
        url: 'http://127.0.0.1:7890'
      }
    }
    setCfg(defaultCfg)
    bridgeConfig.reset()
  }

  const handleCopyField = (key: string, val: string) => {
    if (!val) return
    navigator.clipboard.writeText(val)
    setCopiedField(key)
    setTimeout(() => setCopiedField(null), 1500)
  }

  const authFields: { key: keyof AuthConfig; label: string }[] = [
    { key: 'secretKey', label: 'Secret Key (全明文)' },
    { key: 'token', label: 'Token (全明文)' },
    { key: 'chatToken', label: 'Chat Token (全明文)' },
    { key: 'imToken', label: 'IM Token (全明文)' },
    { key: 'userID', label: 'User ID' },
    { key: 'groupID', label: 'Group ID' },
    { key: 'pubKey', label: 'PubKey (RSA)' }
  ]

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl border border-zinc-200 dark:border-zinc-800 overflow-hidden flex flex-col max-h-[90vh] animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 弹窗头部 */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-100 dark:border-zinc-800">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-900/30 flex items-center justify-center text-blue-600 dark:text-blue-400">
              <Settings className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-zinc-900 dark:text-white">应用与环境配置</h2>
              <p className="text-[11px] text-zinc-400">配置 H5 访问域名、启动模块、服务节点与代理</p>
            </div>
          </div>
          <button
            className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 transition-colors"
            onClick={onClose}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 选项卡切换 */}
        <div className="flex border-b border-zinc-100 dark:border-zinc-800 px-6 bg-zinc-50/50 dark:bg-zinc-900/50">
          <button
            type="button"
            onClick={() => setActiveTab('h5')}
            className={cn(
              'px-4 py-2.5 text-xs font-semibold border-b-2 transition-all cursor-pointer flex items-center gap-1.5',
              activeTab === 'h5'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
            )}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>H5 域名与模块</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('server')}
            className={cn(
              'px-4 py-2.5 text-xs font-semibold border-b-2 transition-all cursor-pointer flex items-center gap-1.5',
              activeTab === 'server'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
            )}
          >
            <Server className="w-3.5 h-3.5" />
            <span>服务节点与代理</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('bridge')}
            className={cn(
              'px-4 py-2.5 text-xs font-semibold border-b-2 transition-all cursor-pointer flex items-center gap-1.5',
              activeTab === 'bridge'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'
            )}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>模拟凭证 (Mock Auth)</span>
          </button>
        </div>

        {/* 弹窗内容 */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {activeTab === 'h5' && (
            <div className="space-y-4">
              {/* 运行模式选择 */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  运行模式切换 (环境与通信架构)
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <div
                    onClick={() => switchModeInDialog('prod')}
                    className={cn(
                      'p-3 rounded-xl border transition-all cursor-pointer flex flex-col gap-1',
                      cfg.envMode === 'prod' || !cfg.envMode
                        ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/20 text-blue-900 dark:text-blue-200 shadow-xs'
                        : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold flex items-center gap-1.5">
                        <span>🚀 正式环境 (main)</span>
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300">
                        PROD
                      </span>
                    </div>
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                      {(cfg.envMode === 'prod' ? cfg.h5BaseUrl : cfg.envDomains?.prod?.h5BaseUrl) || ENV_MODES.prod.h5BaseUrl}
                    </span>
                  </div>

                  <div
                    onClick={() => switchModeInDialog('test')}
                    className={cn(
                      'p-3 rounded-xl border transition-all cursor-pointer flex flex-col gap-1',
                      cfg.envMode === 'test'
                        ? 'border-purple-500 bg-purple-50/50 dark:bg-purple-950/20 text-purple-900 dark:text-purple-200 shadow-xs'
                        : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold flex items-center gap-1.5">
                        <span>🧪 测试环境 (test SPA)</span>
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-purple-100 dark:bg-purple-900 text-purple-700 dark:text-purple-300">
                        TEST
                      </span>
                    </div>
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                      {(cfg.envMode === 'test' ? cfg.h5BaseUrl : cfg.envDomains?.test?.h5BaseUrl) || ENV_MODES.test.h5BaseUrl}
                    </span>
                  </div>
                </div>
              </div>

              {/* 基础域名 */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    H5 基础服务器域名 (h5BaseUrl)
                  </label>
                  <div className="flex items-center gap-1.5">
                    {BASE_URL_PRESETS.map((p) => (
                      <button
                        key={p.value}
                        type="button"
                        onClick={() => updateBaseUrl(p.value)}
                        className={cn(
                          'text-[10px] px-2 py-0.5 rounded border transition-all cursor-pointer',
                          cfg.h5BaseUrl === p.value
                            ? 'bg-blue-50 border-blue-300 text-blue-600 font-bold dark:bg-blue-900/30 dark:border-blue-700 dark:text-blue-300'
                            : 'border-zinc-200 text-zinc-500 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-400'
                        )}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
                  <input
                  type="text"
                  className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-xs font-mono text-zinc-800 dark:text-zinc-200"
                  value={cfg.h5BaseUrl}
                  onChange={(e) => updateBaseUrl(e.target.value)}
                    placeholder="https://module.qlyngo.com"
                />
              </div>

              {/* 本地开发 H5 地址（与正式/测试域名独立保存，切换环境不会互相覆盖） */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    本地开发 H5 地址 (localH5BaseUrl)
                  </label>
                  <div className="flex items-center gap-1.5">
                    {['http://localhost:8888', 'http://localhost:5173', 'http://localhost:3000'].map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => updateLocalBaseUrl(p)}
                        className={cn(
                          'text-[10px] px-2 py-0.5 rounded border transition-all cursor-pointer font-mono',
                          (cfg.localH5BaseUrl || ENV_MODES.local.h5BaseUrl) === p
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-700 font-bold dark:bg-emerald-900/30 dark:border-emerald-700 dark:text-emerald-300'
                            : 'border-zinc-200 text-zinc-500 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-400'
                        )}
                      >
                        {p.replace('http://', '')}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="text"
                  className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 rounded-lg outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all text-xs font-mono text-zinc-800 dark:text-zinc-200"
                  value={cfg.localH5BaseUrl || ENV_MODES.local.h5BaseUrl}
                  onChange={(e) => updateLocalBaseUrl(e.target.value)}
                  placeholder="http://localhost:8888"
                />
                <p className="text-[10px] text-zinc-400">
                  顶栏开启「本地」开关时使用此地址，与正式/测试环境域名独立记忆，切换时不再跳回 8888。
                </p>
              </div>

              {/* 语言与调试参数 */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    语言路径前缀 (Locale)
                  </label>
                  <select
                    className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 rounded-lg outline-none text-xs text-zinc-800 dark:text-zinc-200"
                    value={cfg.locale}
                    onChange={(e) => updateLocale(e.target.value)}
                  >
                    <option value="zh-hans">简体中文 (zh-hans)</option>
                    <option value="zh-hant">繁体中文 (zh-hant)</option>
                    <option value="en">English (en)</option>
                    <option value="">无前缀 (根路径)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    调试辅助参数 (safeArea & vConsole)
                  </label>
                  <label className="flex items-center gap-2 h-9 px-3 bg-zinc-50 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 rounded-lg cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfg.withDebugParams}
                      onChange={(e) => updateDebugParams(e.target.checked)}
                      className="rounded text-blue-600 focus:ring-blue-500"
                    />
                    <span className="text-xs text-zinc-600 dark:text-zinc-300">
                      勾选追加 safeArea=50 & vconsole=yes；不勾选默认 safeArea=0
                    </span>
                  </label>
                </div>
              </div>

              {/* 默认选择模块 */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  默认启动模块
                </label>
                <select
                  className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 rounded-lg outline-none text-xs text-zinc-800 dark:text-zinc-200 font-mono"
                  value={cfg.lastModuleId || 'financial-usStocks'}
                  onChange={(e) => updateModule(e.target.value)}
                >
                  {MODULE_CATEGORIES.map((cat) => (
                    <optgroup key={cat.id} label={cat.name}>
                      {H5_MODULES.filter((m) => m.category === cat.id).map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.path})
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>

              {/* 当前完整生成的 URL */}
              <div className="space-y-1.5 pt-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    最终加载完整地址 (webviewUrl)
                  </label>
                  <span className="text-[10px] text-zinc-400">支持直接手动自定义微调</span>
                </div>
                <input
                  type="text"
                  className="w-full px-3 py-2 bg-blue-50/50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800/60 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-xs font-mono text-blue-900 dark:text-blue-200"
                  value={cfg.webviewUrl}
                  onChange={(e) => setCfg({ ...cfg, webviewUrl: e.target.value })}
                  placeholder="https://..."
                />
              </div>
            </div>
          )}

          {activeTab === 'server' && (
            <div className="space-y-4">
              {/* 服务地址 */}
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    业务服务器地址 (apiBaseUrl)
                  </label>
                  <input
                    type="text"
                    className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-xs font-mono text-zinc-800 dark:text-zinc-200"
                    value={cfg.apiBaseUrl}
                    onChange={(e) => setCfg({ ...cfg, apiBaseUrl: e.target.value })}
                    placeholder="https://chat.qlyngo.com/chat"
                  />
                  <p className="text-[10px] text-zinc-400">
                    用于账号登录 API 接口（默认: https://chat.qlyngo.com/chat）
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    钱包接口服务器 (walletUrl)
                  </label>
                  <input
                    type="text"
                    className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-xs font-mono text-zinc-800 dark:text-zinc-200"
                    value={cfg.walletUrl}
                    onChange={(e) => setCfg({ ...cfg, walletUrl: e.target.value })}
                    placeholder="https://api.wallet8.top"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    客户端版本号 (appVersion)
                  </label>
                  <input
                    type="text"
                    className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-xs font-mono text-zinc-800 dark:text-zinc-200"
                    value={cfg.appVersion || ''}
                    onChange={(e) => setCfg({ ...cfg, appVersion: e.target.value })}
                    placeholder="2.0.25"
                  />
                  <p className="text-[10px] text-zinc-400">
                    默认 2.0.25。自动同步请求头 Version: android-{((cfg.appVersion || '2.0.25').trim().replace(/^android-/i, '') || '2.0.25')}、Terminal-Version 与登录参数 version
                  </p>
                </div>
              </div>

              {/* Cloudflare Turnstile 人机验证（可选兜底） */}
              <div className="space-y-3 pt-3 border-t border-zinc-100 dark:border-zinc-800">
                <div>
                  <h4 className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Cloudflare Turnstile 人机验证 (可选)
                  </h4>
                  <p className="text-[10px] text-zinc-400">
                    当前环境：{cfg.envMode === 'test' ? '测试' : cfg.envMode === 'local' ? `本地（后端：${cfg.localBackend || 'test'}）` : '正式'}。优先从当前 apiBaseUrl 的 <span className="font-mono">/captcha/config</span> 自动获取，下面是当前环境的兜底配置。
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    Turnstile 承载页 URL (turnstilePageUrl)
                  </label>
                  <input
                    type="text"
                    className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-xs font-mono text-zinc-800 dark:text-zinc-200"
                    value={cfg.turnstilePageUrl || ''}
                    onChange={(e) => setCfg({ ...cfg, turnstilePageUrl: e.target.value })}
                    placeholder="https://static.qqlink.xxx/captcha/turnstile.html"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    Turnstile Site Key (turnstileSiteKey)
                  </label>
                  <input
                    type="text"
                    className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-xs font-mono text-zinc-800 dark:text-zinc-200"
                    value={cfg.turnstileSiteKey || ''}
                    onChange={(e) => setCfg({ ...cfg, turnstileSiteKey: e.target.value })}
                    placeholder="0x4AAAAAAA..."
                  />
                </div>
              </div>

              {/* HTTP 代理 */}
              <div className="space-y-3 pt-3 border-t border-zinc-100 dark:border-zinc-800">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                      HTTP / SOCKS 代理转发
                    </h4>
                    <p className="text-[10px] text-zinc-400">
                      用于境内或开发网络访问跨境服务器
                    </p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfg.proxy.enabled}
                      onChange={(e) =>
                        setCfg({
                          ...cfg,
                          proxy: { ...cfg.proxy, enabled: e.target.checked }
                        })
                      }
                      className="sr-only peer"
                    />
                    <div className="w-9 h-5 bg-zinc-200 peer-focus:outline-none rounded-full peer dark:bg-zinc-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600" />
                  </label>
                </div>

                {cfg.proxy.enabled && (
                  <div className="space-y-1.5 animate-in fade-in duration-150">
                    <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                      代理服务器地址
                    </label>
                    <input
                      type="text"
                      className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-xs font-mono text-zinc-800 dark:text-zinc-200"
                      value={cfg.proxy.url}
                      onChange={(e) =>
                        setCfg({
                          ...cfg,
                          proxy: { ...cfg.proxy, url: e.target.value }
                        })
                      }
                      placeholder="http://127.0.0.1:7890"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'bridge' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-zinc-100 dark:border-zinc-800">
                <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  模拟设备平台
                </span>
                <div className="flex rounded-md border border-zinc-200 p-0.5 dark:border-zinc-700">
                  {(['auto', 'android', 'ios'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => bridgeConfig.setAuth('platform', p)}
                      className={cn(
                        'rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                        auth.platform === p
                          ? 'bg-blue-600 text-white'
                          : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
                      )}
                    >
                      {p === 'auto' ? '跟随设备' : p === 'ios' ? 'iOS' : 'Android'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {authFields.map((f) => {
                  const val = auth[f.key] || ''
                  return (
                    <div key={f.key} className="space-y-1">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                          {f.label}
                        </label>
                        {val && (
                          <button
                            type="button"
                            onClick={() => handleCopyField(f.key, val)}
                            className="text-[10px] text-blue-600 hover:text-blue-700 dark:text-blue-400 cursor-pointer flex items-center gap-1 font-sans"
                            title={`复制 ${f.label}`}
                          >
                            {copiedField === f.key ? (
                              <>
                                <Check className="w-2.5 h-2.5 text-emerald-600" />
                                <span className="text-emerald-600">已复制</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-2.5 h-2.5" />
                                <span>复制</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={val}
                        onChange={(e) => bridgeConfig.setAuth(f.key, e.target.value)}
                        placeholder={`mock ${f.label}`}
                        className="flex h-8 w-full rounded-md border border-zinc-200 bg-zinc-50 px-2 text-xs font-mono text-zinc-700 placeholder:text-zinc-400 focus-visible:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 select-all"
                      />
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {/* 弹窗底部操作 */}
        <div className="px-6 py-4 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between bg-zinc-50 dark:bg-zinc-900/50">
          <button
            type="button"
            onClick={handleResetDefaults}
            className="text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors cursor-pointer"
          >
            恢复默认配置
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              className="px-4 py-2 text-xs font-semibold text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors cursor-pointer"
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="button"
              className="px-6 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg shadow-lg shadow-blue-500/20 transition-all flex items-center gap-2 disabled:opacity-70 cursor-pointer"
              onClick={handleSave}
              disabled={saving}
            >
              {saving && (
                <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              )}
              {saving ? '正在保存...' : '保 存'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

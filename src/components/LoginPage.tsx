import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  LogIn,
  Mail,
  Server,
  Settings,
  ShieldCheck,
  Trash2,
  UserCheck,
  Zap
} from 'lucide-react'
import appLogo from '../assets/app-logo.jpg'
import { SettingsDialog, type AppConfig } from './SettingsDialog'
import SecurityVerifyDialog from './SecurityVerifyDialog'
import {
  DEFAULT_VERIFY_TYPES,
  ERR_NEED_SECURITY_VERIFY,
  formatApiError,
  parseVerifyRequirement
} from '../../electron/shared/verify'
import { ENV_MODES, type EnvMode } from '../config/modules'
import {
  hydrateSavedAccounts,
  loadSavedAccountsSync,
  removeSavedAccount,
  upsertSavedAccount,
  type SavedAccount
} from '../lib/savedAccounts'
import { cn } from '../lib/utils'

interface LoginPageProps {
  onLoginSuccess: (data: { token: string; userID: string }, envMode?: EnvMode) => void
  initialEnvMode?: EnvMode
  /** 退回登录页的提示信息，为空表示主动进入 */
  notice?: string
}

interface VerifyState {
  email: string
  password: string
  envMode: EnvMode
  verifiys: string[]
}

function resolveInitialEnv(initialEnvMode?: EnvMode): 'prod' | 'test' {
  const raw = initialEnvMode || (localStorage.getItem('qqlink_env_mode') as EnvMode) || 'prod'
  return raw === 'test' ? 'test' : 'prod'
}

function pickDefaultAccount(list: SavedAccount[], mode: 'prod' | 'test'): SavedAccount | undefined {
  return list.find((a) => a.envMode === mode) || list[0]
}

function LoginPage({ onLoginSuccess, initialEnvMode, notice }: LoginPageProps) {
  const [savedAccounts, setSavedAccounts] = useState<SavedAccount[]>(() => loadSavedAccountsSync())
  const [envMode, setEnvMode] = useState<'prod' | 'test'>(() => resolveInitialEnv(initialEnvMode))

  const initialPicked = useMemo(
    () => pickDefaultAccount(savedAccounts, envMode),
    // 仅用于首屏初始值
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )

  const [account, setAccount] = useState(() => initialPicked?.email || '')
  const [password, setPassword] = useState(() => initialPicked?.password || '')
  const [rememberMe, setRememberMe] = useState(() => (initialPicked ? Boolean(initialPicked.password) : true))
  const [showPassword, setShowPassword] = useState(false)

  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [showAllInDropdown, setShowAllInDropdown] = useState(true)
  const dropdownRef = useRef<HTMLDivElement | null>(null)

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [apiBaseUrl, setApiBaseUrl] = useState('')
  const [walletUrl, setWalletUrl] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)

  const [verifyState, setVerifyState] = useState<VerifyState | null>(null)
  const [verifySubmitting, setVerifySubmitting] = useState(false)
  const [verifyError, setVerifyError] = useState('')
  /** 记录已收到 20001 + needCaptcha=true 的账号，下次点击登录时先弹出人机验证再提交 */
  const pendingCaptchaMapRef = useRef<Map<string, NonNullable<Awaited<ReturnType<NonNullable<typeof window.auth>['login']>>['captcha']>>>(new Map())

  // 从 electron-store 同步已保存账号列表（仅首次挂载时拉取合并）
  useEffect(() => {
    let active = true
    const initEnv = resolveInitialEnv(initialEnvMode)
    hydrateSavedAccounts().then((merged) => {
      if (!active) return
      setSavedAccounts(merged)
      // 若当前输入框为空，自动填入当前环境最近一次使用的账号
      setAccount((prevAcc) => {
        if (prevAcc.trim()) return prevAcc
        const picked = pickDefaultAccount(merged, initEnv)
        if (picked) {
          setPassword(picked.password || '')
          setRememberMe(Boolean(picked.password) || true)
          return picked.email
        }
        return prevAcc
      })
    })
    return () => {
      active = false
    }
  }, [initialEnvMode])

  // 点击外部关闭账号下拉列表
  useEffect(() => {
    if (!dropdownOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [dropdownOpen])

  // 同步当前环境对应的服务器地址（使用主进程缓存的自定义域名，不覆盖）
  const syncEnvServer = (mode: 'prod' | 'test') => {
    const preset = ENV_MODES[mode]
    void window.appConfig
      ?.setConfig({ envMode: mode })
      .then((updated) => {
        setApiBaseUrl(updated?.apiBaseUrl || preset.apiBaseUrl)
        setWalletUrl(updated?.walletUrl || preset.walletUrl)
      })
      .catch(() => {
        setApiBaseUrl(preset.apiBaseUrl)
        setWalletUrl(preset.walletUrl)
      })
  }

  // 切换环境时，仅切换环境与对应默认账号，绝不清空 token 或覆盖自定义域名
  const handleSwitchEnv = (mode: 'prod' | 'test', options?: { keepInputs?: boolean }) => {
    setEnvMode(mode)
    setError('')
    localStorage.setItem('qqlink_env_mode', mode)
    syncEnvServer(mode)

    if (!options?.keepInputs) {
      const matched = savedAccounts.find((a) => a.envMode === mode)
      if (matched) {
        setAccount(matched.email)
        setPassword(matched.password || '')
        setRememberMe(Boolean(matched.password) || true)
      }
    }
  }

  useEffect(() => {
    const mode = resolveInitialEnv(initialEnvMode)
    setEnvMode(mode)
    syncEnvServer(mode)
  }, [initialEnvMode])

  const handleConfigSaved = (cfg: AppConfig) => {
    if (cfg.envMode === 'prod' || cfg.envMode === 'test') {
      setEnvMode(cfg.envMode)
    }
    setApiBaseUrl(cfg.apiBaseUrl)
    setWalletUrl(cfg.walletUrl)
  }

  // 过滤并排序下拉列表：当前环境排在前面，按最近登录倒序
  const visibleAccounts = useMemo(() => {
    const query = showAllInDropdown ? '' : account.trim().toLowerCase()
    const filtered = query
      ? savedAccounts.filter(
          (item) =>
            item.email.toLowerCase().includes(query) ||
            (item.userID && item.userID.toLowerCase().includes(query))
        )
      : savedAccounts

    return [...filtered].sort((a, b) => {
      const aMatch = a.envMode === envMode ? 0 : 1
      const bMatch = b.envMode === envMode ? 0 : 1
      if (aMatch !== bMatch) return aMatch - bMatch
      return (b.lastLoginAt || 0) - (a.lastLoginAt || 0)
    })
  }, [savedAccounts, account, envMode, showAllInDropdown])

  const callLogin = async (payload: {
    email: string
    password: string
    envMode: EnvMode
    emailCode?: string
    googleCode?: string
    captchaProvider?: string
    captchaToken?: string
    captchaAction?: string
  }) => {
    if (!window.auth?.login) {
      throw new Error('主窗口 Bridge 未加载（window.auth 不可用），请确认 preload 正常注入后重启应用')
    }
    const params: {
      email: string
      password: string
      emailCode?: string
      googleCode?: string
      envMode: string
      captchaProvider?: string
      captchaToken?: string
      captchaAction?: string
    } = {
      email: payload.email,
      password: payload.password,
      envMode: payload.envMode
    }
    if (payload.emailCode) params.emailCode = payload.emailCode
    if (payload.googleCode) params.googleCode = payload.googleCode
    if (payload.captchaToken) {
      params.captchaProvider = payload.captchaProvider || 'turnstile'
      params.captchaToken = payload.captchaToken
      if (payload.captchaAction) params.captchaAction = payload.captchaAction
    }
    return window.auth.login(params)
  }

  /** 若后端返回需要 Cloudflare Turnstile 人机验证，弹出验证窗口并带上一次性 token 自动重试 */
  const callLoginWithCaptcha = async (payload: {
    email: string
    password: string
    envMode: EnvMode
    emailCode?: string
    googleCode?: string
  }) => {
    const accountKey = `${payload.envMode}:${payload.email.trim().toLowerCase()}`
    const pendingCaptcha = pendingCaptchaMapRef.current.get(accountKey)

    let initialPayload: Parameters<typeof callLogin>[0] = payload
    if (pendingCaptcha) {
      console.log('[LoginPage] 账号上次触发 needCaptcha=true，本次登录前置弹出人机验证 ->', pendingCaptcha)
      if (!window.auth?.solveCaptcha) {
        return {
          success: false,
          errCode: -1,
          errMsg: '当前窗口不支持弹出 Cloudflare 人机验证（window.auth.solveCaptcha 不可用）',
          errDlt: ''
        }
      }
      const captchaRes = await window.auth.solveCaptcha(pendingCaptcha)
      if (!captchaRes?.success || !captchaRes.token) {
        return {
          success: false,
          errCode: -1,
          errMsg: captchaRes?.errMsg || (captchaRes?.cancelled ? '已取消人机验证' : '人机验证未完成'),
          errDlt: ''
        }
      }
      initialPayload = {
        ...payload,
        captchaProvider: captchaRes.provider || 'turnstile',
        captchaToken: captchaRes.token,
        captchaAction: captchaRes.action || pendingCaptcha.action || 'password_login'
      }
    }

    let result = await callLogin(initialPayload)
    if (result?.success) {
      pendingCaptchaMapRef.current.delete(accountKey)
      return result
    }

    let captchaAttempts = 0
    while (result && !result.success && result.captcha && captchaAttempts < 2) {
      // 20001（密码错误）即使带 needCaptcha=true 也不要拿同一个错误密码自动重试死循环：
      // 记录该账号需要人机验证，停下来提示用户核对密码；下次点登录时会自动前置弹出人机验证。
      if (result.errCode === 20001) {
        pendingCaptchaMapRef.current.set(accountKey, result.captcha)
        break
      }
      captchaAttempts += 1
      console.log('[LoginPage] 检测到 Cloudflare Turnstile 人机验证要求 ->', result.captcha)
      if (!window.auth?.solveCaptcha) {
        return {
          ...result,
          errMsg: '当前窗口不支持弹出 Cloudflare 人机验证（window.auth.solveCaptcha 不可用）'
        }
      }
      const captchaRes = await window.auth.solveCaptcha(result.captcha)
      if (!captchaRes?.success || !captchaRes.token) {
        return {
          ...result,
          errMsg: captchaRes?.errMsg || (captchaRes?.cancelled ? '已取消人机验证' : '人机验证未完成'),
          errDlt: ''
        }
      }
      console.log('[LoginPage] 人机验证完成，携带 token 重试登录 (token 仅内存一次性使用)')
      result = await callLogin({
        ...payload,
        captchaProvider: captchaRes.provider || 'turnstile',
        captchaToken: captchaRes.token,
        captchaAction: captchaRes.action || result.captcha.action || 'password_login'
      })
      if (result?.success) {
        pendingCaptchaMapRef.current.delete(accountKey)
        break
      }
    }

    if (result && !result.captcha) {
      pendingCaptchaMapRef.current.delete(accountKey)
    }
    return {
      ...result,
      _captchaSubmitted: Boolean(pendingCaptcha || captchaAttempts > 0)
    }
  }

  const completeLogin = async (
    result: { success: boolean; data?: { token: string; userID: string } },
    used: { email: string; password: string; envMode: EnvMode }
  ): Promise<boolean> => {
    if (result.success && result.data) {
      try {
        const nextList = await upsertSavedAccount({
          email: used.email,
          password: used.password,
          rememberPassword: rememberMe,
          envMode: used.envMode,
          userID: result.data.userID
        })
        setSavedAccounts(nextList)
        localStorage.setItem('qqlink_env_mode', used.envMode)
      } catch (e) {
        console.warn('[LoginPage] 账号存储写入失败:', e)
      }

      onLoginSuccess(
        {
          token: result.data.token,
          userID: result.data.userID
        },
        used.envMode
      )
      return true
    }
    return false
  }

  const executeLogin = async (target: { email: string; password: string; envMode: 'prod' | 'test' }) => {
    const trimmedEmail = target.email.trim()
    const trimmedPwd = target.password.trim()
    setError('')

    if (!trimmedEmail) {
      setError('请输入邮箱账号')
      return
    }
    if (!trimmedPwd) {
      setError('请输入账号密码')
      return
    }

    setLoading(true)
    setDropdownOpen(false)

    try {
      console.log('[LoginPage] 发起登录 ->', {
        email: trimmedEmail,
        envMode: target.envMode,
        server: apiBaseUrl || walletUrl
      })
      const result = await callLoginWithCaptcha({
        email: trimmedEmail,
        password: trimmedPwd,
        envMode: target.envMode
      })
      console.log('[LoginPage] 登录响应结果 ->', result)

      if (!result) throw new Error('登录接口无返回（主进程 IPC 无响应）')

      if (await completeLogin(result, { email: trimmedEmail, password: trimmedPwd, envMode: target.envMode })) {
        return
      }

      if (result?.errCode === ERR_NEED_SECURITY_VERIFY) {
        const requirement =
          result.verify ?? parseVerifyRequirement(result.errDlt, trimmedEmail) ?? {
            email: trimmedEmail,
            verifiys: [...DEFAULT_VERIFY_TYPES]
          }
        if (!requirement.email) requirement.email = trimmedEmail
        console.log('[LoginPage] 需要安全验证 ->', requirement)
        setVerifyError('')
        setVerifyState({
          email: requirement.email,
          password: trimmedPwd,
          envMode: target.envMode,
          verifiys: requirement.verifiys
        })
        return
      }

      const detailedErr =
        result?.errCode === 20001 && result?.captcha
          ? '_captchaSubmitted' in result && result._captchaSubmitted
            ? '人机验证已通过，但服务端仍返回密码错误 (20001)，请核对该账号在当前环境的密码'
            : '账号或密码错误（当前账号已触发人机验证，请核对密码后重新登录，下次登录将自动弹出人机验证）'
          : formatApiError(result?.errMsg, result?.errDlt, result?.errCode)
      setError(detailedErr)
      console.error('[LoginPage] 登录失败完整信息:', {
        errCode: result?.errCode,
        errMsg: result?.errMsg,
        errDlt: result?.errDlt,
        raw: result
      })
    } catch (err) {
      console.error('[LoginPage] 登录捕获异常:', err)
      setError(err instanceof Error ? err.message : '登录请求异常')
    } finally {
      setLoading(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    await executeLogin({ email: account, password, envMode })
  }

  const handleSelectSavedAccount = (item: SavedAccount, autoLogin = false) => {
    setAccount(item.email)
    setPassword(item.password || '')
    setRememberMe(Boolean(item.password) || true)
    setError('')
    setDropdownOpen(false)

    if (item.envMode !== envMode) {
      handleSwitchEnv(item.envMode, { keepInputs: true })
    }

    if (autoLogin && item.password) {
      void executeLogin({
        email: item.email,
        password: item.password,
        envMode: item.envMode
      })
    }
  }

  const handleDeleteSavedAccount = async (e: React.MouseEvent, item: SavedAccount) => {
    e.stopPropagation()
    const nextList = await removeSavedAccount(item.email, item.envMode)
    setSavedAccounts(nextList)
    if (nextList.length === 0) {
      setDropdownOpen(false)
    }
  }

  const handleVerifySubmit = async (options: { emailCode?: string; googleCode?: string }) => {
    if (!verifyState) return
    setVerifySubmitting(true)
    setVerifyError('')
    try {
      console.log('[LoginPage] 提交安全验证...', options)
      const result = await callLoginWithCaptcha({
        email: verifyState.email,
        password: verifyState.password,
        envMode: verifyState.envMode,
        ...options
      })
      console.log('[LoginPage] 验证响应结果 ->', result)
      if (
        await completeLogin(result, {
          email: verifyState.email,
          password: verifyState.password,
          envMode: verifyState.envMode
        })
      ) {
        setVerifyState(null)
        return
      }
      if (result?.errCode === ERR_NEED_SECURITY_VERIFY) {
        const requirement =
          result.verify ?? parseVerifyRequirement(result.errDlt, verifyState.email) ?? {
            email: verifyState.email,
            verifiys: [...DEFAULT_VERIFY_TYPES]
          }
        setVerifyState({
          ...verifyState,
          email: requirement.email || verifyState.email,
          verifiys: requirement.verifiys
        })
      }
      const msg =
        result?.errMsg ||
        result?.errDlt ||
        (result?.errCode !== undefined ? `验证失败 (错误码: ${result.errCode})` : '验证失败')
      setVerifyError(msg)
      console.error('[LoginPage] 验证失败提示:', msg)
      throw new Error(msg)
    } catch (err) {
      console.error('[LoginPage] 验证捕获异常:', err)
      throw err
    } finally {
      setVerifySubmitting(false)
    }
  }

  return (
    <div className="relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-[#070B1A] px-6 py-8 select-none">
      {/* 环境光晕与工程网格背景，消除空旷感 */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.22]"
        style={{
          backgroundImage:
            'radial-gradient(rgba(148, 163, 184, 0.35) 1px, transparent 1px)',
          backgroundSize: '24px 24px'
        }}
      />
      <div
        className="pointer-events-none absolute -top-48 -left-48 h-[720px] w-[720px] rounded-full"
        style={{
          background: 'radial-gradient(circle, rgba(37,99,235,0.28) 0%, rgba(37,99,235,0) 70%)'
        }}
      />
      <div
        className="pointer-events-none absolute -bottom-52 -right-48 h-[760px] w-[760px] rounded-full"
        style={{
          background: 'radial-gradient(circle, rgba(192,38,211,0.22) 0%, rgba(192,38,211,0) 70%)'
        }}
      />
      <div
        className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 h-[560px] w-[860px] rounded-full"
        style={{
          background: 'radial-gradient(ellipse, rgba(99,102,241,0.12) 0%, rgba(99,102,241,0) 70%)'
        }}
      />

      {/* 主体双栏 Studio 登录容器 */}
      <div className="relative z-10 grid w-full max-w-[880px] grid-cols-1 md:grid-cols-12 rounded-3xl border border-white/10 bg-white/[0.04] shadow-[0_24px_80px_-12px_rgba(0,0,0,0.65)] backdrop-blur-md overflow-visible">
        {/* 左侧：品牌视觉与工具特性面板 */}
        <div className="relative hidden md:flex md:col-span-5 flex-col justify-between rounded-l-3xl bg-gradient-to-br from-[#0D1430] via-[#11193D] to-[#1D133B] p-8 text-white overflow-hidden">
          {/* 内部微光装饰 */}
          <div className="pointer-events-none absolute -top-16 -right-16 h-56 w-56 rounded-full bg-blue-500/20 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-20 -left-16 h-64 w-64 rounded-full bg-purple-500/20 blur-3xl" />

          {/* 顶部 Logo 与标题 */}
          <div className="relative z-10">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1 text-[11px] font-medium text-blue-200/90">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
              <span>H5 Bridge Studio</span>
            </div>

            <div className="mt-7 flex items-center gap-4">
              <div className="relative shrink-0">
                <div className="pointer-events-none absolute -inset-1.5 rounded-2xl bg-gradient-to-tr from-blue-500/50 via-indigo-500/40 to-fuchsia-500/50 blur-md" />
                <img
                  src={appLogo}
                  alt="生态调试"
                  className="relative h-16 w-16 rounded-2xl object-cover shadow-xl ring-1 ring-white/20"
                />
              </div>
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-white">生态调试</h1>
                <p className="mt-1 text-xs text-slate-300/80">
                  移动端 H5 桥接与全链路联调台
                </p>
              </div>
            </div>

            {/* 核心能力列表 */}
            <div className="mt-8 space-y-3">
              <div className="flex items-start gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.04] px-3.5 py-3">
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-500/20 text-blue-300">
                  <Zap className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white">双环境丝滑热切</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                    正式 / 测试 / 本地一键切换，Token 自动复用不掉线
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.04] px-3.5 py-3">
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500/20 text-indigo-300">
                  <ShieldCheck className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white">原生级代理鉴权</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                    自动注入设备头、HMAC 签名与 RSA/AES 请求加密
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.04] px-3.5 py-3">
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-fuchsia-500/20 text-fuchsia-300">
                  <Layers className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white">域名与账号持久缓存</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                    按环境独立记忆自定义域名，历史账号下拉一键直登
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* 底部当前节点信息 */}
          <div className="relative z-10 mt-8 pt-4 border-t border-white/10">
            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
              <div className="flex items-center gap-1.5 min-w-0 font-mono" title={apiBaseUrl || walletUrl}>
                <Server className="h-3.5 w-3.5 text-blue-400 shrink-0" />
                <span className="truncate">{apiBaseUrl || walletUrl || '未配置服务器'}</span>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="shrink-0 font-medium text-blue-300 hover:text-blue-200 transition-colors cursor-pointer"
              >
                配置
              </button>
            </div>
          </div>
        </div>

        {/* 右侧：登录表单区 */}
        <div className="relative md:col-span-7 flex flex-col justify-between rounded-3xl md:rounded-l-none bg-white p-7 sm:p-9 dark:bg-slate-900">
          {/* 顶部快捷工具 */}
          <div className="absolute top-5 right-5 z-10 flex items-center gap-1">
            <button
              type="button"
              onClick={() => window.bridge?.toggleDevTools?.()}
              title="打开/关闭开发者工具"
              className="px-2 py-1 rounded-lg text-[11px] font-mono font-bold text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              F12
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              title="应用设置 (域名 / 服务节点 / 代理)"
              className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>

          <div>
            {/* 移动端 / 窄屏 Logo + 标题 */}
            <div className="flex items-center gap-3.5 mb-6">
              <img
                src={appLogo}
                alt="生态调试"
                className="h-11 w-11 rounded-xl object-cover shadow-md ring-1 ring-slate-900/10 md:hidden shrink-0"
              />
              <div>
                <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                  登录账号
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  选择已保存的历史账号一键登录，或输入新账号
                </p>
              </div>
            </div>

            {/* 退出/提示横幅 */}
            {notice && (
              <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs leading-relaxed text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                <div className="min-w-0">
                  <p className="font-semibold">当前已退出登录</p>
                  <p className="mt-0.5 break-words opacity-90">{notice}</p>
                </div>
              </div>
            )}

            {/* 登录表单 */}
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* 环境切换 */}
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100/90 p-1 border border-slate-200/80 dark:bg-slate-800/80 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => handleSwitchEnv('prod')}
                  className={cn(
                    'py-2 text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer',
                    envMode === 'prod'
                      ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs ring-1 ring-blue-500/20 font-bold'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                  )}
                >
                  <span
                    className={cn(
                      'w-1.5 h-1.5 rounded-full',
                      envMode === 'prod' ? 'bg-blue-500' : 'bg-slate-300'
                    )}
                  />
                  <span>正式环境 (main)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchEnv('test')}
                  className={cn(
                    'py-2 text-xs font-semibold rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer',
                    envMode === 'test'
                      ? 'bg-white dark:bg-slate-900 text-purple-600 dark:text-purple-400 shadow-xs ring-1 ring-purple-500/20 font-bold'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                  )}
                >
                  <span
                    className={cn(
                      'w-1.5 h-1.5 rounded-full',
                      envMode === 'test' ? 'bg-purple-500' : 'bg-slate-300'
                    )}
                  />
                  <span>测试环境 (test)</span>
                </button>
              </div>

              {/* 邮箱账号 + 历史账号下拉选择 */}
              <div className="space-y-1.5" ref={dropdownRef}>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    电子邮箱
                  </label>
                  {savedAccounts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowAllInDropdown(true)
                        setDropdownOpen((v) => !v)
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400 cursor-pointer"
                    >
                      <UserCheck className="w-3 h-3" />
                      <span>历史账号 ({savedAccounts.length})</span>
                    </button>
                  )}
                </div>

                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="email"
                    className={cn(
                      'w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-10 py-2.5 text-sm outline-none transition-all focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 dark:border-slate-700 dark:bg-slate-800 dark:focus:bg-slate-800 font-mono text-slate-800 dark:text-slate-100',
                      savedAccounts.length > 0 ? 'pr-10' : 'pr-3.5'
                    )}
                    value={account}
                    onFocus={() => {
                      if (savedAccounts.length > 0) {
                        setShowAllInDropdown(true)
                        setDropdownOpen(true)
                      }
                    }}
                    onChange={(e) => {
                      setAccount(e.target.value)
                      if (savedAccounts.length > 0) {
                        setShowAllInDropdown(false)
                        setDropdownOpen(true)
                      }
                    }}
                    placeholder="请输入邮箱，或点击右侧选择历史账号"
                    autoComplete="username"
                  />

                  {savedAccounts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowAllInDropdown(true)
                        setDropdownOpen((v) => !v)
                      }}
                      title="展开已保存账号"
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                    >
                      <ChevronDown
                        className={cn(
                          'w-4 h-4 transition-transform duration-150',
                          dropdownOpen && 'rotate-180 text-blue-600'
                        )}
                      />
                    </button>
                  )}

                  {/* 已保存账号下拉面板 */}
                  {dropdownOpen && savedAccounts.length > 0 && (
                    <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 rounded-xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/15 dark:border-slate-700 dark:bg-slate-900 overflow-hidden animate-in fade-in zoom-in-95 duration-100">
                      <div className="flex items-center justify-between px-3 py-2 bg-slate-50/90 border-b border-slate-100 dark:bg-slate-800/60 dark:border-slate-800">
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          已登录过的账号 ({visibleAccounts.length})
                        </span>
                        <span className="text-[10px] text-slate-400">点击填充 · 右侧可一键登录</span>
                      </div>

                      {visibleAccounts.length === 0 ? (
                        <div className="px-3 py-4 text-center text-xs text-slate-400">
                          无匹配的历史账号
                        </div>
                      ) : (
                        <ul className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                          {visibleAccounts.map((item) => {
                            const isSelected =
                              item.email.toLowerCase() === account.trim().toLowerCase() &&
                              item.envMode === envMode
                            const initial = item.email.slice(0, 1).toUpperCase()
                            return (
                              <li
                                key={`${item.envMode}:${item.email}`}
                                onClick={() => handleSelectSavedAccount(item, false)}
                                className={cn(
                                  'group flex items-center justify-between gap-2 px-3 py-2.5 cursor-pointer transition-colors',
                                  isSelected
                                    ? 'bg-blue-50/70 dark:bg-blue-950/30'
                                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/70'
                                )}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <span
                                    className={cn(
                                      'w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0',
                                      item.envMode === 'test'
                                        ? 'bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-300'
                                        : 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300'
                                    )}
                                  >
                                    {initial}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 truncate">
                                        {item.email}
                                      </span>
                                      <span
                                        className={cn(
                                          'text-[10px] px-1.5 py-0.2 rounded font-semibold shrink-0',
                                          item.envMode === 'test'
                                            ? 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300'
                                            : 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                                        )}
                                      >
                                        {item.envMode === 'test' ? '测试' : '正式'}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-2 mt-0.5 text-[10px] text-slate-400 font-mono">
                                      {item.userID && <span>UID: {item.userID}</span>}
                                      <span>{item.password ? '已存密码' : '未存密码'}</span>
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  {item.password && (
                                    <button
                                      type="button"
                                      disabled={loading}
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        handleSelectSavedAccount(item, true)
                                      }}
                                      title="直接用此账号登录"
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                      <LogIn className="w-3 h-3" />
                                      <span>登录</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={(e) => handleDeleteSavedAccount(e, item)}
                                    title="从历史记录中移除"
                                    className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </li>
                            )
                          })}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* 账户密码 */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  账户密码
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-10 pr-10 py-2.5 text-sm outline-none transition-all focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 dark:border-slate-700 dark:bg-slate-800 dark:focus:bg-slate-800 text-slate-800 dark:text-slate-100"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="请输入密码"
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    title={showPassword ? '隐藏密码' : '显示密码'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* 记住账号密码 */}
              <div className="flex items-center justify-between pt-0.5">
                <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-600 dark:text-slate-400 select-none">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 accent-blue-600 focus:ring-blue-500"
                  />
                  <span>保存账号与密码到本地列表</span>
                </label>
                <span className="text-[11px] text-slate-400">登录成功后自动记忆</span>
              </div>

              {error && (
                <div className="rounded-xl border border-rose-200/80 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-600 dark:border-rose-900/40 dark:bg-rose-950/30 dark:text-rose-400 break-words">
                  {error}
                </div>
              )}

              <button
                type="submit"
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 py-2.5 text-sm font-bold text-white shadow-lg shadow-blue-600/25 transition-all hover:from-blue-700 hover:to-indigo-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-70 cursor-pointer"
                disabled={loading}
              >
                {loading ? (
                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                ) : (
                  <LogIn className="w-4 h-4" />
                )}
                <span>{loading ? '正在登录...' : '立即登录'}</span>
              </button>
            </form>
          </div>

          {/* 窄屏底部服务器栏 */}
          <div className="mt-6 flex md:hidden items-center justify-between gap-2 pt-4 border-t border-slate-100 dark:border-slate-800">
            <div
              className="flex items-center gap-1.5 min-w-0 font-mono text-[11px] text-slate-500 dark:text-slate-400"
              title={apiBaseUrl || walletUrl}
            >
              <Server className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">{apiBaseUrl || walletUrl || '未配置服务器'}</span>
            </div>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 shrink-0 cursor-pointer"
            >
              域名 / 代理设置
            </button>
          </div>
        </div>
      </div>

      {/* 设置弹窗 */}
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={handleConfigSaved}
      />

      {/* 安全验证二次弹窗 */}
      {verifyState && (
        <SecurityVerifyDialog
          open
          email={verifyState.email}
          verifiys={verifyState.verifiys}
          submitting={verifySubmitting}
          error={verifyError}
          onClose={() => {
            setVerifyState(null)
            setVerifyError('')
          }}
          onSubmit={handleVerifySubmit}
        />
      )}
    </div>
  )
}

export default LoginPage

import type { BridgeConfig } from './types'
import type { EcoAppItemDTO } from '../../electron/shared/bridge'
import type { PaymentPasswordRequest } from '../components/PaymentPasswordDialog'
import { md5Hex } from '../lib/md5'

export interface EcoBridgeEvent {
  callId?: string
  kind?: 'request' | 'response' | 'event'
  resolved?: boolean
  direction: 'in' | 'out'
  action: string
  data?: unknown
}

export interface EcoBridgeHostOptions {
  executor: (script: string) => Promise<unknown>
  getConfig: () => BridgeConfig
  getLocale: () => string
  getEnvMode?: () => string
  getActiveApp?: () => EcoAppItemDTO | null
  ensureActiveApp?: () => Promise<EcoAppItemDTO | null>
  getAppVersion?: () => string
  requestPaymentPassword?: (prompt: PaymentPasswordRequest) => Promise<{ pin: string } | null>
  requestSecurityVerify?: (opts: {
    email: string
    verifiys: string[]
    emailCodeType: number
    error?: string
  }) => Promise<{ emailCode?: string; googleCode?: string } | null>
  onEvent: (event: EcoBridgeEvent) => void
  onReady?: () => void
  onClose?: () => void
}

interface EcoRequestMessage {
  id: number
  type: 'request'
  action: string
  data?: unknown
}

/**
 * 生态开放平台 SDK 宿主侧处理器（对齐原生 EcoOpenSdkBridge.kt / EcoOpenSdkHost.kt）
 *
 * 与旧版 JsBridge（WebViewJSBridge）完全独立。
 */
export class EcoOpenSdkBridge {
  private opts: EcoBridgeHostOptions
  private screenshotGuardEnabled = false
  private backGestureLocked = false
  private readyFired = false

  constructor(opts: EcoBridgeHostOptions) {
    this.opts = opts
  }

  /** 向 H5 主动推送事件（如 onPayCancel / onMinimize / onRestore / onScreenshot） */
  async pushEvent(method: string, result: Record<string, unknown> = {}): Promise<void> {
    const payload = JSON.stringify({ method, result })
    const script = `(function(){try{var m=${JSON.stringify(payload)};if(window.qqlink&&typeof window.qqlink._onMessage==='function'){window.qqlink._onMessage(m);}}catch(e){}})();`
    this.opts.onEvent({
      kind: 'event',
      direction: 'out',
      action: `[EcoSDK] event:${method}`,
      data: result
    })
    try {
      await this.opts.executor(script)
    } catch {
      // webview 可能尚未就绪
    }
  }

  resetReady(): void {
    this.readyFired = false
  }

  private async deliver(id: number, action: string, data: unknown, resolved: boolean): Promise<void> {
    const response = {
      id,
      type: 'response',
      action,
      resolved,
      rejected: !resolved,
      data: data ?? null
    }
    const encoded = encodeURIComponent(JSON.stringify(response)).replace(/\+/g, '%20')
    const script = `(function(){try{var m='${encoded}';if(typeof window.__QQLinkEcoOnNativeMessage==='function'){window.__QQLinkEcoOnNativeMessage(m);}}catch(e){}})();`
    this.opts.onEvent({
      callId: `eco:${id}`,
      kind: 'response',
      resolved,
      direction: 'out',
      action: `[EcoSDK] ${action}`,
      data
    })
    try {
      await this.opts.executor(script)
    } catch {
      // webview 可能已销毁或导航中
    }
  }

  async onMessageReceived(raw: string): Promise<void> {
    let message: EcoRequestMessage
    try {
      let decoded = raw
      try {
        decoded = decodeURIComponent(raw)
      } catch {
        // 兼容未编码 JSON
      }
      message = JSON.parse(decoded) as EcoRequestMessage
    } catch {
      return
    }
    if (!message || message.type !== 'request' || !message.action) return

    if (!this.readyFired) {
      this.readyFired = true
      this.opts.onReady?.()
    }

    const action = message.action.trim()
    const id = message.id
    const data = message.data

    this.opts.onEvent({
      callId: `eco:${id}`,
      kind: 'request',
      direction: 'in',
      action: `[EcoSDK] ${action}`,
      data
    })

    const resolve = (res: unknown) => this.deliver(id, action, res, true)
    const reject = (err: unknown) => this.deliver(id, action, err, false)

    const lower = action.toLowerCase()
    const cfg = this.opts.getConfig()
    const locale = this.opts.getLocale() || 'zh-hans'
    const appVersion = this.opts.getAppVersion?.() || '2.0.25'

    try {
      switch (lower) {
        case 'getappinfo': {
          await resolve({
            safeArea: '0px',
            appName: 'QQLink',
            version: appVersion,
            appVersion,
            platform: cfg.auth.platform === 'ios' ? 'ios' : 'android',
            language: locale === 'en' ? 'en-US' : locale === 'zh-hant' ? 'zh-TW' : 'zh-CN',
            locale
          })
          return
        }

        case 'getauth':
        case 'login': {
          let activeApp = this.opts.getActiveApp?.() || null
          if (!activeApp && this.opts.ensureActiveApp) {
            activeApp = await this.opts.ensureActiveApp()
          }
          if (!window.bridge?.getEcoAuthCode) {
            await reject({ code: 'APP_UNAVAILABLE', message: '主进程未注册 getEcoAuthCode 通道' })
            return
          }
          if (!activeApp) {
            await reject({
              code: 'APP_UNAVAILABLE',
              message: '未获取到生态应用列表，请检查登录状态或手动刷新顶部生态应用列表'
            })
            return
          }
          const envMode = this.opts.getEnvMode?.()
          const authScene = lower === 'login' ? 'silent' : undefined
          const res = await window.bridge.getEcoAuthCode(
            {
              appId: activeApp.id || undefined,
              entryUrl: activeApp.entryUrl || undefined,
              publicKey: activeApp.publicKey || undefined,
              appKey: activeApp.appKey || undefined,
              authScene
            },
            envMode
          )
          if (res?.success && res.code) {
            await resolve({ code: res.code })
          } else {
            await reject({
              code: res?.errCode || 'APP_UNAVAILABLE',
              message: res?.errMsg || '获取授权码失败'
            })
          }
          return
        }

        case 'getuserinfo': {
          const envMode = this.opts.getEnvMode?.()
          const language = locale === 'en' ? 'en-US' : locale === 'zh-hant' ? 'zh-TW' : 'zh-CN'
          const country = language.split('-')[1]?.toUpperCase() || ''
          if (window.bridge?.fetchEcoUserInfo) {
            const res = await window.bridge.fetchEcoUserInfo(envMode)
            if (res?.success) {
              await resolve({
                nickName: res.nickName || '',
                avatarUrl: res.avatarUrl || '',
                language,
                country
              })
              return
            }
          }
          await resolve({
            nickName: cfg.auth.userID ? `User_${cfg.auth.userID.slice(-4)}` : 'Guest',
            avatarUrl: '',
            language,
            country
          })
          return
        }

        case 'getlaunchoptions': {
          await resolve({})
          return
        }

        case 'getpayment': {
          const payload = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
          if (payload.isVerifyMode === true && this.opts.requestPaymentPassword) {
            const res = await this.opts.requestPaymentPassword({
              title: typeof payload.title === 'string' ? payload.title : '生态 SDK 支付密码验证',
              amount: '',
              symbol: ''
            })
            if (!res) {
              await reject({ code: 'USER_CANCEL', message: '用户取消验密' })
              return
            }
            await resolve({ status: 'success' })
            return
          }

          // 提取 orderNo（兼容 string / JSON string / nested object）
          let orderNo = ''
          const rawOrderInfo = payload.orderInfo
          if (typeof rawOrderInfo === 'string') {
            const trimmed = rawOrderInfo.trim()
            if (trimmed.startsWith('{')) {
              try {
                const parsed = JSON.parse(trimmed) as Record<string, unknown>
                orderNo = String(parsed.orderNo ?? parsed.order_no ?? parsed.orderId ?? parsed.order_id ?? '')
              } catch {
                orderNo = trimmed
              }
            } else {
              orderNo = trimmed
            }
          } else if (rawOrderInfo && typeof rawOrderInfo === 'object') {
            const o = rawOrderInfo as Record<string, unknown>
            orderNo = String(o.orderNo ?? o.order_no ?? o.orderId ?? o.order_id ?? '')
          }
          if (!orderNo) {
            orderNo = String(payload.orderNo ?? payload.order_no ?? payload.orderId ?? '')
          }
          orderNo = orderNo.trim()
          if (!orderNo) {
            await reject({ code: 'INTERNAL', message: 'missing orderInfo' })
            return
          }

          let activeApp = this.opts.getActiveApp?.() || null
          if (!activeApp && this.opts.ensureActiveApp) {
            activeApp = await this.opts.ensureActiveApp()
          }
          const envMode = this.opts.getEnvMode?.()

          if (!window.bridge?.fetchEcoPayAmount || !window.bridge?.confirmEcoPay) {
            await reject({ code: 'APP_UNAVAILABLE', message: '主进程未注册生态支付通道，请重启应用' })
            return
          }

          // 1. 查询订单金额
          const amountRes = await window.bridge.fetchEcoPayAmount(
            { appKey: activeApp?.appKey || '', orderNo },
            envMode
          )
          if (!amountRes?.success) {
            await reject({
              code: 'PAY_FAILED',
              message: amountRes?.errMsg || '查询订单金额失败'
            })
            return
          }

          const resolvedOrderNo = amountRes.orderNo || orderNo
          const coinSymbol =
            (typeof payload.coinSymbol === 'string' && payload.coinSymbol.trim()) ||
            amountRes.symbol ||
            'USDT'
          const chainSymbol =
            (typeof payload.chainSymbol === 'string' && payload.chainSymbol.trim()) || ''
          const amountText = amountRes.amount !== undefined && amountRes.amount !== '' ? String(amountRes.amount) : ''

          // 2. 唤起支付密码弹窗
          if (!this.opts.requestPaymentPassword) {
            await window.bridge.cancelEcoPay?.({ orderNo: resolvedOrderNo }, envMode)
            await reject({ code: 'APP_UNAVAILABLE', message: '未接入支付密码弹窗' })
            return
          }

          const pinRes = await this.opts.requestPaymentPassword({
            title:
              (typeof payload.title === 'string' && payload.title.trim()) ||
              `确认支付${activeApp?.name ? ` · ${activeApp.name}` : ''}`,
            amount: amountText,
            symbol: coinSymbol
          })

          if (!pinRes?.pin) {
            await window.bridge.cancelEcoPay?.({ orderNo: resolvedOrderNo }, envMode)
            await this.pushEvent('onPayCancel', { orderNo: resolvedOrderNo, reason: 'userCancel' })
            await reject({ code: 'USER_CANCEL', message: '用户取消支付' })
            return
          }

          // 3. 提交确认支付（若服务端要求邮箱/谷歌验证码，自动弹窗补齐后重试）
          const tradePassword = md5Hex(pinRes.pin)
          let emailCode = ''
          let googleCode = ''
          let confirmRes = await window.bridge.confirmEcoPay(
            {
              orderNo: resolvedOrderNo,
              tradePassword,
              googleCode,
              emailCode,
              whatsappCode: '',
              chainName: chainSymbol
            },
            envMode
          )

          // 最多重试 3 次，覆盖邮箱验证码（codeType=28）/ 谷歌验证码（对齐原生 EcoOpenPayConfirmFlow.kt）
          for (let attempt = 0; attempt < 3 && !confirmRes?.success; attempt += 1) {
            const errMsg = String(confirmRes?.errMsg || '')
            const needEmail = /邮箱验证码|email\s*code|emailCode/i.test(errMsg)
            const needGoogle = /谷歌验证码|google\s*code|googleCode|2fa/i.test(errMsg)
            if ((!needEmail && !needGoogle) || !this.opts.requestSecurityVerify) break

            let userEmail = ''
            if (needEmail) {
              try {
                const uInfo = await window.bridge.fetchEcoUserInfo?.(envMode)
                const rawEmail = uInfo?.raw?.email ?? uInfo?.raw?.Email
                if (typeof rawEmail === 'string' && rawEmail.includes('@')) {
                  userEmail = rawEmail.trim()
                }
              } catch {
                // 忽略
              }
            }

            const verifiys: string[] = []
            if (needEmail) verifiys.push('1')
            if (needGoogle) verifiys.push('2')

            const verifyRes = await this.opts.requestSecurityVerify({
              email: userEmail,
              verifiys,
              emailCodeType: 28,
              error: attempt > 0 ? errMsg : undefined
            })
            if (!verifyRes) {
              await window.bridge.cancelEcoPay?.({ orderNo: resolvedOrderNo }, envMode)
              await this.pushEvent('onPayCancel', { orderNo: resolvedOrderNo, reason: 'userCancel' })
              await reject({ code: 'USER_CANCEL', message: '用户取消安全验证' })
              return
            }
            if (verifyRes.emailCode) emailCode = verifyRes.emailCode
            if (verifyRes.googleCode) googleCode = verifyRes.googleCode

            confirmRes = await window.bridge.confirmEcoPay(
              {
                orderNo: resolvedOrderNo,
                tradePassword,
                googleCode,
                emailCode,
                whatsappCode: '',
                chainName: chainSymbol
              },
              envMode
            )
          }

          if (!confirmRes?.success) {
            await reject({
              code: 'PAY_FAILED',
              message: confirmRes?.errMsg || '支付失败'
            })
            return
          }

          await resolve({
            ...(confirmRes.data || {}),
            status: 'success',
            orderNo: resolvedOrderNo,
            coinSymbol,
            ...(chainSymbol ? { chainSymbol, chainName: chainSymbol } : {})
          })
          return
        }

        case 'choosepaymentmethod': {
          const envMode = this.opts.getEnvMode?.()
          if (!window.bridge?.fetchEcoPayChainCoins) {
            await resolve({ status: 'cancel' })
            return
          }
          const res = await window.bridge.fetchEcoPayChainCoins(envMode)
          if (!res?.success || !Array.isArray(res.coins) || res.coins.length === 0) {
            await reject({
              code: 'APP_UNAVAILABLE',
              message: res?.errMsg || '暂无可用付款方式（payChainCoins 为空）'
            })
            return
          }
          const req = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
          const coinFilter = Array.isArray(req.coinSymbols)
            ? new Set(req.coinSymbols.map((s) => String(s).toUpperCase()))
            : null
          const chainFilter = Array.isArray(req.chainSymbols)
            ? new Set(req.chainSymbols.map((s) => String(s).toUpperCase()))
            : null

          // 从接口返回中挑出第一条符合筛选条件的 coin + chain
          let picked: { coinSymbol: string; chainSymbol: string; chainName?: string } | null = null
          for (const item of res.coins) {
            if (!item || typeof item !== 'object') continue
            const c = item as Record<string, unknown>
            const coinSymbol = String(c.coinSymbol ?? c.cryptoSymbol ?? c.symbol ?? '').trim()
            if (coinFilter && coinFilter.size > 0 && !coinFilter.has(coinSymbol.toUpperCase())) continue
            const chains = Array.isArray(c.chains) ? c.chains : []
            if (chains.length > 0) {
              for (const ch of chains) {
                if (!ch || typeof ch !== 'object') continue
                const chObj = ch as Record<string, unknown>
                const chainSymbol = String(chObj.chainSymbol ?? chObj.chain ?? chObj.symbol ?? '').trim()
                if (chainFilter && chainFilter.size > 0 && !chainFilter.has(chainSymbol.toUpperCase())) continue
                picked = {
                  coinSymbol,
                  chainSymbol,
                  chainName: String(chObj.chainName ?? chObj.name ?? chainSymbol)
                }
                break
              }
            } else {
              const chainSymbol = String(c.chainSymbol ?? c.chain ?? '').trim()
              if (chainFilter && chainFilter.size > 0 && !chainFilter.has(chainSymbol.toUpperCase())) continue
              picked = { coinSymbol, chainSymbol, chainName: chainSymbol }
            }
            if (picked) break
          }

          if (!picked) {
            await reject({
              code: 'APP_UNAVAILABLE',
              message: '过滤后无可选链路/币种，请检查 chainSymbols/coinSymbols'
            })
            return
          }
          await resolve({
            status: 'success',
            coinSymbol: picked.coinSymbol,
            chainSymbol: picked.chainSymbol,
            chainName: picked.chainName || picked.chainSymbol
          })
          return
        }

        case 'vibrate': {
          await resolve({ ok: true })
          return
        }

        case 'setscreenshotguard': {
          const body = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
          this.screenshotGuardEnabled = Boolean(body.enable ?? body.enabled)
          await resolve({ enabled: this.screenshotGuardEnabled })
          return
        }

        case 'setbackgesturelock': {
          const body = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
          this.backGestureLocked = Boolean(body.enable ?? body.enabled ?? body.lock)
          await resolve({ enabled: this.backGestureLocked })
          return
        }

        case 'openesim':
        case 'tosystemscan': {
          await resolve({ ok: false, reason: '桌面调试环境不支持系统 eSIM/扫码能力' })
          return
        }

        case 'openurl': {
          const url =
            typeof data === 'string'
              ? data
              : data && typeof data === 'object' && typeof (data as Record<string, unknown>).url === 'string'
                ? ((data as Record<string, unknown>).url as string)
                : ''
          if (!url || !/^https?:\/\//i.test(url)) {
            await reject({ code: 'INVALID_PARAMS', message: 'openUrl 需要有效的 http(s) URL' })
            return
          }
          await window.bridge?.openExternal(url)
          await resolve(true)
          return
        }

        case 'minimize': {
          await resolve({ status: 'minimized' })
          await this.pushEvent('onMinimize', { reason: 'bridge' })
          return
        }

        case 'back':
        case 'close': {
          await resolve(true)
          this.opts.onClose?.()
          return
        }

        case 'share': {
          await resolve({ status: 'success', platform: 'mock' })
          return
        }

        case 'tochat': {
          await resolve(true)
          return
        }

        case 'navigatetominiapp': {
          await resolve({ status: 'success' })
          return
        }

        case 'openapppage': {
          await resolve({ ok: true })
          return
        }

        case 'postnotification': {
          await resolve({ status: 'shown' })
          return
        }

        case 'toagentcenter':
        case 'toactivitycenter':
        case 'tokeepbit':
        case 'tousstock':
        case 'tousstocks':
        case 'service_43':
        case 'button_43': {
          await resolve(true)
          return
        }

        default: {
          await reject({
            code: 'APP_UNAVAILABLE',
            message: `handler not supported: ${action}`
          })
        }
      }
    } catch (err) {
      await reject({
        code: 'INTERNAL',
        message: err instanceof Error ? err.message : String(err)
      })
    }
  }
}

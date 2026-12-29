import { app, BrowserWindow, ipcMain, shell, dialog, webContents, session } from 'electron'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import Store from 'electron-store'
import { writeFile } from 'node:fs/promises'

// 忽略自签名/测试环境 SSL 证书错误，还原移动端环境
app.commandLine.appendSwitch('ignore-certificate-errors')
app.commandLine.appendSwitch('disable-site-isolation-trials')
app.commandLine.appendSwitch('disable-web-security')
import { v4 as uuidv4 } from 'uuid'
import { STORE_CHANNELS } from '../shared/types'
import {
  BRIDGE_CHANNELS,
  type HttpRequestPayload,
  type PureBApiRequestPayload,
  type SaveImagePayload,
  type UploadFilePayload
} from '../shared/bridge'
import { uploadImageFile } from './upload'
import { loadConfig, saveConfig, ENV_PRESETS, getClientVersion, type AppConfig, type EnvMode } from './config'
import {
  fetchEcoAppList,
  fetchEcoAuthCode,
  fetchEcoPayAmount,
  confirmEcoPay,
  cancelEcoPay,
  fetchEcoPayChainCoins,
  fetchEcoUserInfo
} from './ecoApi'
import { openTurnstileDialog } from './turnstile'
import {
  formatApiError,
  getWalletCaptchaAction,
  parseCaptchaRequirement,
  type CaptchaRequirement
} from '../shared/verify'
import {
  saveToken,
  saveKbitAppSecret,
  getKbitAppSecret,
  getToken,
  getUserID,
  isTokenValid,
  clearToken,
  getAuthInfo,
  getAuthTokens
} from './auth'
import {
  UsStockWsManager,
  derivePrivateWsUrl,
  resolveWsKind,
  type UsStockPublicPayload
} from './usStockWs'
import { WS_CHANNELS, type WsIncomingPayload, type WsKind } from '../shared/ws'
import { getProxyAgent } from './proxy'
import { executePureBApiRequest } from './purebApiRequest'
import {
  login as loginApi,
  sendPureBLoginEmailCode,
  getMachineId,
  type LoginParams,
  type LoginResult
} from './api'
import {
  sendEmailCode,
  fetchPubKey,
  encryptRequestData,
  getWalletSignSecret,
  generateWalletSignature,
  refreshWalletSession,
  getWalletErrCode,
  getWalletErrMsg
} from './walletApi'
import {
  isXueqiuHost,
  isXueqiuTokenEndpoint,
  getXueqiuTokenPayload,
  patchXueqiuHeaders
} from './xueqiuToken'

function resolveUsStockPublicWsUrl(): string {
  const cfg = loadConfig()
  const rawEnvMode = cfg.envMode || 'prod'
  const envMode = rawEnvMode === 'local' ? (cfg.localBackend || 'test') : rawEnvMode
  const defaultUrl =
    envMode === 'test'
      ? 'wss://wstest.keepbit.xyz/v2/ws/public'
      : 'wss://wss.keepbit.xyz/v2/ws/public'
  const configured = (cfg.usStockWsUrl || '').trim()
  // 旧默认地址 wss://ws.keepbit.com/v2/ws/public 已失效，自动迁移到手机端真实域名
  if (!configured || /:\/\/ws\.keepbit\.com\b/i.test(configured)) {
    return defaultUrl
  }
  return configured
}

// 美股行情 WS 管理器（公共行情 + 私有订单/持仓/账户）
const usStockWsManager = new UsStockWsManager(
  () => resolveUsStockPublicWsUrl(),
  () => {
    const cfg = loadConfig()
    const rawEnvMode = cfg.envMode || 'prod'
    const envMode = rawEnvMode === 'local' ? (cfg.localBackend || 'test') : rawEnvMode
    const tokens = getAuthTokens(envMode)
    const kbit = getKbitAppSecret(envMode)
    const url = derivePrivateWsUrl(resolveUsStockPublicWsUrl())
    if (!tokens.kbitToken || !kbit.kbitAppSecret) {
      return { url, credential: null }
    }
    return {
      url,
      credential: {
        apiKey: kbit.kbitAppKey || cfg.usStockWsApiKey || 'kbappSys',
        secretKey: kbit.kbitAppSecret,
        passphrase: tokens.kbitToken,
        clientType: 'web'
      }
    }
  },
  () => {
    const agent = getProxyAgent()
    console.log(`[UsStockWs] 建连模式: ${agent ? 'proxy' : 'direct'}`)
    // 不要给 HttpsProxyAgent 叠传 rejectUnauthorized: false（https-proxy-agent@9 + ws@8 下会导致 TLS 握手挂起/10s 断开）
    return agent ? { agent, handshakeTimeout: 10000 } : { handshakeTimeout: 10000 }
  },
  (kind, data) => {
    const payload = { kind, data, timestamp: Date.now() }
    BrowserWindow.getAllWindows().forEach((win) => {
      if (!win.isDestroyed()) {
        win.webContents.send(WS_CHANNELS.MESSAGE, payload)
      }
    })
  },
  (kind, status, detail) => {
    const payload = { kind, status, detail, timestamp: Date.now() }
    console.log(`[UsStockWs] ${kind} status -> ${status}`, detail ?? '')
    BrowserWindow.getAllWindows().forEach((win) => {
      if (!win.isDestroyed()) {
        win.webContents.send(WS_CHANNELS.STATUS, payload)
      }
    })
  }
)

function registerUsStockWsIpc(): void {
  ipcMain.handle(WS_CHANNELS.CLIENT_SEND, (_event, incoming: WsIncomingPayload) => {
    try {
      const rawText = incoming?.text || '{}'
      let parsed: UsStockPublicPayload = {}
      try {
        const json = JSON.parse(rawText)
        parsed = json && typeof json === 'object' ? (json as UsStockPublicPayload) : { raw: rawText }
      } catch {
        parsed = { raw: rawText }
      }
      const kind: WsKind = incoming?.kind || resolveWsKind(parsed)
      return usStockWsManager.handle(kind, parsed)
    } catch (err) {
      console.error('[UsStockWs] 处理指令失败:', err)
      return { success: false, msg: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle(WS_CHANNELS.GET_STATUS, () => usStockWsManager.getStatus())
}

// 全局持久化存储实例
const store = new Store({
  name: 'app-data',
  defaults: {}
})

let mainWindow: BrowserWindow | null = null
let webviewDevToolsWin: BrowserWindow | null = null

function closeWebviewDevToolsWindow(): void {
  if (webviewDevToolsWin && !webviewDevToolsWin.isDestroyed()) {
    try {
      webviewDevToolsWin.close()
    } catch {
      // 忽略
    }
  }
  webviewDevToolsWin = null
}

function createWindow(): void {
  const iconPath = join(__dirname, '../../build/icon.png')
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    title: '生态调试',
    ...(existsSync(iconPath) ? { icon: iconPath } : {}),
    autoHideMenuBar: true,
    webPreferences: {
      preload: existsSync(join(__dirname, '../preload/index.cjs'))
        ? join(__dirname, '../preload/index.cjs')
        : join(__dirname, '../preload/index.mjs'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('closed', () => {
    closeWebviewDevToolsWindow()
    mainWindow = null
  })

  // 开发环境加载 dev server，生产环境加载打包产物
  if (process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

/**
 * 注册 electron-store 的 IPC 处理器
 * 所有持久化数据通过主进程统一读写，渲染进程无法直接访问文件系统
 */
function registerStoreIpc(): void {
  ipcMain.handle(STORE_CHANNELS.GET, (_event, key: string) => {
    return store.get(key)
  })

  ipcMain.handle(STORE_CHANNELS.SET, (_event, key: string, value: unknown) => {
    store.set(key, value)
    // 广播变更给所有窗口（多窗口同步）
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send(STORE_CHANNELS.CHANGE, key, value)
    })
  })

  ipcMain.handle(STORE_CHANNELS.DELETE, (_event, key: string) => {
    store.delete(key)
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send(STORE_CHANNELS.CHANGE, key, undefined)
    })
  })

  ipcMain.handle(STORE_CHANNELS.CLEAR, () => {
    store.clear()
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send(STORE_CHANNELS.CHANGE, '*', undefined)
    })
  })
}

let activeWalletWs: WebSocket | null = null
const touchEmulationListeners = new Set<number>()

/**
 * registerStoreIpc 之外的桥接 IPC 处理器
 * 用于模拟 Flutter 端原生能力（JsBridgeProxy、JsBridgeNodeConfig、JsBridgeWalletWs）
 */
function registerBridgeIpc(): void {
  // 返回 webview preload 脚本的绝对路径（旧版内部桥）
  ipcMain.handle(BRIDGE_CHANNELS.GET_PRELOAD_PATH, () => {
    const cjs = join(__dirname, '../preload/bridge-preload.cjs')
    return existsSync(cjs) ? cjs : join(__dirname, '../preload/bridge-preload.mjs')
  })

  // 返回生态开放平台 WebView SDK preload 脚本的绝对路径（与旧版完全隔离）
  ipcMain.handle(BRIDGE_CHANNELS.GET_ECO_PRELOAD_PATH, () => {
    const cjs = join(__dirname, '../preload/eco-bridge-preload.cjs')
    return existsSync(cjs) ? cjs : join(__dirname, '../preload/eco-bridge-preload.mjs')
  })

  // 生态开放平台：获取应用列表（GET /v1/app/list）
  ipcMain.handle(BRIDGE_CHANNELS.ECO_LIST_APPS, async (_event, envMode?: EnvMode) => {
    return fetchEcoAppList(envMode)
  })

  // 生态开放平台：换取一次性授权码（POST /v1/openApp/authCode）
  ipcMain.handle(
    BRIDGE_CHANNELS.ECO_GET_AUTH_CODE,
    async (
      _event,
      payload: { appId?: number; entryUrl?: string; publicKey?: string; appKey?: string; authScene?: string },
      envMode?: EnvMode
    ) => {
      return fetchEcoAuthCode(payload || {}, envMode)
    }
  )

  // 生态开放平台：查询订单金额（POST /v1/openApp/payAmount）
  ipcMain.handle(
    BRIDGE_CHANNELS.ECO_PAY_AMOUNT,
    async (_event, payload: { appKey?: string; orderNo: string }, envMode?: EnvMode) => {
      return fetchEcoPayAmount(payload, envMode)
    }
  )

  // 生态开放平台：确认支付（POST /v1/openApp/payConfirm）
  ipcMain.handle(
    BRIDGE_CHANNELS.ECO_PAY_CONFIRM,
    async (
      _event,
      payload: {
        orderNo: string
        tradePassword: string
        googleCode?: string
        emailCode?: string
        whatsappCode?: string
        chainName?: string
      },
      envMode?: EnvMode
    ) => {
      return confirmEcoPay(payload, envMode)
    }
  )

  // 生态开放平台：取消关单（POST /v1/openApp/payCancel）
  ipcMain.handle(
    BRIDGE_CHANNELS.ECO_PAY_CANCEL,
    async (_event, payload: { orderNo: string }, envMode?: EnvMode) => {
      return cancelEcoPay(payload, envMode)
    }
  )

  // 生态开放平台：可用付款币种/链路（GET /v1/openApp/payChainCoins）
  ipcMain.handle(BRIDGE_CHANNELS.ECO_PAY_CHAIN_COINS, async (_event, envMode?: EnvMode) => {
    return fetchEcoPayChainCoins(envMode)
  })

  // 生态开放平台：用户信息（GET /v1/user/getUserInfo）
  ipcMain.handle(BRIDGE_CHANNELS.ECO_USER_INFO, async (_event, envMode?: EnvMode) => {
    return fetchEcoUserInfo(envMode)
  })

  // 外部浏览器/系统默认应用打开链接（launchUrl handler）
  ipcMain.handle(BRIDGE_CHANNELS.OPEN_EXTERNAL, async (_event, url: string) => {
    if (!url) return
    await shell.openExternal(url)
  })

  // proxy handler：模拟 Flutter 端 JsBridgeProxy 代发 HTTP 请求（自动注入鉴权/签名/加密）
  ipcMain.handle(
    BRIDGE_CHANNELS.HTTP_REQUEST,
    async (_event, payload: HttpRequestPayload) => {
      const appConfig = loadConfig()
      const { method = 'POST', params, header } = payload
      let rawUrl = (payload.url || '').trim()

      // 1. 补齐相对路径与 BaseURL
      if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
        const isRelativeIm =
          rawUrl.startsWith('/im/') ||
          rawUrl.startsWith('im/') ||
          rawUrl.startsWith('/chat/') ||
          rawUrl.startsWith('chat/')
        const base = isRelativeIm
          ? appConfig.apiBaseUrl
          : appConfig.walletUrl
        const cleanBase = base.replace(/\/+$/, '')
        const cleanPath = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`
        rawUrl = `${cleanBase}${cleanPath}`
      }

      const target = new URL(rawUrl)
      if (params) {
        Object.entries(params).forEach(([key, value]) => {
          if (value === undefined || value === null) return
          target.searchParams.set(key, String(value))
        })
      }

      const headers: Record<string, string> = {
        ...(header ?? {})
      }

      // 2. 仅对 QQLink 自家域名注入设备头 / 钱包鉴权。
      //    不能用 host.startsWith('api.')：美股行情会请求 api.xueqiu.com，
      //    误判成 Wallet 后会带上 Authorization、HMAC 签名，雪球直接 400。
      // 本地模式的 H5 跑在 localhost，但账号与接口属于它选定的后端环境（auth_local.json 不存在），
      // 所以读 token 时要回落到该后端环境，否则 token 全空 → 所有接口 401 → 被强制退出。
      const rawEnvMode = appConfig.envMode || 'prod'
      const envMode = rawEnvMode === 'local' ? (appConfig.localBackend || 'test') : rawEnvMode
      const deviceId = getMachineId()
      const userId = getUserID(envMode)
      const tokens = getAuthTokens(envMode)

      const hasHeader = (name: string) =>
        Object.keys(headers).some((k) => k.toLowerCase() === name.toLowerCase())

      const hostname = target.hostname.toLowerCase()
      const isSameOrigin = (base?: string) => {
        if (!base) return false
        try {
          return target.origin === new URL(base).origin
        } catch {
          return false
        }
      }
      // 一律注入身份，不再维护域名白名单：H5 换任何接口域名（vmorw / qqlinkgo 等）都能直接工作。
      // 唯一例外是雪球行情：它不带设备头，被带上 QQLink 签名反而会被拒。
      const isXueqiu = isXueqiuHost(hostname)
      const isFirstParty = !isXueqiu
      // 优先按新版统一网关路径前缀区分（/im/* vs /wallet/*），兼容旧版 chat.* / apiBaseUrl 同源判断
      const pathname = target.pathname.toLowerCase()
      const isNewImPath = pathname === '/im' || pathname.startsWith('/im/')
      const isNewWalletPath = pathname === '/wallet' || pathname.startsWith('/wallet/')
      const isChat =
        !isXueqiu &&
        (isNewImPath ||
          (!isNewWalletPath &&
            (hostname.startsWith('chat.') ||
              pathname.startsWith('/chat/') ||
              isSameOrigin(appConfig.apiBaseUrl))))
      const isWallet = !isXueqiu && !isChat

      // H5 对 oauth/token 发的是空 POST，雪球会 400。宿主按 Flutter/PC 的表单重放并回给 H5。
      if (isXueqiuTokenEndpoint(target)) {
        const startTime = Date.now()
        try {
          console.log(`[Proxy Bridge] >>> 代取雪球 token ${target.toString()}`)
          const tokenData = await getXueqiuTokenPayload()
          const duration = Date.now() - startTime
          console.log(`[Proxy Bridge] <<< 200 /provider/oauth/token (${duration}ms)`)
          return {
            status: 200,
            statusText: 'OK',
            data: tokenData,
            headers: { 'content-type': 'application/json' },
            timeMs: duration,
            sizeBytes: JSON.stringify(tokenData).length,
            requestInfo: {
              url: target.toString(),
              method: 'POST',
              headers,
              body: undefined
            }
          }
        } catch (err: any) {
          const duration = Date.now() - startTime
          console.error(`[Proxy Bridge] 雪球 token 获取失败:`, err?.message || err)
          return {
            status: 500,
            statusText: 'Internal Error',
            data: { error_description: err?.message || 'xueqiu token error', error_code: 'proxy' },
            headers: {},
            timeMs: duration,
            sizeBytes: 0,
            requestInfo: {
              url: target.toString(),
              method: 'POST',
              headers,
              body: undefined
            }
          }
        }
      }

      if (isXueqiu) {
        Object.assign(headers, await patchXueqiuHeaders(target, headers))
      }

      if (isFirstParty) {
        const { version, fullVersion } = getClientVersion()
        if (!hasHeader('DeviceId')) headers['DeviceId'] = deviceId
        if (!hasHeader('Deviceld')) headers['Deviceld'] = deviceId
        if (!hasHeader('AppType')) headers['AppType'] = 'QQLink'
        if (!hasHeader('Accept-Language')) headers['Accept-Language'] = 'zh-CN'
        if (!hasHeader('Version')) headers['Version'] = fullVersion
        if (!hasHeader('Terminal-Version')) headers['Terminal-Version'] = version
        if (userId && !hasHeader('userId') && !hasHeader('userID')) {
          headers['userId'] = userId
        }
      } else {
        console.log(`[Proxy Bridge] 第三方请求，跳过 Wallet/Chat 鉴权注入: ${target.host}`)
      }

      let finalBody = payload.body

      // 3. 针对 Wallet 接口：注入 Token、签名及 RSA+AES 加密
      if (isWallet) {
        const walletToken = tokens.walletToken || tokens.token
        // 无 token 时不加 Authorization 头（空 Bearer 会让服务端直接返回 token解析失败），
        // 但一定要打日志，H5 选错环境/未登录时一眼能看出来
        if (!hasHeader('Authorization') && walletToken) {
          headers['Authorization'] = `Bearer ${walletToken}`
        }
        console.log(
          `[Proxy Bridge] Wallet 鉴权 ${method.toUpperCase()} ${target.host}${target.pathname} Authorization=${
            walletToken || '(未注入，当前环境未登录?)'
          } hasWalletToken=${Boolean(tokens.walletToken)} hasSecret=${Boolean(tokens.secretKey)}`
        )
        // 对齐 Flutter WalletDio：Kbit-Token 带 Bearer 前缀
        if (!hasHeader('Kbit-Token') && tokens.kbitToken) {
          headers['Kbit-Token'] = `Bearer ${tokens.kbitToken}`
        }
        if (!hasHeader('operationID')) {
          headers['operationID'] = uuidv4()
        }

        // 检查 body 加密
        const isPostOrPut = ['POST', 'PUT', 'PATCH'].includes(method.toUpperCase())
        if (isPostOrPut && finalBody !== undefined && finalBody !== null) {
          let bodyObj: Record<string, unknown> | null = null
          if (typeof finalBody === 'string') {
            try {
              bodyObj = JSON.parse(finalBody)
            } catch {
              bodyObj = null
            }
          } else if (typeof finalBody === 'object') {
            bodyObj = { ...(finalBody as Record<string, unknown>) }
          }

          // 如果尚未加密 (未包含 data 与 aes_key)
          const isEncrypted = bodyObj && typeof bodyObj.data === 'string' && typeof bodyObj.aes_key === 'string'
          if (bodyObj && !isEncrypted) {
            try {
              const pubKey = await fetchPubKey(appConfig.walletUrl)
              finalBody = encryptRequestData(bodyObj, pubKey)
            } catch (err) {
              console.warn('[Proxy Bridge] 获取公钥或加密失败，保持原文发送:', err)
            }
          }
        }

        // 先打印「H5 已带签名」的原文，方便和本地 sign.ts 复算比对（这里不重新签名，避免改坏已通过的链路）
        if (hasHeader('X-Signature')) {
          const queryDump = Array.from(target.searchParams.entries())
            .map(([k, v]) => `${k}=${v}`)
            .join('&')
          console.log(
            `[Proxy Bridge] 沿用 H5 签名 ${method.toUpperCase()} ${target.pathname} | query="${queryDump}" | params=${JSON.stringify(params ?? null)} | ts=${headers['X-Timestamp'] ?? headers['x-timestamp']} nonce=${headers['X-Nonce'] ?? headers['x-nonce']} sig=${headers['X-Signature'] ?? headers['x-signature']}`
          )
        }

        // 对齐 Flutter WalletDio.genSign：无论 GET 还是 POST 请求，缺少签名头时均需计算注入
        if (!hasHeader('X-Signature')) {
          // 签名数据必须和真正发出去的报文一致。
          // 原写法「有 body 就用 body，否则用 params」：
          //   1) GET 时 payload.body 若是空对象/空字符串，会把 query 顶掉 → 服务端签名失败-1；
          //   2) H5 把 ?activityId=xx 直接拼进 url（appRequest.get），params 为空，
          //      签名只剩 "ts&nonce" → 同样 401。
          // Flutter: options.data ?? options.queryParameters。
          // Dio 的 data 只在 POST 的 JSON body 里出现（见 wallet_dio.dart），GET 用 queryParameters；
          // 空 body 视为没有 body。
          const hasBody =
            finalBody !== undefined &&
            finalBody !== null &&
            !(typeof finalBody === 'string' && finalBody.trim() === '') &&
            !(typeof finalBody === 'object' && !Array.isArray(finalBody) && Object.keys(finalBody as object).length === 0)

          let signData: unknown = hasBody ? finalBody : params
          // GET/DELETE：参数以 query 为准。H5 可能把 query 拼进 url（appRequest.get），
          // 此时 params 为空，需回读 target 上的 searchParams。
          if (!hasBody && (method || '').toUpperCase() !== 'POST') {
            const queryParams: Record<string, string> = {}
            target.searchParams.forEach((v, k) => {
              queryParams[k] = v
            })
            signData = Object.keys(queryParams).length > 0 ? queryParams : params
          }
          if (typeof signData === 'string') {
            try {
              signData = JSON.parse(signData)
            } catch {}
          }
          const authHeader = headers['Authorization'] || headers['authorization']
          const secret = getWalletSignSecret(
            authHeader || tokens.walletToken || tokens.token,
            tokens.secretKey
          )
          if (secret) {
            const signResult = generateWalletSignature({
              data: signData,
              secret
            })
            headers['X-Timestamp'] = String(signResult.timestamp)
            headers['X-Nonce'] = signResult.nonce
            headers['X-Signature'] = signResult.signature
            // 打印签名原文（不含 secret），服务端 401 签名失败时可据此逐字复算
            const signPlain =
              signData && typeof signData === 'object'
                ? Object.keys(signData as Record<string, unknown>)
                    .sort()
                    .map((k) => `${(signData as Record<string, unknown>)[k]}`)
                    .join('&')
                : ''
            console.log(
              `[Proxy Bridge] 签名 ${method.toUpperCase()} ${target.origin}${target.pathname} 原文="${signPlain}&${signResult.timestamp}&${signResult.nonce}" -> ${signResult.signature}`
            )
          } else {
            console.warn('[Proxy Bridge] 警告: 未能提取到 HMAC secretKey，无法生成 X-Signature!')
          }
        }
      }

      // 4. 针对 Chat 接口：注入 chatToken 与 operationID
      if (isChat) {
        if (!hasHeader('token') && (tokens.chatToken || tokens.token)) {
          headers['token'] = tokens.chatToken || tokens.token
        }
        if (!hasHeader('operationID')) {
          headers['operationID'] = uuidv4()
        }
      }

      let requestBody: string | undefined
      if (finalBody !== undefined && finalBody !== null) {
        requestBody = typeof finalBody === 'string' ? finalBody : JSON.stringify(finalBody)
        if (!headers['content-type'] && !headers['Content-Type']) {
          headers['content-type'] = 'application/json'
        }
      }

      const startTime = Date.now()
      try {
        console.log(`[Proxy Bridge] >>> ${method.toUpperCase()} ${target.toString()}`)
        const res = await fetch(target.toString(), {
          method: method.toUpperCase(),
          headers,
          body: requestBody
        })

        const duration = Date.now() - startTime
        const responseHeaders: Record<string, string> = {}
        res.headers.forEach((val, key) => {
          responseHeaders[key] = val
        })

        const text = await res.text()
        let data: unknown = text
        try {
          data = JSON.parse(text)
        } catch {
          // 非 JSON 原样保持
        }
        console.log(`[Proxy Bridge] <<< ${res.status} ${target.pathname} (${duration}ms)`)
        if (data && typeof data === 'object') {
          const d = data as any
          const code = d.errCode ?? d.ErrCode ?? d.code
          const msg = d.errMsg ?? d.ErrMsg ?? d.message ?? d.errDlt
          if (code && code !== 0 && code !== 200) {
            console.warn(`[Proxy Bridge] 接口返回异常 [code: ${code}]: ${msg} (${target.pathname})`)
          }
        }
        return {
          status: res.status,
          statusText: res.statusText || (res.status >= 200 && res.status < 300 ? 'OK' : 'Error'),
          data,
          headers: responseHeaders,
          timeMs: duration,
          sizeBytes: new TextEncoder().encode(text).length,
          requestInfo: {
            url: target.toString(),
            method: method.toUpperCase(),
            headers,
            body: finalBody
          }
        }
      } catch (err: any) {
        const duration = Date.now() - startTime
        console.error(`[Proxy Bridge] 请求失败:`, err?.message || err)
        return {
          status: 500,
          statusText: 'Internal Error',
          // isNetworkError 用于区分「网络/代理失败」与「真正的 token 失效」：
          // H5 侧 checkAuthError 见到该标记只提示网络异常，不会清空登录态。
          data: {
            errCode: -1,
            errMsg: err?.message || 'Proxy request error',
            isNetworkError: true
          },
          headers: {},
          timeMs: duration,
          sizeBytes: 0,
          requestInfo: {
            url: target.toString(),
            method: method.toUpperCase(),
            headers,
            body: finalBody
          }
        }
      }
    }
  )

  // Pure-B apiRequest v2：独立于旧 proxy，主进程执行严格路由/鉴权策略。
  ipcMain.handle(
    BRIDGE_CHANNELS.PUREB_API_REQUEST,
    async (_event, payload: PureBApiRequestPayload) => executePureBApiRequest(payload)
  )

  // getNodeConfig handler：返回当前环境对应的节点 txt 原文（还原 Flutter JsBridgeNodeConfig）
  ipcMain.handle(BRIDGE_CHANNELS.GET_NODE_CONFIG, () => {
    const cfg = loadConfig()
    const preset = ENV_PRESETS[cfg.envMode === 'local' ? (cfg.localBackend || 'test') : cfg.envMode] || ENV_PRESETS.prod
    // 本地 H5 也按所选后端环境下发节点
    const envLabel = cfg.envMode === 'local' ? `local→${cfg.localBackend || 'test'}` : cfg.envMode
    console.log(`[Proxy Bridge] getNodeConfig (${envLabel}): ${preset.nodeConfigUrl}`)
    return {
      data: {
        url: preset.nodeConfigUrl,
        content: preset.nodeConfigContent
      }
    }
  })

  // walletWs handler：WebSocket 代理（还原 Flutter JsBridgeWalletWs）
  ipcMain.handle(BRIDGE_CHANNELS.WALLET_WS, (event, data: unknown) => {
    const cfg = loadConfig()
    const rawEnvMode = cfg.envMode || 'prod'
    const envMode = rawEnvMode === 'local' ? (cfg.localBackend || 'test') : rawEnvMode
    const tokens = getAuthTokens(envMode)
    const payload = (data && typeof data === 'object' && 'data' in (data as any))
      ? (data as any).data
      : data
    const obj = (payload && typeof payload === 'object') ? (payload as Record<string, unknown>) : {}
    const op = obj.op

    if (op === 'close') {
      if (activeWalletWs) {
        activeWalletWs.close()
        activeWalletWs = null
      }
      return true
    }

    if (op === 'connect' || !activeWalletWs) {
      if (activeWalletWs) {
        activeWalletWs.close()
        activeWalletWs = null
      }

      const walletUrlObj = new URL(cfg.walletUrl)
      const wsProtocol = walletUrlObj.protocol === 'https:' ? 'wss:' : 'ws:'
      const wsUrl = `${wsProtocol}//${walletUrlObj.host}/ws?token=${encodeURIComponent(tokens.token || '')}`

      console.log(`[WalletWs Bridge] 正在连接: ${wsUrl}`)
      try {
        const ws = new WebSocket(wsUrl)
        activeWalletWs = ws

        ws.onopen = () => {
          console.log('[WalletWs Bridge] WebSocket 连接已建立')
        }

        ws.onmessage = (msgEvent) => {
          try {
            const parsed = typeof msgEvent.data === 'string' ? JSON.parse(msgEvent.data) : msgEvent.data
            event.sender.send(BRIDGE_CHANNELS.WALLET_WS_MESSAGE, parsed)
          } catch {
            event.sender.send(BRIDGE_CHANNELS.WALLET_WS_MESSAGE, msgEvent.data)
          }
        }

        ws.onerror = (err) => {
          console.warn('[WalletWs Bridge] WebSocket 异常:', err)
        }

        ws.onclose = () => {
          console.log('[WalletWs Bridge] WebSocket 连接已关闭')
          if (activeWalletWs === ws) activeWalletWs = null
        }
      } catch (e) {
        console.error('[WalletWs Bridge] 创建 WebSocket 失败:', e)
      }

      if (op === 'connect') {
        return { connected: true }
      }
    }

    // 发送消息
    if (activeWalletWs && activeWalletWs.readyState === WebSocket.OPEN) {
      const msg = obj.data !== undefined ? obj.data : obj
      const sendStr = typeof msg === 'string' ? msg : JSON.stringify(msg)
      activeWalletWs.send(sendStr)
      return true
    }

    return false
  })

  // selectFile handler：打开文件选择对话框并上传（简化为返回本地路径）
  ipcMain.handle(
    BRIDGE_CHANNELS.SELECT_FILE,
    async (_event, allowList?: string[]) => {
      const result = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: allowList?.length
          ? [{ name: 'Allowed', extensions: allowList }]
          : undefined
      })
      if (result.canceled || result.filePaths.length === 0) return null
      return result.filePaths[0]
    }
  )

  // uploadFile handler：读取本地文件后走「三步走」S3 预签名直传，返回可访问 URL
  ipcMain.handle(
    BRIDGE_CHANNELS.UPLOAD_FILE,
    async (_event, payload: UploadFilePayload) => {
      const filePath = payload?.filePath
      if (!filePath) throw new Error('uploadFile 缺少 filePath')

      const appConfig = loadConfig()
      const envMode =
        appConfig.envMode === 'local'
          ? appConfig.localBackend || 'test'
          : appConfig.envMode || 'prod'
      // /moment/upload/direct 与 qqlink_im_pc 的 requestChat 一致，使用 chatToken。
      const token = getAuthTokens(envMode).chatToken
      if (!token) throw new Error('未登录，无法上传图片')
      if (!appConfig.apiBaseUrl) throw new Error('未配置 apiBaseUrl')

      const userID = getUserID(envMode)
      console.log(`[Upload] >>> 上传图片 ${filePath} (${envMode})`)
      try {
        const result = await uploadImageFile({
          filePath,
          baseUrl: appConfig.apiBaseUrl,
          token,
          userID
        })
        console.log(`[Upload] <<< 上传成功: ${result.url}`)
        return result
      } catch (err: any) {
        console.error('[Upload] 上传失败:', err?.message || err)
        throw err
      }
    }
  )

  // saveImage handler：将 base64/blob 图片保存到用户指定位置
  ipcMain.handle(
    BRIDGE_CHANNELS.SAVE_IMAGE,
    async (_event, payload: SaveImagePayload) => {
      let buf: Buffer

      if (payload.base64) {
        const base64 = payload.base64.includes(',')
          ? payload.base64.split(',')[1]
          : payload.base64
        buf = Buffer.from(base64, 'base64')
      } else if (payload.blob) {
        buf = Buffer.from(payload.blob)
      } else {
        return
      }

      const name = payload.name || `QQLink-web-${Date.now()}.png`
      const result = await dialog.showSaveDialog({
        defaultPath: name,
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
      })
      if (result.canceled || !result.filePath) return
      await writeFile(result.filePath, buf)
    }
  )
}

/**
 * 注册认证相关 IPC 处理器（支持 prod 与 test 双环境独立登录态）
 */
function registerAuthIpc(): void {
  ipcMain.handle(
    'auth:login',
    async (_event, params: LoginParams) => {
      const cfg = loadConfig()
      const requestedEnv = params.envMode || cfg.envMode || 'prod'
      const targetEnv = requestedEnv === 'local' ? cfg.localBackend || 'test' : requestedEnv
      console.log(`[Auth IPC] >>> 收到前端登录请求 (${targetEnv}), 账号:`, params.email)
      try {
        const result = await loginApi(params)
        console.log('[Auth IPC] <<< 登录 API 解析结果:', JSON.stringify({
          errCode: result.errCode,
          errMsg: result.errMsg,
          hasToken: Boolean(result.data?.token || result.data?.chatToken),
          hasRefreshToken: Boolean(result.data?.refreshToken),
          userID: result.data?.userID || '',
          verify: result.verify,
          captcha: result.captcha
        }))

        const chatToken = (result.data?.chatToken || result.data?.token || '') as string
        if (result.errCode === 0 && result.data && chatToken) {
          saveToken({
            token: chatToken,
            refreshToken: result.data.refreshToken || '',
            expireTime: result.data.expireTime || (result.data.chatTokenExpire as number) || 7776000,
            userID: result.data.userID,
            walletToken: result.data.walletToken,
            secretKey: result.data.secretKey,
            kbitToken: result.data.kbitToken,
            chatToken: chatToken,
            imToken: (result.data.imToken || result.data.token) as string
          }, targetEnv)
          saveKbitAppSecret(
            {
              kbitAppKey: String(result.data.kbitAppKey ?? result.data.appKey ?? ''),
              kbitAppSecret: String(result.data.kbitAppSecret ?? result.data.appSecret ?? '')
            },
            targetEnv
          )
          console.log(`[Auth IPC] 登录成功，Token 已保存到 [${targetEnv}], userID:`, result.data.userID)
          return { success: true, data: { ...result.data, token: chatToken } }
        }
        console.warn('[Auth IPC] 登录失败/需验证, errCode:', result.errCode, 'errMsg:', result.errMsg, 'errDlt:', result.errDlt)
        const detailedMsg = formatApiError(result.errMsg, result.errDlt, result.errCode)
        return {
          success: false,
          errMsg: detailedMsg,
          errCode: result.errCode,
          errDlt: result.errDlt,
          verify: result.verify,
          captcha: result.captcha
        }
      } catch (error: any) {
        console.error('[Auth IPC] 登录异常捕获:', error)
        const respData = error?.response?.data
        const errDlt = respData?.errDlt || respData?.ErrDlt || ''
        const baseMsg = respData?.ErrMsg || respData?.errMsg || respData?.message || error?.message || '登录请求失败'
        const errMsg = formatApiError(baseMsg, errDlt)
        const errCode = respData?.ErrCode ?? respData?.errCode ?? -1
        const captcha = parseCaptchaRequirement({
          errCode,
          errMsg: baseMsg,
          errDlt,
          data: (respData?.data ?? respData?.ResData) as Record<string, unknown> | undefined,
          defaultAction: 'login'
        }) ?? undefined
        return {
          success: false,
          errMsg,
          errCode,
          errDlt,
          captcha
        }
      }
    }
  )

  ipcMain.handle(
    'auth:solveCaptcha',
    async (event, req: CaptchaRequirement) => {
      const parent = BrowserWindow.fromWebContents(event.sender) ?? mainWindow
      return openTurnstileDialog(parent, req || { provider: 'turnstile', reason: 'required', action: 'login' })
    }
  )

  ipcMain.handle(
    'auth:sendEmailCode',
    async (
      _event,
      params: {
        email: string
        codeType: number
        captchaProvider?: string
        captchaToken?: string
        captchaAction?: string
      }
    ) => {
      const defaultAction = getWalletCaptchaAction(params.codeType)
      try {
        const cfg = loadConfig()
        const requestedEnv = cfg.envMode === 'local' ? cfg.localBackend || 'test' : cfg.envMode || 'prod'
        const pureBResult = await sendPureBLoginEmailCode(
          {
            email: params.email,
            captchaProvider: params.captchaProvider,
            captchaToken: params.captchaToken,
            captchaAction: params.captchaAction
          },
          requestedEnv
        )
        if (pureBResult) return pureBResult

        const result = await sendEmailCode(params)
        const errCode = getWalletErrCode(result)
        if (errCode !== null && errCode !== 0) {
          const obj = (result ?? {}) as Record<string, unknown>
          const errMsg = getWalletErrMsg(result)
          const errDlt = String(obj.errDlt ?? obj.ErrDlt ?? '')
          const dataObj = (obj.ResData ?? obj.resData ?? obj.data) as Record<string, unknown> | undefined
          const captcha =
            parseCaptchaRequirement({
              errCode,
              errMsg,
              errDlt,
              data: dataObj && typeof dataObj === 'object' ? dataObj : undefined,
              defaultAction
            }) ?? undefined
          return { success: false, errCode, errMsg, captcha }
        }
        return { success: true }
      } catch (error: any) {
        const respData = error?.response?.data as Record<string, unknown> | undefined
        const errCode = getWalletErrCode(respData) ?? undefined
        const errMsg = respData
          ? getWalletErrMsg(respData, error instanceof Error ? error.message : '发送验证码失败')
          : error instanceof Error
            ? error.message
            : '发送验证码失败'
        const errDlt = String(respData?.errDlt ?? respData?.ErrDlt ?? '')
        const dataObj = (respData?.ResData ?? respData?.resData ?? respData?.data) as Record<string, unknown> | undefined
        const captcha = respData
          ? (parseCaptchaRequirement({
              errCode,
              errMsg,
              errDlt,
              data: dataObj && typeof dataObj === 'object' ? dataObj : undefined,
              defaultAction
            }) ?? undefined)
          : undefined
        return { success: false, errCode, errMsg, captcha }
      }
    }
  )

  ipcMain.handle('auth:getToken', (_event, env?: any) => getToken(env))
  ipcMain.handle('auth:isLoggedIn', (_event, env?: any) => isTokenValid(env))
  ipcMain.handle('auth:getInfo', (_event, env?: any) => getAuthInfo(env))
  ipcMain.handle('auth:getTokens', (_event, env?: any) => getAuthTokens(env))
  // H5 登录后内存里只有登录 token（不是钱包 token），用它请求 api.* 会「token解析失败-1」。
  // 由主进程按 Flutter 的钱包页流程换取钱包 token，再把 token + 签名密钥交给 H5。
  ipcMain.handle(BRIDGE_CHANNELS.WALLET_SESSION_REFRESH, () => refreshWalletSession())
  ipcMain.handle('auth:getUserID', (_event, env?: any) => getUserID(env))

  ipcMain.on('auth:logout', (_event, env?: any) => {
    clearToken(env)
  })
}

/**
 * 注册配置相关 IPC 处理器
 */
function registerConfigIpc(): void {
  ipcMain.handle('config:get', () => loadConfig())
  ipcMain.handle('config:set', (_event, patch: Partial<AppConfig>) => {
    const updated = saveConfig(patch)
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send('config:changed', updated)
    })
    return updated
  })
}

/**
 * 注册 DevTools 相关的 IPC 处理（仅通过界面按钮触发，不注册任何全局/窗口快捷键，避免抢占系统或其它应用快捷键）
 */
function registerDevTools(): void {
  // IPC 切换主窗口 DevTools
  ipcMain.on('devtools:toggleMain', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.webContents.isDevToolsOpened()) {
        mainWindow.webContents.closeDevTools()
      } else {
        mainWindow.webContents.openDevTools({ mode: 'detach' })
      }
    }
  })

  // IPC 切换 Webview DevTools
  // 注意：
  // 1. 必须按 getType() === 'webview' 精确筛选，避免误把 DevTools 自身当作目标再次 openDevTools
  // 2. 开启 DevTools 前必须先安全 detach 触控模拟占用的 wc.debugger，避免 Chromium 同一个 CDP AgentHost 冲突导致刷新崩溃
  // 3. 使用独立受控的 BrowserWindow 承载 DevTools（setDevToolsWebContents），规避 Electron 33 macOS 上内置 detach DevTools 在 webview 刷新时的生命周期崩溃
  ipcMain.on('devtools:toggleWebview', async () => {
    const targetWc = webContents
      .getAllWebContents()
      .find((wc) => !wc.isDestroyed() && wc.getType() === 'webview')

    if (!targetWc) {
      closeWebviewDevToolsWindow()
      return
    }

    if (targetWc.isDevToolsOpened() || (webviewDevToolsWin && !webviewDevToolsWin.isDestroyed())) {
      try {
        if (targetWc.isDevToolsOpened()) targetWc.closeDevTools()
      } catch {
        // 忽略
      }
      closeWebviewDevToolsWindow()
      return
    }

    // 若触控模拟正在占用 CDP debugger，先彻底卸载并等一个 tick，避免和 DevTools 抢占导致原生崩溃
    if (targetWc.debugger.isAttached()) {
      try {
        await targetWc.debugger.sendCommand('Emulation.setEmitTouchEventsForMouse', {
          enabled: false
        })
        await targetWc.debugger.sendCommand('Emulation.setTouchEmulationEnabled', {
          enabled: false
        })
      } catch {
        // 忽略
      }
      try {
        targetWc.debugger.detach()
      } catch {
        // 忽略
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(BRIDGE_CHANNELS.TOUCH_EMULATION_STATE, {
          webContentsId: targetWc.id,
          enabled: false,
          reason: 'replaced_by_devtools'
        })
      }
      await new Promise((resolve) => setTimeout(resolve, 60))
    }

    if (targetWc.isDestroyed()) return

    try {
      const devWin = new BrowserWindow({
        width: 1100,
        height: 760,
        title: 'H5 调试控制台 (DevTools)',
        autoHideMenuBar: true,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true
        }
      })
      webviewDevToolsWin = devWin

      devWin.on('closed', () => {
        if (webviewDevToolsWin === devWin) webviewDevToolsWin = null
        try {
          if (!targetWc.isDestroyed() && targetWc.isDevToolsOpened()) {
            targetWc.closeDevTools()
          }
        } catch {
          // 忽略
        }
      })

      targetWc.once('destroyed', () => {
        if (webviewDevToolsWin === devWin) {
          closeWebviewDevToolsWindow()
        }
      })

      targetWc.setDevToolsWebContents(devWin.webContents)
      targetWc.openDevTools({ mode: 'detach' })
    } catch (err) {
      console.warn('[DevTools] 打开 H5 调试窗口失败:', err)
      closeWebviewDevToolsWindow()
    }
  })

  // IPC 开启/关闭 Webview 鼠标转触摸模拟（CDP Emulation）
  ipcMain.handle(
    BRIDGE_CHANNELS.SET_TOUCH_EMULATION,
    async (event, webContentsId: number, enabled: boolean) => {
      const wc = webContents.fromId(webContentsId)
      if (!wc || wc.isDestroyed()) {
        return { enabled: false, error: 'WebView 未就绪' }
      }

      // H5 调试控制台打开期间严禁 attach wc.debugger，否则刷新页面时会触发 Chromium CDP 冲突崩溃
      if (enabled && wc.isDevToolsOpened()) {
        return { enabled: false, error: 'H5 调试控制台已打开，请先关闭后再开启触控模拟' }
      }

      if (!touchEmulationListeners.has(webContentsId)) {
        touchEmulationListeners.add(webContentsId)
        wc.debugger.on('detach', (_e, reason) => {
          touchEmulationListeners.delete(webContentsId)
          if (!event.sender.isDestroyed()) {
            event.sender.send(BRIDGE_CHANNELS.TOUCH_EMULATION_STATE, {
              webContentsId,
              enabled: false,
              reason
            })
          }
        })
        wc.once('destroyed', () => {
          touchEmulationListeners.delete(webContentsId)
        })
      }

      try {
        if (enabled) {
          if (!wc.debugger.isAttached()) {
            wc.debugger.attach('1.3')
          }
          await wc.debugger.sendCommand('Emulation.setTouchEmulationEnabled', {
            enabled: true,
            maxTouchPoints: 5
          })
          await wc.debugger.sendCommand('Emulation.setEmitTouchEventsForMouse', {
            enabled: true,
            configuration: 'mobile'
          })
          return { enabled: true }
        }

        if (wc.debugger.isAttached()) {
          try {
            await wc.debugger.sendCommand('Emulation.setEmitTouchEventsForMouse', {
              enabled: false
            })
            await wc.debugger.sendCommand('Emulation.setTouchEmulationEnabled', {
              enabled: false
            })
          } catch {
            // 忽略关闭前的命令异常，直接 detach
          }
          wc.debugger.detach()
        }
        return { enabled: false }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        console.warn('[TouchEmulation] CDP 切换失败:', msg)
        return { enabled: wc.debugger.isAttached(), error: msg }
      }
    }
  )
}

/**
 * 还原移动端环境：禁用 CSP 限制，全放行跨域 (CORS)，允许测试/内部环境 SSL
 */
function setupNetworkSecurity(): void {
  // 拦截网络请求重定向：适配正式环境与测试环境节点探测与 CSP 白名单
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const cfg = loadConfig()
    const effectiveEnv = cfg.envMode === 'local' ? (cfg.localBackend || 'test') : cfg.envMode
    const isTest = effectiveEnv === 'test'

    // 不要把 OBS txt 重定向到 data: URL，Chromium 会报 ERR_UNSAFE_REDIRECT，
    // H5 节点探测直接 Failed to fetch。节点内容已由 getNodeConfig 桥返回。

    // 仅在正式环境进行 xin -> live 兼容映射（避开 CSP 阻断），避免影响测试环境的 buzz 域名
    if (!isTest) {
      if (details.url.includes('api.qqlink.xin')) {
        const redirectURL = details.url.replace('api.qqlink.xin', 'api.qqlink.live')
        return callback({ redirectURL })
      }
      if (details.url.includes('chat.qqlink.xin')) {
        const redirectURL = details.url.replace('chat.qqlink.xin', 'chat.qqlink.live')
        return callback({ redirectURL })
      }
      if (details.url.includes('file.qqlink.xin')) {
        const redirectURL = details.url.replace('file.qqlink.xin', 'file.qqlink.live')
        return callback({ redirectURL })
      }
    }
    callback({})
  })

  // 对所有网络请求剥除阻止跨域的 CSP 头，并增加 CORS 支持
  // 注意：这个回调对**每一个**响应都会执行（含图片、字体、轮询），里面不能做重活。
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = details.responseHeaders
    if (!responseHeaders) return callback({})

    // 大小写无关移除所有阻断请求的 CSP 头
    for (const key of Object.keys(responseHeaders)) {
      if (key.toLowerCase().startsWith('content-security-policy')) {
        delete responseHeaders[key]
      }
    }

    // 允许跨域访问（还原移动端原生 Webview 无 CORS 限制的环境）
    responseHeaders['access-control-allow-origin'] = ['*']
    responseHeaders['access-control-allow-methods'] = ['GET, POST, PUT, DELETE, PATCH, OPTIONS']
    responseHeaders['access-control-allow-headers'] = ['*']
    responseHeaders['access-control-allow-credentials'] = ['true']

    callback({ responseHeaders })
  })

  // 证书错误处理（允许测试环境与特定内网安全握手）
  app.on('certificate-error', (event, _webContents, _url, _error, _certificate, callback) => {
    event.preventDefault()
    callback(true)
  })
}

app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() !== 'webview') return

  // 任何途径打开 webview DevTools 时，立刻卸载触控模拟 debugger，防止两者抢占 CDP 通道
  contents.on('devtools-opened', () => {
    if (contents.debugger.isAttached()) {
      try {
        contents.debugger.detach()
      } catch {
        // 忽略
      }
    }
  })

  contents.on('render-process-gone', (_e, details) => {
    console.error('[WebView] 渲染进程异常退出:', details.reason, details.exitCode)
    if (contents.debugger.isAttached()) {
      try {
        contents.debugger.detach()
      } catch {
        // 忽略
      }
    }
  })
})

process.on('uncaughtException', (err) => {
  console.error('[Main] 未捕获异常（已拦截，防止应用直接崩溃）:', err)
})

process.on('unhandledRejection', (reason) => {
  console.error('[Main] 未处理的 Promise 拒绝:', reason)
})

app.whenReady().then(() => {
  setupNetworkSecurity()
  registerStoreIpc()
  registerBridgeIpc()
  registerUsStockWsIpc()
  registerAuthIpc()
  registerConfigIpc()
  registerDevTools()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('before-quit', () => {
  usStockWsManager.closeAll()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
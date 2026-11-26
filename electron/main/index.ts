import { app, BrowserWindow, ipcMain, shell, dialog, webContents, globalShortcut, session } from 'electron'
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
  type SaveImagePayload,
  type UploadFilePayload
} from '../shared/bridge'
import { uploadImageFile } from './upload'
import { loadConfig, saveConfig, ENV_PRESETS, type AppConfig } from './config'
import {
  saveToken,
  getToken,
  getUserID,
  isTokenValid,
  clearToken,
  getAuthInfo,
  getAuthTokens
} from './auth'
import { login as loginApi, getMachineId, type LoginParams, type LoginResult } from './api'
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

// 全局持久化存储实例
const store = new Store({
  name: 'app-data',
  defaults: {}
})

let mainWindow: BrowserWindow | null = null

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

  setupDevToolsShortcuts(mainWindow.webContents)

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

/**
 * registerStoreIpc 之外的桥接 IPC 处理器
 * 用于模拟 Flutter 端原生能力（JsBridgeProxy、JsBridgeNodeConfig、JsBridgeWalletWs）
 */
function registerBridgeIpc(): void {
  // 返回 webview preload 脚本的绝对路径
  ipcMain.handle(BRIDGE_CHANNELS.GET_PRELOAD_PATH, () => {
    const cjs = join(__dirname, '../preload/bridge-preload.cjs')
    return existsSync(cjs) ? cjs : join(__dirname, '../preload/bridge-preload.mjs')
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
        const base = (rawUrl.startsWith('/chat/') || rawUrl.startsWith('chat/'))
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
      const isQqlinkHost = /(^|\.)qqlink\.(live|buzz|info|xin)$/i.test(hostname)
      const isFirstParty = isQqlinkHost || isSameOrigin(appConfig.walletUrl) || isSameOrigin(appConfig.apiBaseUrl)
      const isWallet = isFirstParty && (hostname.startsWith('api.') || isSameOrigin(appConfig.walletUrl))
      const isChat = isFirstParty && (hostname.startsWith('chat.') || isSameOrigin(appConfig.apiBaseUrl))
      const isXueqiu = isXueqiuHost(hostname)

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
        if (!hasHeader('DeviceId')) headers['DeviceId'] = deviceId
        if (!hasHeader('Deviceld')) headers['Deviceld'] = deviceId
        if (!hasHeader('AppType')) headers['AppType'] = 'QQLink'
        if (!hasHeader('Accept-Language')) headers['Accept-Language'] = 'zh-CN'
        if (!hasHeader('Version')) headers['Version'] = 'android-2.0.19'
        if (!hasHeader('Terminal-Version')) headers['Terminal-Version'] = '2.0.19'
        if (userId && !hasHeader('userId') && !hasHeader('userID')) {
          headers['userId'] = userId
        }
      } else {
        console.log(`[Proxy Bridge] 第三方请求，跳过 Wallet/Chat 鉴权注入: ${target.host}`)
      }

      let finalBody = payload.body

      // 3. 针对 Wallet 接口：注入 Token、签名及 RSA+AES 加密
      if (isWallet) {
        if (!hasHeader('Authorization') && (tokens.token || tokens.walletToken)) {
          headers['Authorization'] = `Bearer ${tokens.walletToken || tokens.token}`
        }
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
    const tokens = getAuthTokens()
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
        console.log('[Auth IPC] <<< 登录 API 解析结果:', JSON.stringify(result))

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
          console.log(`[Auth IPC] 登录成功，Token 已保存到 [${targetEnv}], userID:`, result.data.userID)
          return { success: true, data: { ...result.data, token: chatToken } }
        }
        console.warn('[Auth IPC] 登录失败/需验证, errCode:', result.errCode, 'errMsg:', result.errMsg, 'errDlt:', result.errDlt)
        const detailedMsg = result.errDlt
          ? (result.errMsg && result.errMsg !== result.errDlt ? `${result.errDlt} (${result.errMsg})` : result.errDlt)
          : (result.errMsg || (result.errCode !== undefined ? `登录失败 (错误码: ${result.errCode})` : '登录失败'))
        return {
          success: false,
          errMsg: detailedMsg,
          errCode: result.errCode,
          errDlt: result.errDlt
        }
      } catch (error: any) {
        console.error('[Auth IPC] 登录异常捕获:', error)
        const respData = error?.response?.data
        const errDlt = respData?.errDlt || respData?.ErrDlt || ''
        const baseMsg = respData?.ErrMsg || respData?.errMsg || respData?.message || error?.message || '登录请求失败'
        const errMsg = errDlt ? `${errDlt} (${baseMsg})` : baseMsg
        const errCode = respData?.ErrCode ?? respData?.errCode ?? -1
        return {
          success: false,
          errMsg,
          errCode,
          errDlt
        }
      }
    }
  )

  ipcMain.handle(
    'auth:sendEmailCode',
    async (_event, params: { email: string; codeType: number }) => {
      try {
        const result = await sendEmailCode(params)
        const errCode = getWalletErrCode(result)
        if (errCode !== null && errCode !== 0) {
          return { success: false, errMsg: getWalletErrMsg(result) }
        }
        return { success: true }
      } catch (error: unknown) {
        const errMsg = error instanceof Error ? error.message : '发送验证码失败'
        return { success: false, errMsg }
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
 * 为指定的 WebContents 绑定 DevTools 快捷键 (F12, Cmd+Opt+I / Ctrl+Shift+I)
 */
function setupDevToolsShortcuts(contents: Electron.WebContents): void {
  contents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown') {
      const isF12 = input.key === 'F12'
      const isDevTools =
        (input.control || input.meta) &&
        (input.alt || input.shift) &&
        input.key.toLowerCase() === 'i'
      if (isF12 || isDevTools) {
        event.preventDefault()
        if (contents.isDevToolsOpened()) {
          contents.closeDevTools()
        } else {
          contents.openDevTools({ mode: 'detach' })
        }
      }
    }
  })
}

/**
 * 注册 DevTools 相关的 IPC 处理与全局快捷键
 */
function registerDevTools(): void {
  // 监听所有新创建的 WebContents (包含 BrowserWindow 及各类 <webview>)
  app.on('web-contents-created', (_event, contents) => {
    setupDevToolsShortcuts(contents)
  })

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
  ipcMain.on('devtools:toggleWebview', () => {
    for (const wc of webContents.getAllWebContents()) {
      if (wc !== mainWindow?.webContents && !wc.isDestroyed()) {
        if (wc.isDevToolsOpened()) {
          wc.closeDevTools()
        } else {
          wc.openDevTools({ mode: 'detach' })
        }
      }
    }
  })

  // 全局快捷键注册 (F12, Cmd+Opt+I, Ctrl+Shift+I)
  const toggleFocusedDevTools = () => {
    const focused = webContents.getFocusedWebContents() || mainWindow?.webContents
    if (focused && !focused.isDestroyed()) {
      if (focused.isDevToolsOpened()) {
        focused.closeDevTools()
      } else {
        focused.openDevTools({ mode: 'detach' })
      }
    }
  }

  try {
    globalShortcut.register('F12', toggleFocusedDevTools)
    globalShortcut.register('CommandOrControl+Shift+I', toggleFocusedDevTools)
    globalShortcut.register('CommandOrControl+Alt+I', toggleFocusedDevTools)
  } catch (err) {
    console.warn('[DevTools] 注册全局快捷键异常:', err)
  }
}

/**
 * 还原移动端环境：禁用 CSP 限制，全放行跨域 (CORS)，允许测试/内部环境 SSL
 */
function setupNetworkSecurity(): void {
  // 拦截网络请求重定向：适配正式环境与测试环境节点探测与 CSP 白名单
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const cfg = loadConfig()
    const isTest = cfg.envMode === 'test'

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

    // 移除阻断请求的 CSP 头
    delete responseHeaders['content-security-policy']
    delete responseHeaders['Content-Security-Policy']
    delete responseHeaders['content-security-policy-report-only']
    delete responseHeaders['Content-Security-Policy-Report-Only']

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

app.whenReady().then(() => {
  setupNetworkSecurity()
  registerStoreIpc()
  registerBridgeIpc()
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

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
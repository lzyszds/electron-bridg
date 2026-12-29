/**
 * WebView 桥接相关的共享类型与通道定义
 */
import type { WsMessageEvent, WsStatusEvent } from './ws'

/** 桥接相关 IPC 通道 */
export const BRIDGE_CHANNELS = {
  GET_PRELOAD_PATH: 'bridge:get-preload-path',
  GET_ECO_PRELOAD_PATH: 'bridge:get-eco-preload-path',
  /** 生态开放平台：获取应用列表 GET /v1/app/list */
  ECO_LIST_APPS: 'bridge:eco-list-apps',
  /** 生态开放平台：换取一次性授权码 POST /v1/openApp/authCode */
  ECO_GET_AUTH_CODE: 'bridge:eco-get-auth-code',
  /** 生态开放平台：查询订单金额 POST /v1/openApp/payAmount */
  ECO_PAY_AMOUNT: 'bridge:eco-pay-amount',
  /** 生态开放平台：确认支付 POST /v1/openApp/payConfirm */
  ECO_PAY_CONFIRM: 'bridge:eco-pay-confirm',
  /** 生态开放平台：取消关单 POST /v1/openApp/payCancel */
  ECO_PAY_CANCEL: 'bridge:eco-pay-cancel',
  /** 生态开放平台：可用付款币种/链路 GET /v1/openApp/payChainCoins */
  ECO_PAY_CHAIN_COINS: 'bridge:eco-pay-chain-coins',
  /** 生态开放平台：用户信息 GET /v1/user/getUserInfo */
  ECO_USER_INFO: 'bridge:eco-user-info',
  OPEN_EXTERNAL: 'bridge:open-external',
  HTTP_REQUEST: 'bridge:http-request',
  /** Pure-B apiRequest v2，独立于旧 proxy 通道 */
  PUREB_API_REQUEST: 'bridge:pureb-api-request',
  SELECT_FILE: 'bridge:select-file',
  /** 选中本地文件后走「三步走」S3 预签名直传，返回可访问的图片 URL */
  UPLOAD_FILE: 'bridge:upload-file',
  SAVE_IMAGE: 'bridge:save-image',
  GET_NODE_CONFIG: 'bridge:get-node-config',
  /** H5 登录后没有钱包 token：刷新钱包会话并返回给 H5 内存态凭据 */
  WALLET_SESSION_REFRESH: 'bridge:wallet-session-refresh',
  WALLET_WS: 'bridge:wallet-ws',
  WALLET_WS_MESSAGE: 'bridge:wallet-ws-message',
  /** 通过 CDP 开启/关闭 webview 鼠标转触摸模拟 */
  SET_TOUCH_EMULATION: 'bridge:set-touch-emulation',
  TOUCH_EMULATION_STATE: 'bridge:touch-emulation-state'
} as const

/** proxy handler 的请求载荷 */
export interface HttpRequestPayload {
  url: string
  method: string
  params?: Record<string, unknown>
  header?: Record<string, string>
  body?: unknown
}

export type PureBAuthMode = 'bearer' | 'anonymous' | 'frozen_appeal'

export interface PureBApiRequestPayload {
  version: 2
  method: string
  path: string
  params?: Record<string, unknown>
  body?: unknown
  auth?: PureBAuthMode
  scope?: string
  idempotencyKey?: string
  headers?: Record<string, string>
  timeoutMs?: number
}

export interface PureBApiRequestResult {
  ok: boolean
  httpStatus: number
  body?: unknown
  error?: {
    code: string | number
    errCode?: string | number
    message: string
    retryable: boolean
    outcomeUnknown: boolean
    idempotencyKey?: string
    retryAfterMs?: number
  }
}

/** saveImage handler 的请求载荷 */
export interface SaveImagePayload {
  base64?: string
  blob?: number[]
  name?: string
}

/** uploadFile handler 的请求载荷：本地文件绝对路径 */
export interface UploadFilePayload {
  filePath: string
}

/** uploadFile handler 的返回：上传完成后的可访问 URL */
export interface UploadFileResult {
  url: string
}

export interface NodeConfigResult {
  data: {
    url: string
    content: string
  }
}

export interface HttpResponseResult {
  status: number
  statusText?: string
  data: unknown
  headers?: Record<string, string>
  timeMs?: number
  sizeBytes?: number
  requestInfo?: {
    url: string
    method: string
    headers: Record<string, string>
    body?: unknown
  }
}

export interface EcoAppItemDTO {
  id: number
  name: string
  entryUrl: string
  icon: string
  subtitle: string
  categoryName: string
  publicKey: string
  appKey: string
  internalApp: number
}

export interface EcoListAppsResult {
  success: boolean
  apps: EcoAppItemDTO[]
  errMsg?: string
}

export interface EcoAuthCodePayload {
  appId?: number
  entryUrl?: string
  publicKey?: string
  appKey?: string
  authScene?: string
}

export interface EcoAuthCodeResult {
  success: boolean
  code?: string
  errCode?: string
  errMsg?: string
}

export interface EcoPayAmountResult {
  success: boolean
  orderNo?: string
  amount?: string | number
  symbol?: string
  raw?: Record<string, unknown> | null
  errMsg?: string
}

export interface EcoPayConfirmPayload {
  orderNo: string
  tradePassword: string
  googleCode?: string
  emailCode?: string
  whatsappCode?: string
  chainName?: string
}

export interface EcoPayConfirmResult {
  success: boolean
  data?: Record<string, unknown> | null
  errMsg?: string
}

/** 通过 contextBridge 暴露给主窗口渲染进程的桥接 API */
export interface BridgeApi {
  getPreloadPath: () => Promise<string>
  getEcoPreloadPath: () => Promise<string>
  listEcoApps?: (envMode?: string) => Promise<EcoListAppsResult>
  getEcoAuthCode?: (payload: EcoAuthCodePayload, envMode?: string) => Promise<EcoAuthCodeResult>
  fetchEcoPayAmount?: (
    payload: { appKey?: string; orderNo: string },
    envMode?: string
  ) => Promise<EcoPayAmountResult>
  confirmEcoPay?: (payload: EcoPayConfirmPayload, envMode?: string) => Promise<EcoPayConfirmResult>
  cancelEcoPay?: (payload: { orderNo: string }, envMode?: string) => Promise<{ success: boolean; errMsg?: string }>
  fetchEcoPayChainCoins?: (envMode?: string) => Promise<{ success: boolean; coins?: unknown[]; raw?: unknown; errMsg?: string }>
  fetchEcoUserInfo?: (envMode?: string) => Promise<{
    success: boolean
    nickName?: string
    avatarUrl?: string
    raw?: Record<string, unknown> | null
    errMsg?: string
  }>
  openExternal: (url: string) => Promise<void>
  httpRequest: (payload: HttpRequestPayload) => Promise<HttpResponseResult>
  purebApiRequest: (payload: PureBApiRequestPayload) => Promise<PureBApiRequestResult>
  selectFile: (allowList?: string[]) => Promise<string | null>
  uploadFile: (payload: UploadFilePayload) => Promise<UploadFileResult>
  saveImage: (payload: SaveImagePayload) => Promise<void>
  getNodeConfig: () => Promise<NodeConfigResult>
  /** 刷新钱包会话，返回 { token, secretKey }；失败时 token 为空 */
  refreshWalletSession?: () => Promise<{ token: string; secretKey: string }>
  walletWs: (data: unknown) => Promise<unknown>
  onWalletWsMessage?: (callback: (msg: unknown) => void) => () => void
  /** 美股行情 WS（H5 的 usStockPublic / startWs 订阅 + 推送） */
  sendUsStockWs?: (payload: { kind?: 'public' | 'private'; text: string }) => Promise<unknown>
  onUsStockWsMessage?: (callback: (event: WsMessageEvent) => void) => () => void
  onUsStockWsStatus?: (callback: (event: WsStatusEvent) => void) => () => void
  getUsStockWsStatus?: () => Promise<unknown>
  toggleDevTools?: () => void
  toggleWebviewDevTools?: () => void
  /** 通过 CDP 开启/关闭 webview 鼠标转触摸模拟 */
  setTouchEmulation?: (
    webContentsId: number,
    enabled: boolean
  ) => Promise<{ enabled: boolean; error?: string }>
  onTouchEmulationState?: (
    callback: (payload: { webContentsId: number; enabled: boolean; reason?: string }) => void
  ) => () => void
}

declare global {
  interface Window {
    bridge: BridgeApi
  }
}
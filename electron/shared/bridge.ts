/**
 * WebView 桥接相关的共享类型与通道定义
 */
import type { WsMessageEvent, WsStatusEvent } from './ws'

/** 桥接相关 IPC 通道 */
export const BRIDGE_CHANNELS = {
  GET_PRELOAD_PATH: 'bridge:get-preload-path',
  OPEN_EXTERNAL: 'bridge:open-external',
  HTTP_REQUEST: 'bridge:http-request',
  SELECT_FILE: 'bridge:select-file',
  /** 选中本地文件后走「三步走」S3 预签名直传，返回可访问的图片 URL */
  UPLOAD_FILE: 'bridge:upload-file',
  SAVE_IMAGE: 'bridge:save-image',
  GET_NODE_CONFIG: 'bridge:get-node-config',
  /** H5 登录后没有钱包 token：刷新钱包会话并返回给 H5 内存态凭据 */
  WALLET_SESSION_REFRESH: 'bridge:wallet-session-refresh',
  WALLET_WS: 'bridge:wallet-ws',
  WALLET_WS_MESSAGE: 'bridge:wallet-ws-message'
} as const

/** proxy handler 的请求载荷 */
export interface HttpRequestPayload {
  url: string
  method: string
  params?: Record<string, unknown>
  header?: Record<string, string>
  body?: unknown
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

/** 通过 contextBridge 暴露给主窗口渲染进程的桥接 API */
export interface BridgeApi {
  getPreloadPath: () => Promise<string>
  openExternal: (url: string) => Promise<void>
  httpRequest: (payload: HttpRequestPayload) => Promise<HttpResponseResult>
  selectFile: (allowList?: string[]) => Promise<string | null>
  uploadFile: (payload: UploadFilePayload) => Promise<UploadFileResult>
  saveImage: (payload: SaveImagePayload) => Promise<void>
  getNodeConfig: () => Promise<NodeConfigResult>
  /** 刷新钱包会话，返回 { token, secretKey }；失败时 token 为空 */
  refreshWalletSession?: () => Promise<{ token: string; secretKey: string }>
  walletWs: (data: unknown) => Promise<unknown>
  onWalletWsMessage?: (callback: (msg: unknown) => void) => () => void
  /** 美股行情 WS 推送（H5 的 usStockPublic 订阅结果 + 行情） */
  onUsStockWsMessage?: (callback: (event: WsMessageEvent) => void) => () => void
  onUsStockWsStatus?: (callback: (event: WsStatusEvent) => void) => () => void
  getUsStockWsStatus?: () => Promise<unknown>
  toggleDevTools?: () => void
  toggleWebviewDevTools?: () => void
}

declare global {
  interface Window {
    bridge: BridgeApi
  }
}
export interface AuthConfig {
  secretKey: string
  token: string
  chatToken: string
  imToken: string
  userID: string
  groupID: string
  pubKey: string
  platform: 'android' | 'ios' | 'auto'
}

export interface BridgeConfig {
  defaultUrl: string
  deviceId: string
  customUserAgent: string
  auth: AuthConfig
}

export type LogSource = 'console' | 'bridge' | 'electron' | 'system' | 'ws'

export type LogLevel = 'log' | 'info' | 'warn' | 'error' | 'debug' | 'system'

/** Electron 方向执行的桥接底层完全体报文载荷 */
export interface ElectronWirePayload {
  channel: string
  action?: string
  status?: number
  statusText?: string
  durationMs?: number
  sizeBytes?: number
  request?: {
    url?: string
    method?: string
    headers?: Record<string, string>
    params?: Record<string, unknown>
    body?: unknown
    rawBody?: unknown
    extra?: Record<string, unknown>
  }
  response?: {
    status?: number
    statusText?: string
    headers?: Record<string, string>
    data?: unknown
  }
}

export interface LogBizError {
  code: string | number
  msg: string
}

export interface LogEntry {
  id: number
  /** 桥接调用唯一关联 ID（如 jsbridge:12 / eco:5），用于把 REQ / Wire / RES 聚合为单条记录 */
  callId?: string
  source: LogSource
  level: LogLevel
  message: string
  detail?: unknown
  direction?: 'in' | 'out'
  action?: string
  timestamp: number
  /** 桥接/请求的当前生命周期状态 */
  status?: 'pending' | 'success' | 'error'
  /** 桥接/请求总耗时（ms） */
  durationMs?: number
  /** 桥接请求原始入参（不脱敏） */
  requestData?: unknown
  /** 桥接返回原始结果（不脱敏） */
  responseData?: unknown
  /** 响应中解析出的业务错误码（如 HTTP 200 但 ErrCode=50） */
  bizError?: LogBizError
  wire?: ElectronWirePayload
}

export const DEFAULT_PUB_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA3wgR1Je/AEQxOWIfnFaF
J2uf06HnIp4DDdfXaKNmyBlA2XYMlwJ0dd9KO+4egV9zHld9QMvIH5JxmffNU+zA
tmTTptO4BeVKrKbyZM8JSY4jR1dW0X+tJz0IIR+KrV5ukBZuraoFyxs/ZcdXXdsd
8aFgk9e02c38ax0eijus3CgASGFmFpkXvsgL1UVMcjHR9jT0f88hphwv2G4SJBiK
tKjFlAY/753whBe326nlybHRsujfOVOLyoY6YvF/FKPc9mjrABud/rtjajQbgIMQ
XplC0SfrL6y4iPdhjgYPWo+6g+KDGMcvte1PomHwUX/nGFcs1c8RcmULD9sz+MGh
9QIDAQAB
-----END PUBLIC KEY-----`

export const defaultAuthConfig: AuthConfig = {
  secretKey: '',
  token: '',
  chatToken: '',
  imToken: '',
  userID: '',
  groupID: '',
  pubKey: DEFAULT_PUB_KEY,
  platform: 'auto'
}

export const defaultBridgeConfig: BridgeConfig = {
  defaultUrl: '',
  deviceId: 'iphone-15-pro',
  customUserAgent: '',
  auth: { ...defaultAuthConfig }
}
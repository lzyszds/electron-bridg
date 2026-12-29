import { create } from 'zustand'
import type { LogEntry, LogSource, LogLevel, ElectronWirePayload, LogBizError } from '../bridge/types'

/**
 * 日志上限
 *
 * 每条日志都可能带完整请求/响应报文（wire），5000 条时内存能到几十 MB 且滚动卡顿。
 * 面板只可能看到有限条数，收到 2000 就足够回溯；超出的从头部丢弃。
 */
const MAX_LOGS = 2000

/** 合并写入的缓冲窗口：高频推送时不必每条都触发一次渲染 */
const FLUSH_MS = 80

export type AddLogInput = {
  callId?: string
  source: LogSource
  level: LogLevel
  message: string
  detail?: unknown
  direction?: 'in' | 'out'
  action?: string
  status?: 'pending' | 'success' | 'error'
  durationMs?: number
  requestData?: unknown
  responseData?: unknown
  bizError?: LogBizError
  wire?: ElectronWirePayload
}

export type PatchLogInput = Partial<Omit<LogEntry, 'id' | 'timestamp'>>

/** 从响应对象中提取非 0/200 的业务错误码（如 ErrCode: 50, ErrMsg: "请完善持卡人信息"） */
export function extractBizError(data: unknown): LogBizError | undefined {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined
  const obj = data as Record<string, unknown>
  const rawCode = obj.ErrCode ?? obj.errCode ?? obj.code ?? obj.Code
  if (rawCode === undefined || rawCode === null || rawCode === '') return undefined
  const num = Number(rawCode)
  // 0 和 200 视为业务成功
  if (num === 0 || num === 200 || rawCode === '0' || rawCode === '200' || rawCode === 'OK') {
    return undefined
  }
  const msg = String(
    obj.ErrMsg ?? obj.errMsg ?? obj.errDlt ?? obj.ErrDlt ?? obj.msg ?? obj.message ?? ''
  ).trim()
  return {
    code: Number.isFinite(num) ? num : String(rawCode),
    msg
  }
}

export interface LogState {
  logs: LogEntry[]
  addLog: (entry: AddLogInput) => void
  /** 按 callId 更新已存在的聚合日志（若仍在 pending 缓冲中则直接原地合并） */
  updateLogByCallId: (callId: string, patch: PatchLogInput) => boolean
  clearLogs: () => void
}

let logId = 0

/**
 * 桥接日志 store（内存态，不持久化）
 * 记录 H5 console 输出与桥接 request/response
 */
/** 待写入的日志缓冲与定时器（模块级，避免每次 addLog 都 setState） */
let pending: LogEntry[] = []
let flushTimer: ReturnType<typeof setTimeout> | null = null

let applyFlush: ((batch: LogEntry[]) => void) | null = null

/** 立即把缓冲区写入 store（定时器触发 / 缓冲满 / 清空时调用） */
function flushLogs(): void {
  flushTimer = null
  if (!pending.length || !applyFlush) return
  const batch = pending
  pending = []
  applyFlush(batch)
}

function mergeEntry(existing: LogEntry, patch: PatchLogInput): LogEntry {
  const next: LogEntry = { ...existing, ...patch }
  if (patch.wire && existing.wire) {
    next.wire = { ...existing.wire, ...patch.wire }
  }
  return next
}

export const useLogStore = create<LogState>((set, get) => {
  applyFlush = (batch: LogEntry[]) => {
    set((state) => {
      // 每批只拷贝一次数组，比逐条 [...logs, next] 便宜得多
      const logs = state.logs.concat(batch)
      if (logs.length > MAX_LOGS) logs.splice(0, logs.length - MAX_LOGS)
      return { logs }
    })
  }

  return {
    logs: [],
    addLog: (entry) => {
      pending.push({
        id: logId++,
        timestamp: Date.now(),
        callId: entry.callId,
        source: entry.source,
        level: entry.level,
        message: entry.message,
        detail: entry.detail,
        direction: entry.direction,
        action: entry.action,
        status: entry.status,
        durationMs: entry.durationMs,
        requestData: entry.requestData,
        responseData: entry.responseData,
        bizError: entry.bizError,
        wire: entry.wire
      })
      // 缓冲超过上限时立刻冲刷，避免定时器还没跑就堆积
      if (pending.length >= 200) {
        if (flushTimer) clearTimeout(flushTimer)
        flushLogs()
        return
      }
      if (!flushTimer) flushTimer = setTimeout(flushLogs, FLUSH_MS)
    },
    updateLogByCallId: (callId, patch) => {
      // 1. 先检查尚未 flush 的缓冲区（高频/极快返回 <80ms 时直接就地合并）
      for (let i = pending.length - 1; i >= 0; i--) {
        if (pending[i].callId === callId) {
          pending[i] = mergeEntry(pending[i], patch)
          return true
        }
      }
      // 2. 再更新已入库的 logs
      const current = get().logs
      for (let i = current.length - 1; i >= 0; i--) {
        if (current[i].callId === callId) {
          const updated = mergeEntry(current[i], patch)
          set((state) => {
            const idx = state.logs.findIndex((item) => item.id === updated.id)
            if (idx === -1) return state
            const nextLogs = state.logs.slice()
            nextLogs[idx] = mergeEntry(nextLogs[idx], patch)
            return { logs: nextLogs }
          })
          return true
        }
      }
      return false
    },
    clearLogs: () => {
      pending = []
      if (flushTimer) {
        clearTimeout(flushTimer)
        flushTimer = null
      }
      set({ logs: [] })
    }
  }
})
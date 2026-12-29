import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ListFilter,
  Terminal,
  Radio,
  Cpu,
  Search,
  X,
  Inbox,
  Copy,
  Check,
  Clock,
  HardDrive,
  Code2,
  Send,
  CornerDownRight,
  PlugZap,
  Globe,
  AlertTriangle,
  Download,
  ChevronRight,
  ChevronDown,
  Loader2,
  Trash2,
  ArrowDownLeft,
  ArrowUpRight
} from 'lucide-react'
import { useLogStore } from '../store/useLogStore'
import type { LogEntry, ElectronWirePayload } from '../bridge/types'
import { cn } from '../lib/utils'
import { WsDashboard } from './WsDashboard'

type FilterTab = 'all' | 'network' | 'bridge' | 'console' | 'ws' | 'system'
type ConsoleLevelFilter = 'all' | 'error' | 'warn' | 'log'

function formatTime(ts: number): string {
  const d = new Date(ts)
  const base = d.toLocaleTimeString('zh-CN', { hour12: false })
  return `${base}.${String(ts % 1000).padStart(3, '0')}`
}

function formatBytes(bytes?: number): string {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function isNetworkEntry(entry: LogEntry): boolean {
  return Boolean(entry.wire?.request?.url || entry.source === 'electron' || entry.action === 'proxy')
}

function isAbnormalEntry(entry: LogEntry): boolean {
  if (entry.level === 'error' || entry.level === 'warn') return true
  if (entry.status === 'error') return true
  if (entry.bizError) return true
  const httpStatus = entry.wire?.response?.status ?? entry.wire?.status
  if (httpStatus !== undefined && httpStatus >= 400) return true
  return false
}

/**
 * 识别 H5 自己通过 console.log 打印的重复桥接调试噪音（如 %c[Bridge >> proxy]、→ [bridge] GET ...、✅ [bridge] GET ...）
 * 以及 Electron 内置的 webSecurity 安全提示，开启「去噪」时默认折叠，避免同一请求刷 5 行。
 */
function isNoisyConsoleEntry(entry: LogEntry): boolean {
  if (entry.source !== 'console') return false
  const msg = entry.message.trim()
  if (/^(%c)?\[Bridge\s*(>>|<<)/i.test(msg)) return true
  if (/^(→|✅|❌|⚠️|⬅|➡)?\s*\[bridge\]\s+(GET|POST|PUT|DELETE|PATCH)\b/i.test(msg)) return true
  if (/^(%c)?Electron Security Warning/i.test(msg)) return true
  return false
}

/** 安全转成可搜索/可展示的字符串 */
function safeStringify(val: unknown, pretty = false): string {
  if (val === undefined) return ''
  if (typeof val === 'string') return val
  try {
    return JSON.stringify(val, null, pretty ? 2 : 0) ?? String(val)
  } catch {
    return String(val)
  }
}

/** 截断单行预览 */
function compactPreview(val: unknown, maxLen = 90): string {
  if (val === undefined || val === null) return ''
  const raw = safeStringify(val, false).replace(/\s+/g, ' ').trim()
  if (!raw || raw === '{}' || raw === '[]') return ''
  return raw.length > maxLen ? `${raw.slice(0, maxLen)}…` : raw
}

/** 解析 URL 为 host + pathname + query entries */
function parseUrlParts(rawUrl?: string): {
  host: string
  path: string
  queryEntries: Array<[string, string]>
} {
  if (!rawUrl) return { host: '', path: '', queryEntries: [] }
  try {
    const u = new URL(rawUrl)
    return {
      host: u.host,
      path: `${u.pathname}${u.search}`,
      queryEntries: Array.from(u.searchParams.entries())
    }
  } catch {
    return { host: '', path: rawUrl, queryEntries: [] }
  }
}

/** 生成可在终端直接运行的完整 cURL 命令（不做任何脱敏） */
function buildCurlCommand(wire?: ElectronWirePayload): string {
  if (!wire?.request?.url) return ''
  const method = (wire.request.method || 'GET').toUpperCase()
  let curl = `curl -X ${method} "${wire.request.url}"`

  if (wire.request.headers) {
    Object.entries(wire.request.headers).forEach(([k, v]) => {
      curl += ` \\\n  -H "${k}: ${String(v).replace(/"/g, '\\"')}"`
    })
  }

  if (wire.request.body !== undefined && wire.request.body !== null && method !== 'GET') {
    const bodyStr =
      typeof wire.request.body === 'string'
        ? wire.request.body
        : JSON.stringify(wire.request.body)
    curl += ` \\\n  --data '${bodyStr.replace(/'/g, "'\\''")}'`
  }

  return curl
}

/** 判断是否为高频排查的关键鉴权/签名 Header */
function isKeyHeader(name: string): boolean {
  const lower = name.toLowerCase()
  return (
    lower === 'authorization' ||
    lower === 'x-signature' ||
    lower === 'x-timestamp' ||
    lower === 'x-nonce' ||
    lower === 'token' ||
    lower === 'kbit-token' ||
    lower === 'operationid' ||
    lower === 'deviceid' ||
    lower === 'userid'
  )
}

function getMethodBadgeClass(method: string): string {
  switch (method.toUpperCase()) {
    case 'GET':
      return 'bg-sky-600 text-white'
    case 'POST':
      return 'bg-emerald-600 text-white'
    case 'PUT':
      return 'bg-amber-600 text-white'
    case 'PATCH':
      return 'bg-violet-600 text-white'
    case 'DELETE':
      return 'bg-rose-600 text-white'
    default:
      return 'bg-indigo-600 text-white'
  }
}

/** 轻量 JSON 语法高亮渲染器（无外部依赖，直接可读可复制） */
const JsonCodeBlock = memo(function JsonCodeBlock({
  value,
  emptyText = '无数据',
  maxHeightClass = 'max-h-[320px]'
}: {
  value: unknown
  emptyText?: string
  maxHeightClass?: string
}) {
  const formatted = useMemo(() => {
    if (value === undefined) return null
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
        try {
          return JSON.stringify(JSON.parse(trimmed), null, 2)
        } catch {
          return value
        }
      }
      return value
    }
    return safeStringify(value, true)
  }, [value])

  const highlighted = useMemo(() => {
    if (formatted === null) return null
    // 超过 80KB 时退回纯文本，避免超大报文正则高亮卡顿
    if (formatted.length > 80_000) return formatted

    const tokenRegex =
      /("(?:\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g
    const nodes: React.ReactNode[] = []
    let lastIndex = 0
    let match: RegExpExecArray | null
    let keyIdx = 0

    while ((match = tokenRegex.exec(formatted)) !== null) {
      if (match.index > lastIndex) {
        nodes.push(formatted.slice(lastIndex, match.index))
      }
      const token = match[0]
      let cls = 'text-amber-700'
      if (token.startsWith('"')) {
        if (token.endsWith(':')) {
          cls = 'text-sky-800 font-semibold'
        } else {
          cls = 'text-emerald-700'
        }
      } else if (token === 'true' || token === 'false') {
        cls = 'text-violet-700 font-semibold'
      } else if (token === 'null') {
        cls = 'text-slate-400 italic'
      }
      nodes.push(
        <span key={keyIdx++} className={cls}>
          {token}
        </span>
      )
      lastIndex = tokenRegex.lastIndex
    }
    if (lastIndex < formatted.length) {
      nodes.push(formatted.slice(lastIndex))
    }
    return nodes
  }, [formatted])

  if (formatted === null) {
    return (
      <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-3 py-2.5 text-[11px] text-slate-400 font-sans">
        {emptyText}
      </div>
    )
  }

  return (
    <pre
      className={cn(
        'rounded-lg border border-slate-200 bg-white p-2.5 font-mono text-[11px] leading-[1.55] text-slate-800 overflow-auto whitespace-pre-wrap break-all select-text shadow-2xs',
        maxHeightClass
      )}
    >
      {highlighted}
    </pre>
  )
})

function CopyButton({
  text,
  label = '复制',
  copiedLabel = '已复制',
  className
}: {
  text: string
  label?: string
  copiedLabel?: string
  className?: string
}) {
  const [copied, setCopied] = useState(false)
  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation()
    navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <button
      type="button"
      onClick={handleCopy}
      className={cn(
        'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors cursor-pointer',
        copied
          ? 'bg-emerald-50 text-emerald-700'
          : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800',
        className
      )}
    >
      {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
      <span>{copied ? copiedLabel : label}</span>
    </button>
  )
}

/** 可折叠区块容器 */
function CollapsibleSection({
  title,
  badge,
  defaultOpen = true,
  rightAction,
  children
}: {
  title: string
  badge?: string
  defaultOpen?: boolean
  rightAction?: React.ReactNode
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-1 text-[11px] font-bold text-slate-700 hover:text-slate-950 cursor-pointer"
        >
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
          )}
          <span>{title}</span>
          {badge && (
            <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.2 text-[10px] font-mono font-normal text-slate-600 border border-slate-200">
              {badge}
            </span>
          )}
        </button>
        {rightAction}
      </div>
      {open && children}
    </div>
  )
}

/** Key-Value 表格（用于 Headers / Query Params） */
function KeyValueTable({
  entries,
  highlightKeys = false
}: {
  entries: Array<[string, unknown]>
  highlightKeys?: boolean
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white overflow-hidden shadow-2xs">
      <div className="max-h-[240px] overflow-y-auto divide-y divide-slate-100 font-mono text-[11px]">
        {entries.map(([k, v], idx) => {
          const special = highlightKeys && isKeyHeader(k)
          const strVal = typeof v === 'string' ? v : safeStringify(v, false)
          return (
            <div
              key={`${k}-${idx}`}
              className={cn(
                'group/kv flex items-start gap-3 px-2.5 py-1.5 transition-colors',
                special ? 'bg-blue-50/40 hover:bg-blue-50/70' : 'hover:bg-slate-50'
              )}
            >
              <span
                className={cn(
                  'shrink-0 w-[140px] sm:w-[170px] break-all select-text font-semibold',
                  special ? 'text-blue-700' : 'text-slate-600'
                )}
              >
                {k}
              </span>
              <span className="min-w-0 flex-1 break-all select-text text-slate-800">
                {strVal}
              </span>
              <span className="opacity-0 group-hover/kv:opacity-100 transition-opacity shrink-0">
                <CopyButton text={strVal} label="" copiedLabel="" className="px-1 py-0.5" />
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/**
 * 底部主从详情检查器（Inspector Pane）
 */
function DetailInspector({
  entry,
  onClose
}: {
  entry: LogEntry
  onClose: () => void
}) {
  const isNet = isNetworkEntry(entry)
  const isBridge = entry.source === 'bridge'
  const wire = entry.wire
  const req = wire?.request
  const resp = wire?.response
  const method = (req?.method || 'POST').toUpperCase()
  const httpStatus = resp?.status ?? wire?.status
  const isHttpOk = httpStatus !== undefined ? httpStatus >= 200 && httpStatus < 300 : entry.status !== 'error'
  const curlCmd = useMemo(() => buildCurlCommand(wire), [wire])

  type InspectorTab = 'overview' | 'request' | 'response' | 'curl' | 'raw'
  const defaultTab: InspectorTab = isNet ? 'request' : 'overview'
  const [activeTab, setActiveTab] = useState<InspectorTab>(defaultTab)

  // 切换条目时如果当前 tab 不适用则重置
  useEffect(() => {
    if (isNet) {
      if (activeTab === 'overview') setActiveTab('request')
      if (activeTab === 'curl' && !curlCmd) setActiveTab('request')
    } else if (isBridge) {
      if (activeTab === 'curl') setActiveTab('overview')
    } else {
      if (activeTab !== 'overview' && activeTab !== 'raw') setActiveTab('overview')
    }
  }, [entry.id, isNet, isBridge, curlCmd, activeTab])

  const urlParts = useMemo(() => parseUrlParts(req?.url), [req?.url])

  // 合并 URL query 与 obj.params
  const queryEntries = useMemo(() => {
    const map = new Map<string, unknown>()
    for (const [k, v] of urlParts.queryEntries) map.set(k, v)
    if (req?.params && typeof req.params === 'object') {
      for (const [k, v] of Object.entries(req.params)) map.set(k, v)
    }
    return Array.from(map.entries())
  }, [urlParts.queryEntries, req?.params])

  const headerEntries = useMemo(
    () => (req?.headers ? Object.entries(req.headers) : []),
    [req?.headers]
  )

  const respHeaderEntries = useMemo(
    () => (resp?.headers ? Object.entries(resp.headers) : []),
    [resp?.headers]
  )

  // 明文请求 Body 优先展示
  const plainBody = req?.rawBody !== undefined ? req.rawBody : req?.body
  const hasSeparateEncryptedBody =
    req?.rawBody !== undefined &&
    req?.body !== undefined &&
    safeStringify(req.rawBody) !== safeStringify(req.body)

  // 最终响应内容
  const finalResponseData = resp?.data !== undefined ? resp.data : entry.responseData

  return (
    <div className="flex h-full flex-col bg-slate-50/70 select-text">
      {/* 检查器顶栏 */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-white border-b border-slate-200 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {isNet ? (
            <span
              className={cn(
                'px-1.5 py-0.5 rounded text-[10px] font-mono font-bold tracking-wider shrink-0',
                getMethodBadgeClass(method)
              )}
            >
              {method}
            </span>
          ) : isBridge ? (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-indigo-600 text-white shrink-0">
              {entry.action?.startsWith('[EcoSDK]') ? 'ECO' : 'BRIDGE'}
            </span>
          ) : (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-700 text-white uppercase shrink-0">
              {entry.source}
            </span>
          )}

          {httpStatus !== undefined && (
            <span
              className={cn(
                'px-1.5 py-0.5 rounded font-mono text-[10px] font-bold border shrink-0',
                isHttpOk
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-rose-50 text-rose-700 border-rose-200'
              )}
            >
              {httpStatus}
            </span>
          )}

          {entry.bizError && (
            <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-300 shrink-0">
              ErrCode: {entry.bizError.code}
            </span>
          )}

          <span
            className="font-mono text-[11px] font-semibold text-slate-900 truncate"
            title={req?.url || entry.message}
          >
            {req?.url || entry.action || entry.message}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {entry.durationMs !== undefined && (
            <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
              <Clock className="w-3 h-3 text-slate-400" />
              {entry.durationMs}ms
            </span>
          )}
          {wire?.sizeBytes ? (
            <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
              <HardDrive className="w-3 h-3 text-slate-400" />
              {formatBytes(wire.sizeBytes)}
            </span>
          ) : null}
          {curlCmd && (
            <CopyButton
              text={curlCmd}
              label="复制 cURL"
              copiedLabel="已复制 cURL"
              className="bg-blue-50 text-blue-700 hover:bg-blue-100 hover:text-blue-800"
            />
          )}
          <CopyButton
            text={safeStringify(entry, true)}
            label="复制整条"
            copiedLabel="已复制"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            title="关闭详情面板 (Esc)"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 检查器 Tab 栏 */}
      <div className="flex items-center gap-1 px-3 py-1 bg-white border-b border-slate-200/80 shrink-0">
        {isNet ? (
          <>
            <InspectorTabButton
              active={activeTab === 'request'}
              onClick={() => setActiveTab('request')}
              icon={Send}
              label="请求参数 (Request)"
            />
            <InspectorTabButton
              active={activeTab === 'response'}
              onClick={() => setActiveTab('response')}
              icon={CornerDownRight}
              label="响应结果 (Response)"
              dotColor={entry.bizError ? 'bg-amber-500' : !isHttpOk ? 'bg-rose-500' : undefined}
            />
            {curlCmd && (
              <InspectorTabButton
                active={activeTab === 'curl'}
                onClick={() => setActiveTab('curl')}
                icon={Terminal}
                label="cURL"
              />
            )}
            <InspectorTabButton
              active={activeTab === 'raw'}
              onClick={() => setActiveTab('raw')}
              icon={Code2}
              label="原始记录"
            />
          </>
        ) : isBridge ? (
          <>
            <InspectorTabButton
              active={activeTab === 'overview'}
              onClick={() => setActiveTab('overview')}
              icon={Radio}
              label="请求与响应"
            />
            <InspectorTabButton
              active={activeTab === 'request'}
              onClick={() => setActiveTab('request')}
              icon={Send}
              label="发送参数"
            />
            <InspectorTabButton
              active={activeTab === 'response'}
              onClick={() => setActiveTab('response')}
              icon={CornerDownRight}
              label="返回结果"
            />
            <InspectorTabButton
              active={activeTab === 'raw'}
              onClick={() => setActiveTab('raw')}
              icon={Code2}
              label="原始记录"
            />
          </>
        ) : (
          <>
            <InspectorTabButton
              active={activeTab === 'overview'}
              onClick={() => setActiveTab('overview')}
              icon={Terminal}
              label="详情内容"
            />
            <InspectorTabButton
              active={activeTab === 'raw'}
              onClick={() => setActiveTab('raw')}
              icon={Code2}
              label="原始记录"
            />
          </>
        )}
      </div>

      {/* 检查器内容区 */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
        {/* 1) HTTP 网络请求视图 */}
        {isNet && activeTab === 'request' && (
          <>
            {req?.url && (
              <CollapsibleSection
                title="请求地址 (URL)"
                rightAction={<CopyButton text={req.url} label="复制 URL" />}
              >
                <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-800 break-all">
                  {req.url}
                </div>
              </CollapsibleSection>
            )}

            {queryEntries.length > 0 && (
              <CollapsibleSection
                title="Query 参数"
                badge={`${queryEntries.length} 项`}
                rightAction={
                  <CopyButton
                    text={safeStringify(Object.fromEntries(queryEntries), true)}
                    label="复制 JSON"
                  />
                }
              >
                <KeyValueTable entries={queryEntries} />
              </CollapsibleSection>
            )}

            {plainBody !== undefined && (
              <CollapsibleSection
                title={hasSeparateEncryptedBody ? '请求体明文 (H5 业务参数)' : '请求体 (Request Body)'}
                badge={hasSeparateEncryptedBody ? '未加密明文' : undefined}
                rightAction={<CopyButton text={safeStringify(plainBody, true)} label="复制 Body" />}
              >
                <JsonCodeBlock value={plainBody} />
              </CollapsibleSection>
            )}

            {headerEntries.length > 0 && (
              <CollapsibleSection
                title="请求头 (Request Headers)"
                badge={`${headerEntries.length} 个`}
                rightAction={
                  <CopyButton
                    text={safeStringify(req?.headers, true)}
                    label="复制全部 Headers"
                  />
                }
              >
                <KeyValueTable entries={headerEntries} highlightKeys />
              </CollapsibleSection>
            )}

            {hasSeparateEncryptedBody && (
              <CollapsibleSection
                title="实际发送密文载荷 (Wire Encrypted Body)"
                badge="RSA+AES"
                defaultOpen={false}
                rightAction={<CopyButton text={safeStringify(req?.body, true)} label="复制密文" />}
              >
                <JsonCodeBlock value={req?.body} maxHeightClass="max-h-[200px]" />
              </CollapsibleSection>
            )}

            {entry.requestData !== undefined && (
              <CollapsibleSection
                title="H5 桥接原始入参 (Raw Bridge Payload)"
                defaultOpen={false}
                rightAction={
                  <CopyButton text={safeStringify(entry.requestData, true)} label="复制入参" />
                }
              >
                <JsonCodeBlock value={entry.requestData} maxHeightClass="max-h-[200px]" />
              </CollapsibleSection>
            )}
          </>
        )}

        {isNet && activeTab === 'response' && (
          <>
            {entry.bizError && (
              <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="font-mono font-bold">ErrCode: {entry.bizError.code}</span>
                {entry.bizError.msg && <span className="font-medium">{entry.bizError.msg}</span>}
              </div>
            )}

            <CollapsibleSection
              title="响应体 (Response Body)"
              rightAction={
                finalResponseData !== undefined ? (
                  <CopyButton text={safeStringify(finalResponseData, true)} label="复制响应 JSON" />
                ) : undefined
              }
            >
              <JsonCodeBlock
                value={finalResponseData}
                emptyText={entry.status === 'pending' ? '等待服务端响应中...' : '无响应数据'}
                maxHeightClass="max-h-[380px]"
              />
            </CollapsibleSection>

            {respHeaderEntries.length > 0 && (
              <CollapsibleSection
                title="响应头 (Response Headers)"
                badge={`${respHeaderEntries.length} 个`}
                defaultOpen={false}
                rightAction={
                  <CopyButton text={safeStringify(resp?.headers, true)} label="复制 Headers" />
                }
              >
                <KeyValueTable entries={respHeaderEntries} />
              </CollapsibleSection>
            )}
          </>
        )}

        {isNet && activeTab === 'curl' && curlCmd && (
          <div className="rounded-lg bg-slate-900 p-3 text-slate-100 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-300">
              <span>终端可直接运行的完整 cURL（含全部 Headers 与 Body，未脱敏）</span>
              <CopyButton
                text={curlCmd}
                label="复制 cURL"
                copiedLabel="已复制"
                className="bg-slate-800 text-blue-300 hover:bg-slate-700 hover:text-blue-200"
              />
            </div>
            <pre className="rounded bg-black/60 border border-slate-800 p-2.5 font-mono text-[11px] text-emerald-400 whitespace-pre-wrap break-all max-h-[320px] overflow-auto">
              {curlCmd}
            </pre>
          </div>
        )}

        {/* 2) 非 HTTP 桥接调用视图 */}
        {!isNet && isBridge && activeTab === 'overview' && (
          <div className="space-y-3">
            <CollapsibleSection
              title="发送参数 (Request Payload)"
              rightAction={
                entry.requestData !== undefined ? (
                  <CopyButton text={safeStringify(entry.requestData, true)} label="复制入参" />
                ) : undefined
              }
            >
              <JsonCodeBlock
                value={entry.requestData}
                emptyText="本次调用无入参 (undefined)"
                maxHeightClass="max-h-[220px]"
              />
            </CollapsibleSection>

            <CollapsibleSection
              title="返回结果 (Response Result)"
              badge={entry.status === 'pending' ? '等待返回...' : entry.status === 'error' ? 'Rejected' : 'Resolved'}
              rightAction={
                finalResponseData !== undefined ? (
                  <CopyButton text={safeStringify(finalResponseData, true)} label="复制结果" />
                ) : undefined
              }
            >
              <JsonCodeBlock
                value={finalResponseData}
                emptyText={entry.status === 'pending' ? '等待宿主返回中...' : '无返回值 (undefined)'}
                maxHeightClass="max-h-[260px]"
              />
            </CollapsibleSection>
          </div>
        )}

        {!isNet && isBridge && activeTab === 'request' && (
          <CollapsibleSection
            title="发送参数 (Request Payload)"
            rightAction={
              entry.requestData !== undefined ? (
                <CopyButton text={safeStringify(entry.requestData, true)} label="复制入参" />
              ) : undefined
            }
          >
            <JsonCodeBlock
              value={entry.requestData}
              emptyText="本次调用无入参 (undefined)"
              maxHeightClass="max-h-[380px]"
            />
          </CollapsibleSection>
        )}

        {!isNet && isBridge && activeTab === 'response' && (
          <CollapsibleSection
            title="返回结果 (Response Result)"
            rightAction={
              finalResponseData !== undefined ? (
                <CopyButton text={safeStringify(finalResponseData, true)} label="复制结果" />
              ) : undefined
            }
          >
            <JsonCodeBlock
              value={finalResponseData}
              emptyText={entry.status === 'pending' ? '等待宿主返回中...' : '无返回值 (undefined)'}
              maxHeightClass="max-h-[380px]"
            />
          </CollapsibleSection>
        )}

        {/* 3) Console / System 视图 */}
        {!isNet && !isBridge && activeTab === 'overview' && (
          <div className="space-y-3">
            <CollapsibleSection
              title="日志消息"
              rightAction={<CopyButton text={entry.message} label="复制文本" />}
            >
              <div className="rounded-lg border border-slate-200 bg-white p-2.5 font-mono text-[11px] text-slate-800 whitespace-pre-wrap break-all">
                {entry.message}
              </div>
            </CollapsibleSection>

            {entry.detail !== undefined && entry.detail !== null && (
              <CollapsibleSection
                title="结构化参数 / 对象详情"
                rightAction={<CopyButton text={safeStringify(entry.detail, true)} label="复制 JSON" />}
              >
                <JsonCodeBlock value={entry.detail} maxHeightClass="max-h-[340px]" />
              </CollapsibleSection>
            )}
          </div>
        )}

        {/* 4) 原始记录 JSON */}
        {activeTab === 'raw' && (
          <CollapsibleSection
            title="完整日志对象 (Raw LogEntry)"
            rightAction={<CopyButton text={safeStringify(entry, true)} label="复制 JSON" />}
          >
            <JsonCodeBlock value={entry} maxHeightClass="max-h-[380px]" />
          </CollapsibleSection>
        )}
      </div>
    </div>
  )
}

function InspectorTabButton({
  active,
  onClick,
  icon: Icon,
  label,
  dotColor
}: {
  active: boolean
  onClick: () => void
  icon: React.ComponentType<{ className?: string }>
  label: string
  dotColor?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer',
        active
          ? 'bg-blue-50 text-blue-700 font-bold'
          : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
      )}
    >
      <Icon className="w-3 h-3" />
      <span>{label}</span>
      {dotColor && <span className={cn('w-1.5 h-1.5 rounded-full', dotColor)} />}
    </button>
  )
}

/**
 * 紧凑单行日志列表项
 */
const LogRow = memo(function LogRow({
  entry,
  selected,
  onSelect
}: {
  entry: LogEntry
  selected: boolean
  onSelect: (id: number) => void
}) {
  const isNet = isNetworkEntry(entry)
  const isBridge = entry.source === 'bridge'
  const wire = entry.wire
  const req = wire?.request
  const method = (req?.method || 'POST').toUpperCase()
  const httpStatus = wire?.response?.status ?? wire?.status
  const isHttpErr = httpStatus !== undefined && httpStatus >= 400
  const isErr = entry.level === 'error' || entry.status === 'error' || isHttpErr
  const isWarn = !isErr && (entry.level === 'warn' || Boolean(entry.bizError))

  const urlParts = useMemo(() => (isNet ? parseUrlParts(req?.url) : null), [isNet, req?.url])

  // 非 HTTP 桥接调用的入参预览
  const paramPreview = useMemo(() => {
    if (isNet) {
      const src = req?.rawBody ?? req?.params
      return compactPreview(src, 70)
    }
    if (isBridge) {
      return compactPreview(entry.requestData, 80)
    }
    return ''
  }, [isNet, isBridge, req?.rawBody, req?.params, entry.requestData])

  return (
    <div
      onClick={() => onSelect(entry.id)}
      className={cn(
        'flex items-center gap-2 border-b border-slate-100 px-3 py-1.5 font-mono text-[11px] leading-4 cursor-pointer transition-colors border-l-2',
        selected
          ? 'bg-blue-50/90 border-l-blue-600'
          : isErr
            ? 'bg-rose-50/40 hover:bg-rose-50/70 border-l-rose-500'
            : isWarn
              ? 'bg-amber-50/35 hover:bg-amber-50/65 border-l-amber-400'
              : 'hover:bg-slate-50 border-l-transparent'
      )}
    >
      {/* 时间 */}
      <span className="shrink-0 text-[10px] text-slate-400 tabular-nums font-sans">
        {formatTime(entry.timestamp)}
      </span>

      {/* 类型 / Method 徽标 */}
      {isNet ? (
        <span
          className={cn(
            'inline-flex shrink-0 items-center justify-center rounded px-1.5 py-0.5 text-[9px] font-bold tracking-wider min-w-[40px]',
            getMethodBadgeClass(method)
          )}
        >
          {method}
        </span>
      ) : isBridge ? (
        <span className="inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[9px] font-bold border bg-indigo-50 text-indigo-700 border-indigo-200">
          {entry.direction === 'out' ? (
            <ArrowUpRight className="w-2.5 h-2.5" />
          ) : (
            <ArrowDownLeft className="w-2.5 h-2.5" />
          )}
          <span>{entry.action?.startsWith('[EcoSDK]') ? 'ECO' : 'BRIDGE'}</span>
        </span>
      ) : entry.source === 'console' ? (
        <span
          className={cn(
            'inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[9px] font-bold border uppercase',
            entry.level === 'error'
              ? 'bg-rose-50 text-rose-700 border-rose-200'
              : entry.level === 'warn'
                ? 'bg-amber-50 text-amber-800 border-amber-200'
                : 'bg-slate-100 text-slate-600 border-slate-200'
          )}
        >
          {entry.level === 'error' ? 'ERR' : entry.level === 'warn' ? 'WARN' : 'LOG'}
        </span>
      ) : (
        <span className="inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[9px] font-bold border bg-emerald-50 text-emerald-700 border-emerald-200 uppercase">
          SYS
        </span>
      )}

      {/* 主内容 */}
      <div className="min-w-0 flex-1 flex items-center gap-2 overflow-hidden">
        {isNet && urlParts ? (
          <>
            <span className="font-semibold text-slate-900 truncate" title={req?.url || entry.message}>
              {urlParts.path || entry.message}
            </span>
            {urlParts.host && (
              <span className="text-[10px] text-slate-400 shrink-0 hidden xl:inline">
                {urlParts.host}
              </span>
            )}
            {paramPreview && (
              <span className="text-[10px] text-slate-400 truncate hidden 2xl:inline">
                {paramPreview}
              </span>
            )}
          </>
        ) : isBridge ? (
          <>
            <span className="font-semibold text-indigo-900 shrink-0">
              {entry.action || entry.message}
            </span>
            {paramPreview && (
              <span className="text-[10px] text-slate-500 truncate">{paramPreview}</span>
            )}
          </>
        ) : (
          <span
            className={cn(
              'truncate',
              entry.level === 'error'
                ? 'text-rose-700 font-medium'
                : entry.level === 'warn'
                  ? 'text-amber-800'
                  : entry.source === 'system'
                    ? 'text-slate-600'
                    : 'text-slate-800'
            )}
            title={entry.message}
          >
            {entry.message}
          </span>
        )}
      </div>

      {/* 右侧状态与耗时 */}
      <div className="flex items-center gap-1.5 shrink-0">
        {entry.status === 'pending' && (
          <span className="inline-flex items-center gap-1 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] text-blue-600 font-sans">
            <Loader2 className="w-3 h-3 animate-spin" />
            <span>请求中</span>
          </span>
        )}

        {entry.bizError && (
          <span
            className="max-w-[200px] truncate rounded bg-amber-100/90 border border-amber-300 px-1.5 py-0.5 text-[10px] font-sans font-medium text-amber-900"
            title={`ErrCode ${entry.bizError.code}: ${entry.bizError.msg}`}
          >
            Err {entry.bizError.code}
            {entry.bizError.msg ? ` · ${entry.bizError.msg}` : ''}
          </span>
        )}

        {httpStatus !== undefined && (
          <span
            className={cn(
              'rounded px-1.5 py-0.5 text-[10px] font-bold border tabular-nums',
              httpStatus >= 200 && httpStatus < 300
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-rose-50 text-rose-700 border-rose-200'
            )}
          >
            {httpStatus}
          </span>
        )}

        {entry.durationMs !== undefined && (
          <span className="text-[10px] text-slate-400 tabular-nums min-w-[44px] text-right">
            {entry.durationMs}ms
          </span>
        )}
      </div>
    </div>
  )
})

export function LogPanel() {
  const logs = useLogStore((s) => s.logs)
  const clearLogs = useLogStore((s) => s.clearLogs)

  const [filter, setFilter] = useState<FilterTab>('all')
  const [consoleLevel, setConsoleLevel] = useState<ConsoleLevelFilter>('all')
  const [onlyErrors, setOnlyErrors] = useState(false)
  const [hideNoise, setHideNoise] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [autoScroll, setAutoScroll] = useState(true)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [inspectorHeight, setInspectorHeight] = useState<number>(340)

  const listRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  // 统计各分类条数（去噪开启时同步剔除重复噪音计数，避免角标虚高）
  const counts = useMemo(() => {
    const res = { all: 0, network: 0, bridge: 0, console: 0, ws: 0, system: 0, abnormal: 0, noise: 0 }
    for (const l of logs) {
      const noisy = isNoisyConsoleEntry(l)
      if (noisy) res.noise++
      if (hideNoise && noisy) continue
      res.all++
      if (isNetworkEntry(l)) res.network++
      if (l.source === 'bridge') res.bridge++
      else if (l.source === 'console') res.console++
      else if (l.source === 'ws') res.ws++
      else if (l.source === 'system') res.system++
      if (isAbnormalEntry(l)) res.abnormal++
    }
    return res
  }, [logs, hideNoise])

  const filtered = useMemo(() => {
    let list = hideNoise ? logs.filter((l) => !isNoisyConsoleEntry(l)) : logs
    if (filter === 'network') {
      list = list.filter(isNetworkEntry)
    } else if (filter === 'bridge') {
      list = list.filter((l) => l.source === 'bridge')
    } else if (filter === 'console') {
      list = list.filter((l) => l.source === 'console')
      if (consoleLevel !== 'all') {
        list = list.filter((l) =>
          consoleLevel === 'log' ? l.level === 'log' || l.level === 'info' || l.level === 'debug' : l.level === consoleLevel
        )
      }
    } else if (filter === 'system') {
      list = list.filter((l) => l.source === 'system')
    } else if (filter === 'ws') {
      list = list.filter((l) => l.source === 'ws')
    }

    if (onlyErrors) {
      list = list.filter(isAbnormalEntry)
    }

    const q = searchQuery.trim().toLowerCase()
    if (q) {
      list = list.filter((l) => {
        if (l.message.toLowerCase().includes(q)) return true
        if (l.action && l.action.toLowerCase().includes(q)) return true
        if (l.wire?.request?.url && l.wire.request.url.toLowerCase().includes(q)) return true
        if (l.bizError && (`${l.bizError.code} ${l.bizError.msg}`).toLowerCase().includes(q)) return true
        if (l.requestData !== undefined && safeStringify(l.requestData).toLowerCase().includes(q)) return true
        if (l.responseData !== undefined && safeStringify(l.responseData).toLowerCase().includes(q)) return true
        if (l.detail !== undefined && safeStringify(l.detail).toLowerCase().includes(q)) return true
        return false
      })
    }

    return list.length > 400 ? list.slice(-400) : list
  }, [logs, filter, consoleLevel, onlyErrors, hideNoise, searchQuery])

  const selectedEntry = useMemo(
    () => (selectedId !== null ? logs.find((l) => l.id === selectedId) ?? null : null),
    [logs, selectedId]
  )

  // 自动滚到底部（打开详情查看时，仅在列表新增且勾选自动滚屏时滚动）
  useEffect(() => {
    if (!autoScroll) return
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [filtered.length, autoScroll])

  // Esc 关闭详情，上下键切换选中项
  useEffect(() => {
    if (selectedId === null) return
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'Escape') {
        setSelectedId(null)
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const idx = filtered.findIndex((item) => item.id === selectedId)
        if (idx === -1) return
        const nextIdx = e.key === 'ArrowDown' ? idx + 1 : idx - 1
        if (nextIdx >= 0 && nextIdx < filtered.length) {
          e.preventDefault()
          setSelectedId(filtered[nextIdx].id)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedId, filtered])

  // 拖拽调整底部检查器高度
  const handleResizeMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    const startY = e.clientY
    const startHeight = inspectorHeight
    const containerHeight = containerRef.current?.clientHeight || 700
    const maxH = Math.max(240, Math.floor(containerHeight * 0.78))

    const onMove = (moveEvt: MouseEvent) => {
      const delta = startY - moveEvt.clientY
      const next = Math.min(maxH, Math.max(180, startHeight + delta))
      setInspectorHeight(next)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [inspectorHeight])

  const handleExportLogs = useCallback(() => {
    const blob = new Blob([JSON.stringify(filtered, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `qqlink-bridge-logs-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
    a.click()
    URL.revokeObjectURL(url)
  }, [filtered])

  const handleClear = useCallback(() => {
    clearLogs()
    setSelectedId(null)
  }, [clearLogs])

  const tabs: {
    key: FilterTab
    label: string
    count: number
    icon: React.ComponentType<{ className?: string }>
  }[] = [
    { key: 'all', label: '全部', count: counts.all, icon: ListFilter },
    { key: 'network', label: '接口请求', count: counts.network, icon: Globe },
    { key: 'bridge', label: '桥接调用', count: counts.bridge, icon: Radio },
    { key: 'console', label: 'Console', count: counts.console, icon: Terminal },
    { key: 'ws', label: 'WS 行情', count: counts.ws, icon: PlugZap },
    { key: 'system', label: '系统', count: counts.system, icon: Cpu }
  ]

  return (
    <div ref={containerRef} className="flex h-full flex-col bg-white text-slate-800 select-none">
      {/* 顶栏：分类标签与全局动作 */}
      <div className="flex items-center justify-between border-b border-slate-200 px-3 py-1.5 bg-slate-50 gap-2 shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto">
          {tabs.map((t) => {
            const active = filter === t.key
            const TabIcon = t.icon
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setFilter(t.key)}
                className={cn(
                  'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-all cursor-pointer font-medium shrink-0',
                  active
                    ? 'bg-blue-600 text-white shadow-2xs font-semibold'
                    : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                )}
              >
                <TabIcon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
                <span
                  className={cn(
                    'text-[10px] px-1.5 py-0.2 rounded-full font-mono tabular-nums',
                    active ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-600'
                  )}
                >
                  {t.count}
                </span>
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setHideNoise((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium border transition-colors cursor-pointer',
              hideNoise
                ? 'bg-slate-800 text-white border-slate-800'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
            )}
            title="默认隐藏 H5 重复打印的 [Bridge >>/<<] / [bridge] Console 噪音与 Electron 安全提示"
          >
            <span>去噪</span>
            {counts.noise > 0 && (
              <span className="font-mono text-[10px] opacity-80">{counts.noise}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setOnlyErrors((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium border transition-colors cursor-pointer',
              onlyErrors
                ? 'bg-rose-600 text-white border-rose-600'
                : counts.abnormal > 0
                  ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                  : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-100'
            )}
            title="仅显示错误、警告或业务 ErrCode 异常记录"
          >
            <AlertTriangle className="w-3 h-3" />
            <span>异常</span>
            {counts.abnormal > 0 && (
              <span className="font-mono text-[10px]">{counts.abnormal}</span>
            )}
          </button>

          <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-600 hover:text-slate-900 px-1">
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(e) => setAutoScroll(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-blue-600 cursor-pointer"
            />
            <span>滚屏</span>
          </label>

          <button
            type="button"
            onClick={handleExportLogs}
            disabled={filtered.length === 0}
            className="rounded p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900 disabled:opacity-40 transition-colors cursor-pointer"
            title="导出当前过滤后的日志为 JSON 文件"
          >
            <Download className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleClear}
            className="rounded p-1.5 text-slate-500 hover:bg-rose-100 hover:text-rose-700 transition-colors cursor-pointer"
            title="清空日志"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {filter === 'ws' ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <WsDashboard logs={logs} />
        </div>
      ) : (
        <>
          {/* 搜索与子过滤栏 */}
          <div className="px-3 py-1.5 border-b border-slate-100 bg-white flex items-center gap-2 shrink-0">
            <div className="relative flex-1">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="全文搜索 URL、方法名、请求参数、响应 JSON、错误码..."
                className="w-full h-7 pl-7 pr-7 text-xs rounded-md bg-slate-50 border border-slate-200 text-slate-800 placeholder:text-slate-400 outline-none focus:border-blue-500 font-mono"
              />
              <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {filter === 'console' && (
              <div className="flex items-center gap-1 shrink-0">
                {(['all', 'error', 'warn', 'log'] as const).map((lv) => (
                  <button
                    key={lv}
                    type="button"
                    onClick={() => setConsoleLevel(lv)}
                    className={cn(
                      'rounded px-2 py-0.5 text-[10px] font-medium cursor-pointer transition-colors',
                      consoleLevel === lv
                        ? 'bg-slate-800 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    )}
                  >
                    {lv === 'all' ? '全部' : lv.toUpperCase()}
                  </button>
                ))}
              </div>
            )}

            <span className="text-[10px] text-slate-400 shrink-0 font-mono tabular-nums">
              {filtered.length} 条
            </span>
          </div>

          {/* 主从分栏：上方列表 + 下方固定可拖拽检查器 */}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto">
              {filtered.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center text-center p-6 text-slate-400">
                  <Inbox className="w-8 h-8 stroke-[1.5] mb-1.5 opacity-60" />
                  <p className="text-xs font-sans">
                    {onlyErrors
                      ? '暂无异常日志'
                      : filter === 'network'
                        ? '暂无接口请求记录'
                        : '暂无匹配的调试日志'}
                  </p>
                </div>
              ) : (
                filtered.map((entry) => (
                  <LogRow
                    key={entry.id}
                    entry={entry}
                    selected={entry.id === selectedId}
                    onSelect={(id) => setSelectedId((prev) => (prev === id ? null : id))}
                  />
                ))
              )}
            </div>

            {selectedEntry && (
              <div
                style={{ height: inspectorHeight }}
                className="shrink-0 flex flex-col border-t-2 border-blue-200 shadow-[0_-4px_16px_rgba(15,23,42,0.06)]"
              >
                {/* 拖拽调高条 */}
                <div
                  onMouseDown={handleResizeMouseDown}
                  className="h-1.5 w-full cursor-row-resize bg-slate-100 hover:bg-blue-400/50 transition-colors flex items-center justify-center shrink-0"
                  title="上下拖拽调整详情面板高度"
                >
                  <div className="w-10 h-0.5 rounded-full bg-slate-300" />
                </div>
                <div className="flex-1 min-h-0 overflow-hidden">
                  <DetailInspector entry={selectedEntry} onClose={() => setSelectedId(null)} />
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

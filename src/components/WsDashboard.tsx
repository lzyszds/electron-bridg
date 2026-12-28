import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Code2, Layers, ListOrdered, Radio, TrendingUp, Wallet } from 'lucide-react'
import { cn } from '../lib/utils'
import type { LogEntry } from '../bridge/types'

type SubTab = 'positions' | 'orders' | 'tickers' | 'events'

interface ChannelStatus {
  status: string
  label: string
  time: number
  isError: boolean
  isOk: boolean
}

function formatTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number, len = 2) => String(n).padStart(len, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function extractDataList(detail: unknown): Record<string, unknown>[] {
  if (!detail || typeof detail !== 'object') return []
  const data = (detail as { data?: unknown }).data
  if (Array.isArray(data)) {
    return data.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
  }
  if (data && typeof data === 'object') return [data as Record<string, unknown>]
  return []
}

function pick(obj: Record<string, unknown> | null, keys: string[]): string {
  if (!obj) return '--'
  for (const k of keys) {
    const v = obj[k]
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v)
  }
  return '--'
}

function formatPnlColor(val: string): string {
  const num = Number(val)
  if (!Number.isFinite(num) || num === 0) return 'text-slate-600'
  return num > 0 ? 'text-emerald-600' : 'text-red-500'
}

function StatusBadge({ title, info }: { title: string; info: ChannelStatus | null }) {
  const dotClass = !info
    ? 'bg-slate-300'
    : info.isError
      ? 'bg-red-500'
      : info.isOk
        ? 'bg-emerald-500'
        : 'bg-amber-400'
  const textClass = !info
    ? 'text-slate-500 border-slate-200 bg-slate-50'
    : info.isError
      ? 'text-red-700 border-red-200 bg-red-50'
      : info.isOk
        ? 'text-emerald-700 border-emerald-200 bg-emerald-50'
        : 'text-amber-700 border-amber-200 bg-amber-50'

  return (
    <div className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium', textClass)}>
      <span className={cn('h-1.5 w-1.5 rounded-full', dotClass)} />
      <span>{title}</span>
      <span className="font-mono text-[10px] opacity-80">{info ? info.label : '未连接'}</span>
      {info && <span className="font-mono text-[10px] opacity-60">{formatTime(info.time)}</span>}
    </div>
  )
}

export function WsDashboard({ logs }: { logs: LogEntry[] }) {
  const [subTab, setSubTab] = useState<SubTab>('positions')
  const [showRaw, setShowRaw] = useState(false)
  const [expandedEventId, setExpandedEventId] = useState<number | null>(null)

  const state = useMemo(() => {
    let publicStatus: ChannelStatus | null = null
    let privateStatus: ChannelStatus | null = null
    let account: Record<string, unknown> | null = null
    let accountTime = 0
    let positions: Record<string, unknown>[] = []
    let positionsRaw: unknown = null
    let positionsTime = 0
    let orders: Record<string, unknown>[] = []
    let ordersRaw: unknown = null
    let ordersTime = 0
    const tickers = new Map<string, { row: Record<string, unknown>; ts: number }>()
    let tickersRaw: unknown = null
    const events: LogEntry[] = []

    const statusLabel: Record<string, string> = {
      connected: '已连接',
      login: '已登录',
      'login-fail': '登录失败',
      error: '异常',
      closed: '已关闭'
    }

    for (const entry of logs) {
      if (entry.source !== 'ws') continue
      const action = entry.action || ''

      // 状态事件
      const statusMatch = action.match(/^(public|private):(connected|login|login-fail|error|closed)$/)
      if (statusMatch) {
        const [, kind, st] = statusMatch
        const info: ChannelStatus = {
          status: st,
          label: statusLabel[st] || st,
          time: entry.timestamp,
          isError: st === 'error' || st === 'login-fail',
          isOk: st === 'connected' || st === 'login'
        }
        if (kind === 'public') publicStatus = info
        else privateStatus = info
        events.push(entry)
        continue
      }

      if (action === 'private:account') {
        const list = extractDataList(entry.detail)
        if (list[0]) {
          account = list[0]
          accountTime = entry.timestamp
        }
        continue
      }

      if (action === 'private:positions') {
        positions = extractDataList(entry.detail)
        positionsRaw = entry.detail
        positionsTime = entry.timestamp
        continue
      }

      if (action === 'private:orders') {
        orders = extractDataList(entry.detail)
        ordersRaw = entry.detail
        ordersTime = entry.timestamp
        continue
      }

      if (action === 'public:ticker') {
        const list = extractDataList(entry.detail)
        for (const row of list) {
          const sym = pick(row, ['symbol', 'instId'])
          if (sym !== '--') {
            tickers.set(sym, { row, ts: entry.timestamp })
          }
        }
        tickersRaw = entry.detail
        continue
      }

      events.push(entry)
    }

    return {
      publicStatus,
      privateStatus,
      account,
      accountTime,
      positions,
      positionsRaw,
      positionsTime,
      orders,
      ordersRaw,
      ordersTime,
      tickers: Array.from(tickers.entries()).sort((a, b) => a[0].localeCompare(b[0])),
      tickersRaw,
      events: events.slice(-80).reverse()
    }
  }, [logs])

  const currentRaw =
    subTab === 'positions'
      ? state.positionsRaw
      : subTab === 'orders'
        ? state.ordersRaw
        : subTab === 'tickers'
          ? state.tickersRaw
          : null

  const subTabs: { key: SubTab; label: string; count: number; icon: React.ComponentType<{ className?: string }> }[] = [
    { key: 'positions', label: '持仓', count: state.positions.length, icon: Layers },
    { key: 'orders', label: '委托', count: state.orders.length, icon: ListOrdered },
    { key: 'tickers', label: '行情', count: state.tickers.length, icon: TrendingUp },
    { key: 'events', label: '事件', count: state.events.length, icon: Radio }
  ]

  return (
    <div className="flex h-full flex-col bg-slate-50/50 text-xs">
      {/* 顶部连接状态 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge title="公共行情" info={state.publicStatus} />
          <StatusBadge title="私有频道" info={state.privateStatus} />
        </div>
        {state.accountTime > 0 && (
          <span className="font-mono text-[10px] text-slate-400">
            账户同步于 {formatTime(state.accountTime)}
          </span>
        )}
      </div>

      {/* 账户指标卡片 */}
      <div className="grid grid-cols-4 gap-2 border-b border-slate-200 bg-white px-3 py-2.5">
        <div className="rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5">
          <div className="flex items-center gap-1 text-[10px] text-slate-400">
            <Wallet className="h-3 w-3" />
            <span>总权益 (balance)</span>
          </div>
          <div className="mt-0.5 font-mono text-sm font-bold text-slate-800">
            {pick(state.account, ['balance', 'equity', 'totalEquity'])}
          </div>
        </div>
        <div className="rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5">
          <div className="text-[10px] text-slate-400">可用 (available)</div>
          <div className="mt-0.5 font-mono text-sm font-bold text-slate-800">
            {pick(state.account, ['available', 'availableCash'])}
          </div>
        </div>
        <div className="rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5">
          <div className="text-[10px] text-slate-400">现金 (cash)</div>
          <div className="mt-0.5 font-mono text-sm font-bold text-slate-800">
            {pick(state.account, ['cash'])}
          </div>
        </div>
        <div className="rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5">
          <div className="text-[10px] text-slate-400">币种 / 类型</div>
          <div className="mt-0.5 truncate font-mono text-xs font-semibold text-slate-700">
            {state.account
              ? `${pick(state.account, ['currency'])} · ${pick(state.account, ['accountType'])}`
              : '--'}
          </div>
        </div>
      </div>

      {/* 子标签切换 */}
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-3 py-1.5">
        <div className="flex items-center gap-1">
          {subTabs.map((t) => {
            const Icon = t.icon
            const active = subTab === t.key
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setSubTab(t.key)
                  setShowRaw(false)
                }}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                  active
                    ? 'bg-indigo-50 text-indigo-700 border border-indigo-200 font-semibold'
                    : 'text-slate-600 hover:bg-slate-100 border border-transparent'
                )}
              >
                <Icon className="h-3 w-3" />
                <span>{t.label}</span>
                <span className="rounded-full bg-slate-200/70 px-1.5 font-mono text-[10px] text-slate-600">
                  {t.count}
                </span>
              </button>
            )
          })}
        </div>

        {currentRaw !== null && (
          <button
            type="button"
            onClick={() => setShowRaw((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium cursor-pointer transition-colors',
              showRaw
                ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
            )}
          >
            <Code2 className="h-3 w-3" />
            <span>{showRaw ? '返回表格' : '原始 JSON'}</span>
          </button>
        )}
      </div>

      {/* 内容区 */}
      <div className="flex-1 overflow-y-auto p-3">
        {showRaw && currentRaw !== null ? (
          <pre className="rounded-lg border border-slate-200 bg-slate-900 p-3 font-mono text-[11px] leading-relaxed text-emerald-300 overflow-x-auto select-text">
            {JSON.stringify(currentRaw, null, 2)}
          </pre>
        ) : subTab === 'positions' ? (
          state.positions.length === 0 ? (
            <EmptyTip text={state.positionsTime ? '当前无持仓' : '等待持仓快照推送...'} />
          ) : (
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-left font-mono text-[11px]">
                <thead className="bg-slate-50 text-[10px] text-slate-500">
                  <tr>
                    <th className="px-2.5 py-1.5 font-medium">标的</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">数量</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">均价</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">现价</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">盈亏</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {state.positions.map((row, idx) => {
                    const sym = pick(row, ['symbol', 'instId'])
                    const qty = pick(row, ['quantity', 'qty', 'positionSize', 'size', 'shares'])
                    const avg = pick(row, ['avgPrice', 'openPriceAvg', 'averagePrice', 'costPrice'])
                    const mark = pick(row, ['markPrice', 'lastPrice', 'marketPrice', 'currentPrice'])
                    const pnl = pick(row, ['unrealizedPnl', 'unrealizedPL', 'pnl', 'profit'])
                    return (
                      <tr key={`${sym}-${idx}`} className="hover:bg-slate-50/80">
                        <td className="px-2.5 py-1.5 font-bold text-slate-800">{sym}</td>
                        <td className="px-2.5 py-1.5 text-right text-slate-700">{qty}</td>
                        <td className="px-2.5 py-1.5 text-right text-slate-600">{avg}</td>
                        <td className="px-2.5 py-1.5 text-right text-slate-800">{mark}</td>
                        <td className={cn('px-2.5 py-1.5 text-right font-semibold', formatPnlColor(pnl))}>
                          {pnl}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : subTab === 'orders' ? (
          state.orders.length === 0 ? (
            <EmptyTip text={state.ordersTime ? '当前无委托' : '等待委托快照推送...'} />
          ) : (
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-left font-mono text-[11px]">
                <thead className="bg-slate-50 text-[10px] text-slate-500">
                  <tr>
                    <th className="px-2.5 py-1.5 font-medium">标的</th>
                    <th className="px-2.5 py-1.5 font-medium">方向</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">价格</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">数量</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">状态</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {state.orders.map((row, idx) => {
                    const sym = pick(row, ['symbol', 'instId'])
                    const side = pick(row, ['side', 'direction'])
                    const price = pick(row, ['price', 'limitPrice', 'orderPrice'])
                    const qty = pick(row, ['quantity', 'qty', 'size', 'orderQty'])
                    const status = pick(row, ['status', 'state'])
                    return (
                      <tr key={`${sym}-${idx}`} className="hover:bg-slate-50/80">
                        <td className="px-2.5 py-1.5 font-bold text-slate-800">{sym}</td>
                        <td className="px-2.5 py-1.5 text-slate-600">{side}</td>
                        <td className="px-2.5 py-1.5 text-right text-slate-800">{price}</td>
                        <td className="px-2.5 py-1.5 text-right text-slate-700">{qty}</td>
                        <td className="px-2.5 py-1.5 text-right text-slate-500">{status}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : subTab === 'tickers' ? (
          state.tickers.length === 0 ? (
            <EmptyTip text="等待公共行情推送..." />
          ) : (
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-left font-mono text-[11px]">
                <thead className="bg-slate-50 text-[10px] text-slate-500">
                  <tr>
                    <th className="px-2.5 py-1.5 font-medium">标的</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">最新价</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">买一</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">卖一</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">更新时间</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {state.tickers.map(([sym, { row, ts }]) => (
                    <tr key={sym} className="hover:bg-slate-50/80">
                      <td className="px-2.5 py-1.5 font-bold text-slate-800">{sym}</td>
                      <td className="px-2.5 py-1.5 text-right font-semibold text-slate-900">
                        {pick(row, ['lastPrice', 'price'])}
                      </td>
                      <td className="px-2.5 py-1.5 text-right text-emerald-600">
                        {pick(row, ['bidPrice', 'bid'])}
                      </td>
                      <td className="px-2.5 py-1.5 text-right text-red-500">
                        {pick(row, ['askPrice', 'ask'])}
                      </td>
                      <td className="px-2.5 py-1.5 text-right text-[10px] text-slate-400">
                        {formatTime(ts)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : state.events.length === 0 ? (
          <EmptyTip text="暂无连接/订阅事件" />
        ) : (
          <div className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 bg-white">
            {state.events.map((ev) => {
              const expanded = expandedEventId === ev.id
              const hasDetail = ev.detail !== undefined
              return (
                <div key={ev.id} className="px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => hasDetail && setExpandedEventId(expanded ? null : ev.id)}
                    className={cn(
                      'flex w-full items-center gap-2 text-left',
                      hasDetail ? 'cursor-pointer' : 'cursor-default'
                    )}
                  >
                    {hasDetail ? (
                      expanded ? (
                        <ChevronDown className="h-3 w-3 shrink-0 text-slate-400" />
                      ) : (
                        <ChevronRight className="h-3 w-3 shrink-0 text-slate-400" />
                      )
                    ) : (
                      <span className="h-3 w-3 shrink-0" />
                    )}
                    <span className="shrink-0 font-mono text-[10px] text-slate-400">
                      {formatTime(ev.timestamp)}
                    </span>
                    <span
                      className={cn(
                        'shrink-0 rounded border px-1.5 text-[10px] font-semibold',
                        ev.level === 'warn' || ev.level === 'error'
                          ? 'border-amber-200 bg-amber-50 text-amber-700'
                          : 'border-indigo-200 bg-indigo-50 text-indigo-700'
                      )}
                    >
                      {ev.action || 'ws'}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-700">
                      {ev.message}
                    </span>
                  </button>
                  {expanded && hasDetail && (
                    <pre className="mt-1.5 max-h-48 overflow-auto rounded bg-slate-900 p-2 font-mono text-[10px] text-slate-200 select-text">
                      {JSON.stringify(ev.detail, null, 2)}
                    </pre>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function EmptyTip({ text }: { text: string }) {
  return (
    <div className="flex h-36 items-center justify-center rounded-lg border border-dashed border-slate-200 bg-white text-xs text-slate-400">
      {text}
    </div>
  )
}

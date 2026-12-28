import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, RefreshCw, Search, Sparkles, X } from 'lucide-react'
import type { EcoAppItemDTO } from '../../electron/shared/bridge'
import { cn } from '../lib/utils'

export function ecoAppKey(app: EcoAppItemDTO): string {
  return `${app.id}:${app.entryUrl || app.name}`
}

interface EcoAppPickerProps {
  apps: EcoAppItemDTO[]
  value: string
  loading?: boolean
  error?: string
  onSelect: (app: EcoAppItemDTO) => void
  onRefresh?: () => void
}

export function EcoAppPicker({
  apps,
  value,
  loading = false,
  error = '',
  onSelect,
  onRefresh
}: EcoAppPickerProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeCategory, setActiveCategory] = useState<string>('all')
  const [highlightIndex, setHighlightIndex] = useState<number>(0)

  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const activeItemRef = useRef<HTMLButtonElement>(null)

  const currentApp = useMemo(
    () => apps.find((a) => ecoAppKey(a) === value) || null,
    [apps, value]
  )

  const categories = useMemo(() => {
    const names = new Set<string>()
    for (const a of apps) {
      names.add(a.categoryName || '生态应用')
    }
    return Array.from(names)
  }, [apps])

  const filteredApps = useMemo(() => {
    const q = query.trim().toLowerCase()
    return apps.filter((app) => {
      const cat = app.categoryName || '生态应用'
      if (activeCategory !== 'all' && cat !== activeCategory) return false
      if (!q) return true
      return (
        app.name.toLowerCase().includes(q) ||
        app.entryUrl.toLowerCase().includes(q) ||
        (app.subtitle || '').toLowerCase().includes(q) ||
        String(app.id).includes(q)
      )
    })
  }, [apps, query, activeCategory])

  const groupedSections = useMemo(() => {
    const sections: Array<{
      name: string
      items: Array<{ app: EcoAppItemDTO; flatIndex: number }>
    }> = []
    let flatIndex = 0
    for (const cat of categories) {
      if (activeCategory !== 'all' && cat !== activeCategory) continue
      const items = filteredApps.filter((a) => (a.categoryName || '生态应用') === cat)
      if (!items.length) continue
      sections.push({
        name: cat,
        items: items.map((app) => ({ app, flatIndex: flatIndex++ }))
      })
    }
    return sections
  }, [categories, filteredApps, activeCategory])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveCategory('all')
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus()
      activeItemRef.current?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(raf)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const handleChoose = (app: EcoAppItemDTO) => {
    onSelect(app)
    setOpen(false)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!filteredApps.length) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlightIndex((i) => Math.min(filteredApps.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlightIndex((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const target = filteredApps[highlightIndex] || filteredApps[0]
      if (target) handleChoose(target)
    }
  }

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={cn(
          'flex h-7 items-center justify-between gap-2 rounded-lg border px-2.5 text-xs font-semibold transition-all cursor-pointer select-none min-w-[152px] max-w-[230px]',
          open
            ? 'bg-amber-50 border-amber-400 text-amber-800 ring-2 ring-amber-500/15'
            : 'bg-amber-50/60 hover:bg-amber-50 border-amber-200 text-amber-900'
        )}
        title={
          currentApp
            ? `生态应用: ${currentApp.name} (appId: ${currentApp.id}) — ${currentApp.entryUrl}`
            : '选择开放平台生态应用 (/v1/app/list)'
        }
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {currentApp?.icon && /^https?:\/\//i.test(currentApp.icon) ? (
            <img
              src={currentApp.icon}
              alt=""
              className="w-4 h-4 rounded-sm object-cover shrink-0 bg-white"
            />
          ) : (
            <Sparkles className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          )}
          <span className="truncate">
            {currentApp
              ? currentApp.name
              : loading
                ? '加载生态应用中...'
                : '选择生态应用'}
          </span>
        </div>
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 shrink-0 opacity-60 transition-transform duration-150',
            open && 'rotate-180 opacity-100'
          )}
        />
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1.5 z-50 w-[560px] max-w-[calc(100vw-2rem)] rounded-2xl border border-amber-200/80 bg-white shadow-2xl shadow-slate-900/10 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
          {/* 搜索与刷新栏 */}
          <div className="p-2.5 border-b border-slate-100 bg-amber-50/40 space-y-2">
            <div className="flex items-center gap-2">
              <div className="flex-1 flex items-center gap-2 h-8 px-2.5 rounded-lg bg-white border border-slate-200 focus-within:border-amber-500 focus-within:ring-2 focus-within:ring-amber-500/15 transition-all">
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setHighlightIndex(0)
                  }}
                  onKeyDown={handleKeyDown}
                  placeholder="搜索生态应用名称、ID 或 URL..."
                  className="w-full bg-transparent text-xs text-slate-800 placeholder:text-slate-400 outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
                <span className="text-[10px] font-mono text-slate-400 shrink-0">
                  {filteredApps.length}
                </span>
              </div>
              {onRefresh && (
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={loading}
                  className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-amber-700 hover:border-amber-300 text-[11px] font-medium flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0"
                  title="重新拉取 /v1/app/list"
                >
                  <RefreshCw className={cn('w-3 h-3', loading && 'animate-spin')} />
                  <span>刷新</span>
                </button>
              )}
            </div>

            {categories.length > 1 && (
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                <button
                  type="button"
                  onClick={() => setActiveCategory('all')}
                  className={cn(
                    'px-2 py-0.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer',
                    activeCategory === 'all'
                      ? 'bg-slate-800 text-white'
                      : 'bg-white text-slate-600 border border-slate-200/80 hover:bg-slate-100'
                  )}
                >
                  全部
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setActiveCategory(cat)}
                    className={cn(
                      'px-2 py-0.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer',
                      activeCategory === cat
                        ? 'bg-amber-600 text-white'
                        : 'bg-white text-slate-600 border border-slate-200/80 hover:bg-slate-100'
                    )}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 生态应用列表 */}
          <div className="max-h-[420px] overflow-y-auto p-2.5 space-y-3">
            {loading && apps.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                正在从 /v1/app/list 获取生态应用…
              </div>
            ) : error ? (
              <div className="py-8 px-4 text-center space-y-2">
                <div className="text-xs text-rose-600 font-medium">获取生态应用失败：{error}</div>
                {onRefresh && (
                  <button
                    type="button"
                    onClick={onRefresh}
                    className="px-3 py-1 rounded-md text-xs font-medium bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
                  >
                    重试
                  </button>
                )}
              </div>
            ) : groupedSections.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                {apps.length === 0 ? '当前环境暂无可用的生态应用' : `未找到匹配「${query}」的生态应用`}
              </div>
            ) : (
              groupedSections.map((section) => (
                <div key={section.name} className="space-y-1.5">
                  <div className="px-1 flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-400 tracking-wide">
                      {section.name}
                    </span>
                    <span className="text-[10px] font-mono text-slate-300">
                      {section.items.length}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {section.items.map(({ app, flatIndex }) => {
                      const key = ecoAppKey(app)
                      const isSelected = Boolean(value && key === value)
                      const isHighlighted = flatIndex === highlightIndex
                      return (
                        <button
                          key={key}
                          ref={isSelected ? activeItemRef : undefined}
                          type="button"
                          onMouseEnter={() => setHighlightIndex(flatIndex)}
                          onClick={() => handleChoose(app)}
                          className={cn(
                            'group flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-all cursor-pointer min-w-0',
                            isSelected
                              ? 'bg-amber-50 border-amber-300 text-amber-950 shadow-xs'
                              : isHighlighted
                                ? 'bg-slate-50 border-slate-300 text-slate-900'
                                : 'bg-white border-slate-100 hover:bg-slate-50 hover:border-slate-200 text-slate-800'
                          )}
                          title={`${app.name} (id=${app.id}) — ${app.entryUrl}`}
                        >
                          {app.icon && /^https?:\/\//i.test(app.icon) ? (
                            <img
                              src={app.icon}
                              alt=""
                              className="w-7 h-7 rounded-md object-cover shrink-0 bg-slate-100 border border-slate-100"
                            />
                          ) : (
                            <div className="w-7 h-7 rounded-md flex items-center justify-center shrink-0 bg-amber-100 text-amber-600">
                              <Sparkles className="w-3.5 h-3.5" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1 min-w-0">
                              <span className="text-xs font-semibold truncate leading-tight">
                                {app.name}
                              </span>
                              {app.id > 0 && (
                                <span className="text-[9px] font-mono text-slate-400 shrink-0">
                                  #{app.id}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 truncate mt-0.5 leading-tight">
                              {app.entryUrl || '未配置入口地址'}
                            </div>
                          </div>
                          {isSelected && (
                            <Check className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="px-3 py-1.5 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between text-[10px] text-slate-400">
            <span>数据来源：GET /v1/app/list</span>
            {currentApp && (
              <span className="font-mono truncate max-w-[260px]">
                appId={currentApp.id} · {currentApp.appKey ? 'hasAppKey' : 'noAppKey'} ·{' '}
                {currentApp.publicKey ? 'hasPubKey' : 'noPubKey'}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

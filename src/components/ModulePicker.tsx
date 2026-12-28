import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Plus, Search, Trash2, X } from 'lucide-react'
import {
  H5_MODULES,
  MODULE_CATEGORIES,
  type H5Module
} from '../config/modules'
import {
  isCustomModule,
  extractModuleDraftFromUrl,
  type CustomModuleInput
} from '../lib/customModules'
import { ModuleIcon } from './ModuleIcon'
import { cn } from '../lib/utils'

interface ModulePickerProps {
  value: string
  modules?: H5Module[]
  currentUrl?: string
  locale?: string
  onSelect: (mod: H5Module) => void
  onAddCustom?: (input: CustomModuleInput) => void
  onDeleteCustom?: (id: string) => void
}

export function ModulePicker({
  value,
  modules = H5_MODULES,
  currentUrl,
  locale = 'zh-hans',
  onSelect,
  onAddCustom,
  onDeleteCustom
}: ModulePickerProps) {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<'list' | 'add'>('list')
  const [query, setQuery] = useState('')
  const [activeCategory, setActiveCategory] = useState<string>('all')
  const [highlightIndex, setHighlightIndex] = useState<number>(0)

  // 新增自定义模块表单状态
  const [draftName, setDraftName] = useState('')
  const [draftPath, setDraftPath] = useState('')
  const [draftCategory, setDraftCategory] = useState<H5Module['category']>('business')
  const [draftParams, setDraftParams] = useState('')
  const [draftDesc, setDraftDesc] = useState('')
  const [formError, setFormError] = useState('')

  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)
  const activeItemRef = useRef<HTMLButtonElement>(null)

  const currentModule = useMemo(
    () => modules.find((m) => m.id === value) || modules[0] || H5_MODULES[0],
    [modules, value]
  )

  const filteredModules = useMemo(() => {
    const q = query.trim().toLowerCase()
    return modules.filter((mod) => {
      if (activeCategory !== 'all' && mod.category !== activeCategory) {
        return false
      }
      if (!q) return true
      return (
        mod.name.toLowerCase().includes(q) ||
        mod.path.toLowerCase().includes(q) ||
        (mod.description || '').toLowerCase().includes(q) ||
        mod.categoryName.toLowerCase().includes(q)
      )
    })
  }, [modules, query, activeCategory])

  // 按分类分组展示（保持原有顺序）
  const groupedSections = useMemo(() => {
    const sections: Array<{
      id: string
      name: string
      items: Array<{ mod: H5Module; flatIndex: number }>
    }> = []

    let flatIndex = 0
    for (const cat of MODULE_CATEGORIES) {
      if (activeCategory !== 'all' && cat.id !== activeCategory) continue
      const mods = filteredModules.filter((m) => m.category === cat.id)
      if (!mods.length) continue
      sections.push({
        id: cat.id,
        name: cat.name,
        items: mods.map((mod) => ({ mod, flatIndex: flatIndex++ }))
      })
    }
    return sections
  }, [filteredModules, activeCategory])

  // 打开时重置为列表并聚焦搜索框，滚动到当前选中项
  useEffect(() => {
    if (!open) return
    setMode('list')
    setFormError('')
    setQuery('')
    setActiveCategory('all')
    const curIdx = modules.findIndex((m) => m.id === value)
    setHighlightIndex(curIdx >= 0 ? curIdx : 0)

    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus()
      activeItemRef.current?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(raf)
  }, [open, value, modules])

  const openAddForm = () => {
    setFormError('')
    setDraftName('')
    setDraftPath('')
    setDraftParams('')
    setDraftDesc('')
    setDraftCategory(activeCategory !== 'all' ? (activeCategory as H5Module['category']) : 'business')
    setMode('add')
    requestAnimationFrame(() => nameInputRef.current?.focus())
  }

  const handleFillCurrentUrl = () => {
    if (!currentUrl) return
    const draft = extractModuleDraftFromUrl(currentUrl, locale)
    if (!draft) return
    setDraftPath(draft.path)
    setDraftParams(draft.defaultParamsText)
    setFormError('')
    if (!draftName.trim()) {
      const seg = draft.path.split('/').filter(Boolean).pop()
      if (seg) setDraftName(seg)
    }
  }

  const handleSubmitCustom = (e: React.FormEvent) => {
    e.preventDefault()
    const name = draftName.trim()
    const path = draftPath.trim()
    if (!name) {
      setFormError('请输入模块名称')
      return
    }
    if (!path) {
      setFormError('请输入模块路径或完整 URL')
      return
    }
    onAddCustom?.({
      name,
      path,
      category: draftCategory,
      description: draftDesc.trim() || undefined,
      defaultParamsText: draftParams.trim() || undefined
    })
    setMode('list')
    setOpen(false)
  }

  // 搜索或分类变化时重置高亮到第一项
  useEffect(() => {
    if (!open) return
    if (query.trim() || activeCategory !== 'all') {
      setHighlightIndex(0)
    }
  }, [query, activeCategory, open])

  // 点击外部或按 ESC 关闭
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false)
      }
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

  const handleChoose = (mod: H5Module) => {
    onSelect(mod)
    setOpen(false)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!filteredModules.length) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlightIndex((i) => Math.min(filteredModules.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlightIndex((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const target = filteredModules[highlightIndex] || filteredModules[0]
      if (target) handleChoose(target)
    }
  }

  return (
    <div ref={containerRef} className="relative shrink-0">
      {/* 触发按钮 */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={cn(
          'flex h-7 items-center justify-between gap-2 rounded-lg border px-2.5 text-xs font-semibold transition-all cursor-pointer select-none min-w-[148px] max-w-[220px]',
          open
            ? 'bg-blue-50/80 border-blue-400 text-blue-700 ring-2 ring-blue-500/15'
            : 'bg-white hover:bg-slate-100 border-slate-200/80 text-slate-800'
        )}
        title={`当前模块: ${currentModule.name} (${currentModule.path})`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <ModuleIcon
            moduleId={currentModule.id}
            category={currentModule.category}
            className={cn('w-3.5 h-3.5 shrink-0', open ? 'text-blue-600' : 'text-blue-600')}
          />
          <span className="truncate">{currentModule.name}</span>
        </div>
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 shrink-0 opacity-60 transition-transform duration-150',
            open && 'rotate-180 text-blue-600 opacity-100'
          )}
        />
      </button>

      {/* 弹出面板：搜索 + 分类筛选 + 双列卡片网格 / 新增本地模块 */}
      {open && (
        <div className="absolute left-0 top-full mt-1.5 z-50 w-[560px] max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/10 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
          {mode === 'add' ? (
            <form onSubmit={handleSubmitCustom} className="flex flex-col">
              <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-slate-800">新增本地模块</h4>
                  <p className="text-[10px] text-slate-400">仅保存在当前设备本地，随时可删除</p>
                </div>
                <div className="flex items-center gap-1.5">
                  {currentUrl && (
                    <button
                      type="button"
                      onClick={handleFillCurrentUrl}
                      className="px-2 py-1 rounded-md text-[11px] font-medium bg-white border border-slate-200 text-blue-600 hover:bg-blue-50 hover:border-blue-200 transition-colors cursor-pointer"
                    >
                      填入当前页
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMode('list')}
                    className="px-2 py-1 rounded-md text-[11px] font-medium text-slate-500 hover:bg-slate-200/60 transition-colors cursor-pointer"
                  >
                    返回列表
                  </button>
                </div>
              </div>

              <div className="p-4 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">
                      模块名称 <span className="text-rose-500">*</span>
                    </label>
                    <input
                      ref={nameInputRef}
                      type="text"
                      value={draftName}
                      onChange={(e) => {
                        setDraftName(e.target.value)
                        if (formError) setFormError('')
                      }}
                      placeholder="例如：订单详情"
                      className="w-full h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800 outline-none focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">所属分类</label>
                    <select
                      value={draftCategory}
                      onChange={(e) => setDraftCategory(e.target.value as H5Module['category'])}
                      className="w-full h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800 outline-none focus:bg-white focus:border-blue-500"
                    >
                      {MODULE_CATEGORIES.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">
                    路径或完整 URL <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={draftPath}
                    onChange={(e) => {
                      setDraftPath(e.target.value)
                      if (formError) setFormError('')
                    }}
                    placeholder="/module/order 或 https://example.com/page"
                    className="w-full h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono text-slate-800 outline-none focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">默认参数（可选）</label>
                    <input
                      type="text"
                      value={draftParams}
                      onChange={(e) => setDraftParams(e.target.value)}
                      placeholder="id=123&from=app"
                      className="w-full h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono text-slate-800 outline-none focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">备注描述（可选）</label>
                    <input
                      type="text"
                      value={draftDesc}
                      onChange={(e) => setDraftDesc(e.target.value)}
                      placeholder="用于检索和悬停提示"
                      className="w-full h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800 outline-none focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
                    />
                  </div>
                </div>

                {formError && (
                  <p className="text-[11px] text-rose-600 font-medium">{formError}</p>
                )}
              </div>

              <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setMode('list')}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-200/70 transition-colors cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-sm transition-colors cursor-pointer"
                >
                  保存并打开
                </button>
              </div>
            </form>
          ) : (
            <>
              {/* 搜索栏 */}
              <div className="p-2.5 border-b border-slate-100 bg-slate-50/70 space-y-2">
                <div className="flex items-center gap-2 h-8 px-2.5 rounded-lg bg-white border border-slate-200 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/15 transition-all">
                  <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <input
                    ref={inputRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder="搜索模块名称或路径，如 vip、share、v2..."
                    className="w-full bg-transparent text-xs text-slate-800 placeholder:text-slate-400 outline-none"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                      title="清空搜索"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  <span className="text-[10px] font-mono text-slate-400 shrink-0">
                    {filteredModules.length}
                  </span>
                </div>

                {/* 分类筛选标签 */}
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
                  {MODULE_CATEGORIES.map((cat) => {
                    const active = activeCategory === cat.id
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setActiveCategory(cat.id)}
                        className={cn(
                          'px-2 py-0.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer',
                          active
                            ? 'bg-blue-600 text-white'
                            : 'bg-white text-slate-600 border border-slate-200/80 hover:bg-slate-100'
                        )}
                      >
                        {cat.name}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* 列表区：原生平滑滚动 + 双列布局 */}
              <div className="max-h-[420px] overflow-y-auto p-2.5 space-y-3">
                {groupedSections.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    未找到匹配「{query}」的模块
                  </div>
                ) : (
                  groupedSections.map((section) => (
                    <div key={section.id} className="space-y-1.5">
                      <div className="px-1 flex items-center justify-between">
                        <span className="text-[11px] font-bold text-slate-400 tracking-wide">
                          {section.name}
                        </span>
                        <span className="text-[10px] font-mono text-slate-300">
                          {section.items.length}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {section.items.map(({ mod, flatIndex }) => {
                          const isSelected = mod.id === value
                          const isHighlighted = flatIndex === highlightIndex
                          const isCustom = isCustomModule(mod)
                          return (
                            <div
                              key={mod.id}
                              className="relative group"
                              onMouseEnter={() => setHighlightIndex(flatIndex)}
                            >
                              <button
                                ref={isSelected ? activeItemRef : undefined}
                                type="button"
                                onClick={() => handleChoose(mod)}
                                className={cn(
                                  'w-full flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-all cursor-pointer min-w-0',
                                  isSelected
                                    ? 'bg-blue-50 border-blue-300 text-blue-900 shadow-xs'
                                    : isHighlighted
                                      ? 'bg-slate-50 border-slate-300 text-slate-900'
                                      : 'bg-white border-slate-100 hover:bg-slate-50 hover:border-slate-200 text-slate-800',
                                  isCustom && onDeleteCustom && 'pr-8'
                                )}
                                title={mod.description ? `${mod.name} — ${mod.description}` : mod.path}
                              >
                                <div
                                  className={cn(
                                    'w-7 h-7 rounded-md flex items-center justify-center shrink-0 transition-colors',
                                    isSelected
                                      ? 'bg-blue-100 text-blue-600'
                                      : 'bg-slate-100 text-slate-500 group-hover:bg-slate-200/70 group-hover:text-slate-700'
                                  )}
                                >
                                  <ModuleIcon moduleId={mod.id} category={mod.category} className="w-3.5 h-3.5" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1 min-w-0">
                                    <span className="text-xs font-semibold truncate leading-tight">
                                      {mod.name}
                                    </span>
                                    {isCustom && (
                                      <span className="px-1 py-0 text-[9px] rounded bg-emerald-100 text-emerald-700 font-medium shrink-0">
                                        本地
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-400 truncate mt-0.5 leading-tight">
                                    {mod.path}
                                  </div>
                                </div>
                                {isSelected && (
                                  <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                                )}
                              </button>
                              {isCustom && onDeleteCustom && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    onDeleteCustom(mod.id)
                                  }}
                                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 opacity-0 group-hover:opacity-100 transition-all cursor-pointer"
                                  title="删除本地模块"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* 底部轻量操作栏 */}
              <div className="px-3 py-1.5 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between gap-2 text-[10px] text-slate-400">
                <span>↑↓ 选择 · Enter 跳转 · Esc 关闭</span>
                {onAddCustom && (
                  <button
                    type="button"
                    onClick={openAddForm}
                    className="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-blue-600 hover:bg-blue-50 transition-colors cursor-pointer shrink-0"
                  >
                    <Plus className="w-3 h-3" />
                    <span>新增本地模块</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

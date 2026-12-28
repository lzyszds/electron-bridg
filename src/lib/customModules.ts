import type { H5Module } from '../config/modules'

const STORAGE_KEY = 'qqlink_custom_modules'

export interface CustomModuleInput {
  name: string
  path: string
  category: H5Module['category']
  description?: string
  defaultParamsText?: string
}

export function isCustomModule(mod: H5Module): boolean {
  return mod.id.startsWith('custom-')
}

export function loadCustomModules(): H5Module[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is H5Module =>
        item &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        typeof item.path === 'string' &&
        typeof item.category === 'string'
    )
  } catch {
    return []
  }
}

export function saveCustomModules(list: H5Module[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {
    // 忽略存储空间或序列化异常
  }
}

export function parseParamsText(text?: string): Record<string, string> | undefined {
  const cleaned = (text || '').trim().replace(/^\?/, '')
  if (!cleaned) return undefined
  const params = new URLSearchParams(cleaned)
  const result: Record<string, string> = {}
  params.forEach((v, k) => {
    if (k.trim()) result[k.trim()] = v
  })
  return Object.keys(result).length > 0 ? result : undefined
}

export function normalizeModulePath(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

/** 从完整 URL 提取适合填进「新增模块」的路径与参数 */
export function extractModuleDraftFromUrl(
  urlStr: string,
  locale: string = 'zh-hans'
): { path: string; defaultParamsText: string } | null {
  if (!urlStr) return null
  try {
    const u = new URL(urlStr)
    let pathname = u.pathname
    if (locale && pathname.startsWith(`/${locale}/`)) {
      pathname = pathname.slice(locale.length + 1)
    } else if (locale && pathname === `/${locale}`) {
      pathname = '/'
    } else {
      // 兜底去掉常见语言前缀
      pathname = pathname.replace(/^\/(zh-hans|zh-hant|en)(?=\/|$)/i, '') || '/'
    }
    const filtered = new URLSearchParams()
    u.searchParams.forEach((v, k) => {
      if (k === 'channel' || k === 'safeArea' || k === 'vconsole') return
      filtered.set(k, v)
    })
    return {
      path: pathname || '/',
      defaultParamsText: filtered.toString()
    }
  } catch {
    return null
  }
}

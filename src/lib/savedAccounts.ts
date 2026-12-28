import type { EnvMode } from '../config/modules'

export interface SavedAccount {
  email: string
  password?: string
  envMode: 'prod' | 'test'
  userID?: string
  lastLoginAt: number
}

const LOCAL_STORAGE_KEY = 'qqlink_saved_accounts_v1'
const ELECTRON_STORE_KEY = 'saved-accounts-v1'

function normalizeEnv(env?: string): 'prod' | 'test' {
  return env === 'test' ? 'test' : 'prod'
}

function accountKey(email: string, envMode: 'prod' | 'test'): string {
  return `${envMode}:${email.trim().toLowerCase()}`
}

function sortAccounts(list: SavedAccount[]): SavedAccount[] {
  return [...list].sort((a, b) => (b.lastLoginAt || 0) - (a.lastLoginAt || 0))
}

function dedupeAccounts(list: SavedAccount[]): SavedAccount[] {
  const map = new Map<string, SavedAccount>()
  for (const item of list) {
    if (!item || typeof item.email !== 'string' || !item.email.trim()) continue
    const envMode = normalizeEnv(item.envMode)
    const email = item.email.trim()
    const key = accountKey(email, envMode)
    const existing = map.get(key)
    if (!existing || (item.lastLoginAt || 0) >= (existing.lastLoginAt || 0)) {
      map.set(key, {
        email,
        password: item.password || existing?.password || undefined,
        envMode,
        userID: item.userID || existing?.userID,
        lastLoginAt: item.lastLoginAt || Date.now()
      })
    }
  }
  return sortAccounts(Array.from(map.values()))
}

/** 兼容迁移旧版单账号存储（qqlink_last_account_*） */
function migrateLegacyAccounts(): SavedAccount[] {
  const migrated: SavedAccount[] = []
  const now = Date.now()
  for (const mode of ['prod', 'test'] as const) {
    try {
      const email = localStorage.getItem(`qqlink_last_account_${mode}`)?.trim()
      if (!email) continue
      const remember = localStorage.getItem(`qqlink_remember_me_${mode}`) !== 'false'
      const password = remember ? localStorage.getItem(`qqlink_last_password_${mode}`) || undefined : undefined
      migrated.push({
        email,
        password,
        envMode: mode,
        lastLoginAt: now - (mode === 'prod' ? 0 : 1000)
      })
    } catch {
      // 忽略
    }
  }
  if (migrated.length === 0) {
    try {
      const legacyEmail = localStorage.getItem('qqlink_last_account')?.trim()
      const legacyPwd = localStorage.getItem('qqlink_last_password') || undefined
      if (legacyEmail) {
        migrated.push({
          email: legacyEmail,
          password: legacyPwd,
          envMode: 'prod',
          lastLoginAt: now
        })
      }
    } catch {
      // 忽略
    }
  }
  return dedupeAccounts(migrated)
}

/** 同步读取已保存账号（用于首屏立即可用） */
export function loadSavedAccountsSync(): SavedAccount[] {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return dedupeAccounts(parsed)
      }
    }
  } catch {
    // 忽略解析异常
  }

  const migrated = migrateLegacyAccounts()
  if (migrated.length > 0) {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(migrated))
    } catch {
      // 忽略
    }
  }
  return migrated
}

/** 异步从 electron-store 合并已保存账号（跨端口/升级不丢） */
export async function hydrateSavedAccounts(): Promise<SavedAccount[]> {
  const localList = loadSavedAccountsSync()
  try {
    const remote = await window.electronStore?.get<SavedAccount[]>(ELECTRON_STORE_KEY)
    if (Array.isArray(remote) && remote.length > 0) {
      const merged = dedupeAccounts([...localList, ...remote])
      await persistSavedAccounts(merged)
      return merged
    }
    if (localList.length > 0) {
      await window.electronStore?.set(ELECTRON_STORE_KEY, localList)
    }
  } catch {
    // 忽略 electronStore 不可用场景
  }
  return localList
}

async function persistSavedAccounts(list: SavedAccount[]): Promise<SavedAccount[]> {
  const cleaned = dedupeAccounts(list)
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(cleaned))
  } catch {
    // 忽略
  }
  try {
    await window.electronStore?.set(ELECTRON_STORE_KEY, cleaned)
  } catch {
    // 忽略
  }
  return cleaned
}

/** 新增或更新已保存账号，并置顶 */
export async function upsertSavedAccount(entry: {
  email: string
  password?: string
  rememberPassword: boolean
  envMode: EnvMode
  userID?: string
}): Promise<SavedAccount[]> {
  const email = entry.email.trim()
  if (!email) return loadSavedAccountsSync()

  const envMode = normalizeEnv(entry.envMode)
  const list = loadSavedAccountsSync()
  const key = accountKey(email, envMode)

  const filtered = list.filter((item) => accountKey(item.email, item.envMode) !== key)
  const nextItem: SavedAccount = {
    email,
    password: entry.rememberPassword ? entry.password : undefined,
    envMode,
    userID: entry.userID,
    lastLoginAt: Date.now()
  }

  return persistSavedAccounts([nextItem, ...filtered])
}

/** 删除指定已保存账号 */
export async function removeSavedAccount(email: string, envMode: 'prod' | 'test'): Promise<SavedAccount[]> {
  const key = accountKey(email, envMode)
  const list = loadSavedAccountsSync().filter(
    (item) => accountKey(item.email, item.envMode) !== key
  )
  return persistSavedAccounts(list)
}

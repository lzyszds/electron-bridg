import { useId, useState } from 'react'
import { AlertTriangle } from 'lucide-react'

export interface LogoutConfirmDialogProps {
  open: boolean
  reason: string
  detail?: unknown
  onRelogin: () => void
  onViewLogsAndLogout: () => void
}

/**
 * 强制退出登录前的确认对话框。
 *
 * 避免因接口鉴权失败、网络异常等导致用户“莫名其妙”回到登录页，
 * 先提醒用户退出原因，并提供两条路径：
 *   1. 重新登录：直接清空凭据并跳回登录页；
 *   2. 查看报错日志退出原因：先展示完整错误信息，再确认退出。
 */
export default function LogoutConfirmDialog({
  open,
  reason,
  detail,
  onRelogin,
  onViewLogsAndLogout
}: LogoutConfirmDialogProps) {
  const titleId = useId()
  const detailId = useId()
  const [showDetail, setShowDetail] = useState(false)

  const detailText =
    typeof detail === 'string' ? detail : detail != null ? JSON.stringify(detail, null, 2) : ''

  return (
    <dialog
      className="fixed inset-0 z-50 flex items-center justify-center"
      // 强制退出前不允许通过 ESC 或点击背景直接关闭，用户必须做选择
      onClose={(event) => event.preventDefault()}
    >
      <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" />
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-6 h-6 text-amber-500 shrink-0" />
          <div>
            <h2 id={titleId} className="text-lg font-bold">
              登录凭据已失效
            </h2>
            <p id={detailId} className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              {reason}
            </p>
          </div>
        </div>

        {!showDetail ? (
          <button
            type="button"
            className="mt-4 text-xs font-medium text-amber-600 hover:text-amber-700 dark:text-amber-400 dark:hover:text-amber-300"
            onClick={() => setShowDetail(true)}
          >
            查看报错日志退出原因
          </button>
        ) : (
          <div id={detailId} className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm font-mono text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 overflow-x-auto">
            <div className="flex items-center gap-2 mb-2">
              <span className="text-xs font-semibold text-slate-500">报错详情</span>
              <button
                type="button"
                className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700"
                onClick={() => setShowDetail(false)}
              >
                收起
              </button>
            </div>
            <pre>{detailText}</pre>
          </div>
        )}

        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            className="px-4 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            onClick={onRelogin}
          >
            重新登录
          </button>
          <button
            type="button"
            className="px-4 py-2 text-sm font-medium bg-amber-600 text-white rounded-lg transition-colors hover:bg-amber-700 dark:bg-amber-600 dark:hover:bg-amber-500"
            onClick={onViewLogsAndLogout}
          >
            {showDetail ? '确认并退出' : '查看报错并退出'}
          </button>
        </div>
      </div>
    </dialog>
  )
}

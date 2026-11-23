import { useEffect, useId, useRef, useState } from 'react'
import { Delete, X } from 'lucide-react'

const PIN_LENGTH = 6

export interface PaymentPasswordRequest {
  /** 弹窗标题，优先用 H5 传入的 txt */
  title: string
  /** 金额 / 说明文案 */
  amount: string
  /** 币种，如 USDT */
  symbol: string
}

export interface PaymentPasswordDialogProps {
  open: boolean
  request: PaymentPasswordRequest | null
  onConfirm: (pin: string) => void
  onCancel: () => void
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const

/**
 * goPayment 资金密码弹窗。
 * 交互对齐 H5 网页端的交易密码面板：6 位数字、圆点回显、满位确认。
 */
export default function PaymentPasswordDialog({
  open,
  request,
  onConfirm,
  onCancel
}: PaymentPasswordDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const hintId = useId()
  const errorId = useId()
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      setPin('')
      setError('')
      if (!dialog.open) dialog.showModal()
      return
    }
    if (dialog.open) dialog.close()
  }, [open, request])

  const append = (digit: string) => {
    setError('')
    setPin((prev) => (prev.length >= PIN_LENGTH ? prev : prev + digit))
  }

  const backspace = () => {
    setError('')
    setPin((prev) => prev.slice(0, -1))
  }

  const confirm = () => {
    if (pin.length !== PIN_LENGTH) {
      setError('请输入 6 位支付密码')
      return
    }
    onConfirm(pin)
  }

  const title = request?.title || '请输入支付密码'
  const amountText = [request?.amount, request?.symbol].filter(Boolean).join(' ')

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="payment-password-dialog w-full max-w-[360px] rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-900/60 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
      onCancel={(event) => {
        // 交给父级把 open 置回 false，再由 effect 调 close()，避免和 onClose 各结算一次
        event.preventDefault()
        onCancel()
      }}
      onClose={() => {
        if (open) onCancel()
      }}
    >
      <form
        method="dialog"
        className="flex flex-col"
        onSubmit={(event) => {
          event.preventDefault()
          confirm()
        }}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <h2 id={titleId} className="text-base font-bold">
            {title}
          </h2>
          <button
            type="button"
            className="flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="关闭"
            onClick={onCancel}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col items-center px-6 pt-6 pb-4">
          <p id={hintId} className="text-center text-[13px] text-slate-500 dark:text-slate-400">
            请输入 6 位支付密码
          </p>
          {amountText && (
            <p className="mt-1 text-center text-sm font-semibold text-slate-800 dark:text-slate-100">
              {amountText}
            </p>
          )}

          <div className="mt-6 flex items-center justify-center gap-3" aria-hidden="true">
            {Array.from({ length: PIN_LENGTH }, (_, index) => (
              <span
                key={index}
                className={`h-3 w-3 rounded-full transition-colors ${
                  index < pin.length ? 'bg-slate-800 dark:bg-slate-100' : 'bg-slate-300 dark:bg-slate-600'
                }`}
              />
            ))}
          </div>

          <input
            className="sr-only"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={PIN_LENGTH}
            value={pin}
            aria-label="支付密码"
            aria-describedby={error ? `${hintId} ${errorId}` : hintId}
            aria-invalid={error ? true : false}
            onChange={(event) => {
              const next = event.target.value.replace(/\D/g, '').slice(0, PIN_LENGTH)
              setError('')
              setPin(next)
            }}
          />

          <div className="mt-6 grid w-full grid-cols-3 gap-2">
            {KEYS.map((key) => {
              if (!key) return <span key="spacer" />
              if (key === 'del') {
                return (
                  <button
                    key="del"
                    type="button"
                    className="flex h-12 items-center justify-center rounded-full text-slate-700 transition-colors hover:bg-slate-100 active:bg-slate-200 dark:text-slate-200 dark:hover:bg-slate-800"
                    aria-label="删除"
                    onClick={backspace}
                  >
                    <Delete className="h-5 w-5" />
                  </button>
                )
              }
              return (
                <button
                  key={key}
                  type="button"
                  className="h-12 rounded-full text-lg font-semibold text-slate-800 transition-colors hover:bg-slate-100 active:bg-slate-200 dark:text-slate-100 dark:hover:bg-slate-800"
                  onClick={() => append(key)}
                >
                  {key}
                </button>
              )
            })}
          </div>

          {error && (
            <p
              id={errorId}
              role="alert"
              className="mt-4 w-full rounded-lg border border-red-100 bg-red-50 p-2.5 text-center text-xs font-medium text-red-600 dark:border-red-900/30 dark:bg-red-900/20 dark:text-red-400"
            >
              {error}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-3 border-t border-slate-100 bg-slate-50 px-5 py-4 dark:border-slate-800 dark:bg-slate-900/50">
          <button
            type="button"
            className="px-5 py-2 text-sm font-semibold text-slate-600 transition-colors hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
            onClick={onCancel}
          >
            取消
          </button>
          <button
            type="submit"
            className="rounded-lg bg-blue-600 px-7 py-2 text-sm font-bold text-white shadow-lg shadow-blue-500/20 transition-all hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={pin.length !== PIN_LENGTH}
          >
            确认
          </button>
        </div>
      </form>
    </dialog>
  )
}

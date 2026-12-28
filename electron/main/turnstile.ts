import { BrowserWindow, session, shell } from 'electron'
import { ENV_PRESETS, loadConfig } from './config'
import type { CaptchaRequirement } from '../shared/verify'

export interface TurnstileDialogResult {
  success: boolean
  provider?: string
  token?: string
  action?: string
  cancelled?: boolean
  errMsg?: string
}

const CAPTCHA_CONSOLE_PREFIX = '__QQLINK_CAPTCHA__:'

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/**
 * 构建内置 Cloudflare Turnstile 承载页 HTML（当仅拿到 siteKey、未配置 HTTPS 静态承载页时使用）。
 * 与方案文档一致：通过 window.QqLinkCaptcha.postMessage(JSON.stringify({ type, ... })) 回传事件。
 */
function buildInlineTurnstileHtml(siteKey: string, action: string, message?: string): string {
  const safeSiteKey = JSON.stringify(siteKey)
  const safeAction = JSON.stringify(action)
  const safeMsg = escapeHtmlAttr(message || '请完成 Cloudflare 安全验证后继续登录')

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>人机安全验证</title>
  <script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" async defer></script>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #0b1120;
      color: #e2e8f0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      padding: 20px;
    }
    .card {
      width: 100%;
      max-width: 400px;
      background: #111827;
      border: 1px solid rgba(148, 163, 184, 0.2);
      border-radius: 16px;
      padding: 24px;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
      text-align: center;
    }
    h1 {
      margin: 0 0 8px;
      font-size: 16px;
      font-weight: 700;
      color: #f8fafc;
    }
    p {
      margin: 0 0 18px;
      font-size: 12px;
      line-height: 1.5;
      color: #94a3b8;
    }
    #cf-widget {
      min-height: 68px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    #status {
      margin-top: 14px;
      font-size: 12px;
      color: #93c5fd;
      min-height: 18px;
      word-break: break-word;
    }
    #status.err { color: #fca5a5; }
    #status.ok { color: #86efac; }
    button {
      margin-top: 14px;
      padding: 8px 16px;
      border-radius: 8px;
      border: 1px solid rgba(148, 163, 184, 0.3);
      background: #1e293b;
      color: #e2e8f0;
      font-size: 12px;
      cursor: pointer;
    }
    button:hover { background: #334155; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Cloudflare 人机验证</h1>
    <p>${safeMsg}</p>
    <div id="cf-widget"></div>
    <div id="status">正在加载验证组件...</div>
    <button id="retry" type="button" style="display:none;">重新验证</button>
  </div>
  <script>
    (function () {
      var sitekey = ${safeSiteKey};
      var action = ${safeAction};
      var widgetId = null;
      var statusEl = document.getElementById('status');
      var retryBtn = document.getElementById('retry');

      function setStatus(text, cls) {
        statusEl.textContent = text;
        statusEl.className = cls || '';
      }

      function notify(type, payload) {
        var data = Object.assign({ type: type }, payload || {});
        if (window.QqLinkCaptcha && typeof window.QqLinkCaptcha.postMessage === 'function') {
          window.QqLinkCaptcha.postMessage(JSON.stringify(data));
        }
      }

      function renderWidget() {
        if (!window.turnstile) return;
        retryBtn.style.display = 'none';
        setStatus('请完成上方验证', '');
        if (widgetId !== null) {
          try { window.turnstile.reset(widgetId); return; } catch (e) {}
        }
        widgetId = window.turnstile.render('#cf-widget', {
          sitekey: sitekey,
          action: action,
          theme: 'dark',
          size: 'flexible',
          callback: function (token) {
            setStatus('验证成功，正在提交...', 'ok');
            notify('success', { token: token, action: action });
          },
          'error-callback': function (code) {
            setStatus('验证失败 (code: ' + String(code || 'unknown') + ')', 'err');
            retryBtn.style.display = 'inline-block';
            notify('error', { code: String(code || '') });
          },
          'expired-callback': function () {
            setStatus('验证已过期，请重试', 'err');
            retryBtn.style.display = 'inline-block';
            notify('expired', {});
          },
          'timeout-callback': function () {
            setStatus('验证超时，请重试', 'err');
            retryBtn.style.display = 'inline-block';
            notify('timeout', {});
          }
        });
      }

      retryBtn.addEventListener('click', function () {
        if (window.turnstile && widgetId !== null) {
          try { window.turnstile.reset(widgetId); retryBtn.style.display = 'none'; setStatus('正在重新验证...', ''); return; } catch (e) {}
        }
        renderWidget();
      });

      var tries = 0;
      var timer = setInterval(function () {
        tries += 1;
        if (window.turnstile) {
          clearInterval(timer);
          renderWidget();
        } else if (tries > 120) {
          clearInterval(timer);
          setStatus('加载 Turnstile 脚本超时，请检查代理/网络', 'err');
          retryBtn.style.display = 'inline-block';
          notify('error', { code: 'SCRIPT_LOAD_TIMEOUT' });
        }
      }, 100);
    })();
  </script>
</body>
</html>`
}

function buildBridgeInjectScript(): string {
  return `
    (function () {
      if (window.__qqlinkCaptchaBridgeInstalled) return;
      window.__qqlinkCaptchaBridgeInstalled = true;
      window.QqLinkCaptcha = {
        postMessage: function (raw) {
          try {
            var str = typeof raw === 'string' ? raw : JSON.stringify(raw);
            console.log(${JSON.stringify(CAPTCHA_CONSOLE_PREFIX)} + str);
          } catch (e) {
            console.log(${JSON.stringify(CAPTCHA_CONSOLE_PREFIX)} + JSON.stringify({ type: 'error', code: 'SERIALIZE_ERROR' }));
          }
        }
      };

      // 注入「浏览器打开 + 手动回填 Token」辅助底栏（不修改原验证组件逻辑）
      function mountHelperBar() {
        if (!document.body || document.getElementById('__qqlink_captcha_helper_bar')) return;
        var bar = document.createElement('div');
        bar.id = '__qqlink_captcha_helper_bar';
        bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;background:#f8fafc;border-top:1px solid #e2e8f0;padding:10px 12px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;box-shadow:0 -4px 16px rgba(15,23,42,0.08);display:flex;flex-direction:column;gap:8px;';

        var topRow = document.createElement('div');
        topRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:#475569;';
        var hint = document.createElement('span');
        hint.textContent = '如窗口内报 300010，可在浏览器完成并粘贴 Token：';
        var openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.textContent = '在浏览器打开';
        openBtn.style.cssText = 'border:1px solid #cbd5e1;background:#fff;color:#2563eb;border-radius:6px;padding:4px 10px;font-size:11px;font-weight:600;cursor:pointer;white-space:nowrap;';
        openBtn.onclick = function () {
          window.QqLinkCaptcha.postMessage({ type: 'openExternal' });
        };
        var cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.textContent = '关闭';
        cancelBtn.style.cssText = 'border:1px solid #e2e8f0;background:#fff;color:#64748b;border-radius:6px;padding:4px 8px;font-size:11px;font-weight:500;cursor:pointer;white-space:nowrap;';
        cancelBtn.onclick = function () {
          window.QqLinkCaptcha.postMessage({ type: 'cancel' });
        };
        var actionGroup = document.createElement('div');
        actionGroup.style.cssText = 'display:flex;align-items:center;gap:6px;flex-shrink:0;';
        actionGroup.appendChild(openBtn);
        actionGroup.appendChild(cancelBtn);
        topRow.appendChild(hint);
        topRow.appendChild(actionGroup);

        var inputRow = document.createElement('div');
        inputRow.style.cssText = 'display:flex;align-items:center;gap:6px;';
        var input = document.createElement('input');
        input.type = 'text';
        input.placeholder = '在此粘贴浏览器验证后获得的 Turnstile Token';
        input.style.cssText = 'flex:1;min-width:0;height:30px;border:1px solid #cbd5e1;border-radius:6px;padding:0 8px;font-size:11px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#0f172a;background:#fff;outline:none;';
        var submitBtn = document.createElement('button');
        submitBtn.type = 'button';
        submitBtn.textContent = '提交';
        submitBtn.style.cssText = 'height:30px;border:0;background:#2563eb;color:#fff;border-radius:6px;padding:0 14px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;';
        var doSubmit = function () {
          var val = (input.value || '').trim();
          if (!val) {
            input.style.borderColor = '#ef4444';
            input.focus();
            return;
          }
          window.QqLinkCaptcha.postMessage({ type: 'success', token: val });
        };
        submitBtn.onclick = doSubmit;
        input.onkeydown = function (e) {
          if (e.key === 'Enter') doSubmit();
        };
        inputRow.appendChild(input);
        inputRow.appendChild(submitBtn);

        bar.appendChild(topRow);
        bar.appendChild(inputRow);
        document.body.appendChild(bar);
        // 预留底部空间，避免遮挡验证按钮
        document.body.style.paddingBottom = '92px';
      }

      if (document.body) {
        mountHelperBar();
      } else {
        window.addEventListener('DOMContentLoaded', mountHelperBar, { once: true });
      }

      window.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          window.QqLinkCaptcha.postMessage({ type: 'cancel' });
        }
      });
    })();
  `
}

function buildPageUrl(baseUrl: string, siteKey?: string, action?: string): string {
  const url = new URL(baseUrl)
  if (siteKey && !url.searchParams.has('sitekey')) {
    url.searchParams.set('sitekey', siteKey)
  }
  if (action && !url.searchParams.has('action')) {
    url.searchParams.set('action', action)
  }
  return url.toString()
}

let activeCaptchaWindow: BrowserWindow | null = null

/**
 * 弹出 Cloudflare Turnstile 人机验证窗口，完成验证后返回一次性 captchaToken。
 * - 优先使用后端返回或设置中配置的 pageUrl（自有 HTTPS 承载页）
 * - 其次使用 siteKey 内联渲染 Turnstile widget
 * - 自动复用应用内的代理配置以连通 challenges.cloudflare.com
 */
/**
 * 从后端自动拉取 Turnstile siteKey（对齐原生 CaptchaConfig.kt）：
 * 1. POST {apiBaseUrl}/captcha/config
 * 2. GET {walletUrl}/v1/common/getConfig -> ResData.captcha.siteKey
 */
async function fetchRemoteTurnstileSiteKey(): Promise<string> {
  const cfg = loadConfig()
  const apiBase = (cfg.apiBaseUrl || '').replace(/\/+$/, '')
  if (apiBase) {
    try {
      const resp = await fetch(`${apiBase}/captcha/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      })
      const json = (await resp.json().catch(() => null)) as Record<string, any> | null
      const data = json?.data ?? json?.ResData ?? json
      const key = typeof data?.siteKey === 'string' ? data.siteKey.trim() : ''
      if (key) {
        console.log(`[Turnstile] 已从 /captcha/config 自动获取 siteKey (len=${key.length})`)
        return key
      }
    } catch (err) {
      console.warn('[Turnstile] 拉取 /captcha/config 失败:', err instanceof Error ? err.message : err)
    }
  }

  const walletBase = (cfg.walletUrl || '').replace(/\/+$/, '')
  if (walletBase) {
    try {
      const resp = await fetch(`${walletBase}/v1/common/getConfig`, { method: 'GET' })
      const json = (await resp.json().catch(() => null)) as Record<string, any> | null
      const resData =
        typeof json?.ResData === 'string' && json.ResData
          ? JSON.parse(json.ResData)
          : json?.ResData ?? json?.data ?? json
      const key = typeof resData?.captcha?.siteKey === 'string' ? resData.captcha.siteKey.trim() : ''
      if (key) {
        console.log(`[Turnstile] 已从 getConfig.captcha 自动获取 siteKey (len=${key.length})`)
        return key
      }
    } catch (err) {
      console.warn('[Turnstile] 拉取 getConfig.captcha 失败:', err instanceof Error ? err.message : err)
    }
  }

  return ''
}

export async function openTurnstileDialog(
  parent: BrowserWindow | null,
  req: CaptchaRequirement
): Promise<TurnstileDialogResult> {
  const cfg = loadConfig()
  const envMode = cfg.envMode === 'local' ? (cfg.localBackend || 'test') : cfg.envMode
  const envPreset = ENV_PRESETS[envMode] || ENV_PRESETS.prod
  const envConfig = cfg.envDomains?.[envMode]
  let siteKey = (req.siteKey || '').trim()
  const pageUrl = (req.pageUrl || envConfig?.turnstilePageUrl || envPreset.turnstilePageUrl || cfg.turnstilePageUrl || '').trim()
  const action = (req.action || 'password_login').trim()
  const provider = (req.provider || 'turnstile').trim()

  if (!siteKey) {
    // Site Key 会随服务端 Turnstile 配置轮换；本地缓存只能作为接口不可用时的兜底。
    siteKey = await fetchRemoteTurnstileSiteKey()
  }
  if (!siteKey) {
    siteKey = (envConfig?.turnstileSiteKey || envPreset.turnstileSiteKey || cfg.turnstileSiteKey || '').trim()
  }

  if (!pageUrl && !siteKey) {
    return {
      success: false,
      errMsg:
        '服务端要求 Cloudflare Turnstile 人机验证，但未返回 siteKey 或承载页地址。请先在「设置 → 服务节点与代理」中填写 Turnstile 承载页 URL 或 Site Key。'
    }
  }

  // 若已有验证窗口，先关闭避免叠窗
  if (activeCaptchaWindow && !activeCaptchaWindow.isDestroyed()) {
    activeCaptchaWindow.close()
    activeCaptchaWindow = null
  }

  const partition = 'persist:qqlink-turnstile'
  const captchaSession = session.fromPartition(partition)
  if (cfg.proxy?.enabled && cfg.proxy?.url) {
    await captchaSession.setProxy({ proxyRules: cfg.proxy.url })
  } else {
    await captchaSession.setProxy({ mode: 'direct' })
  }

  return new Promise<TurnstileDialogResult>((resolve) => {
    let settled = false
    const finish = (result: TurnstileDialogResult) => {
      if (settled) return
      settled = true
      if (activeCaptchaWindow === win) activeCaptchaWindow = null
      if (!win.isDestroyed()) {
        win.close()
      }
      resolve(result)
    }

    const win = new BrowserWindow({
      width: 480,
      height: 500,
      // 不设置 parent：macOS 下 addChildWindow 会导致拖动子窗口时与父窗口联动重绘、明显掉帧。
      // 改用独立顶层窗口 + alwaysOnTop，主窗口关闭仍由下方 onParentClosed 负责联动关闭。
      alwaysOnTop: true,
      modal: false,
      closable: true,
      resizable: true,
      minimizable: true,
      maximizable: false,
      title: 'Cloudflare 人机验证',
      backgroundColor: '#f8fafc',
      autoHideMenuBar: true,
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true
      }
    })
    activeCaptchaWindow = win
    let externalTargetUrl = ''

    const onParentClosed = () => {
      if (!win.isDestroyed()) win.close()
    }
    if (parent && !parent.isDestroyed()) {
      parent.once('closed', onParentClosed)
    }

    const injectBridge = () => {
      if (!win.isDestroyed()) {
        void win.webContents.executeJavaScript(buildBridgeInjectScript()).catch(() => {})
      }
    }

    win.webContents.on('did-navigate', injectBridge)
    win.webContents.on('dom-ready', injectBridge)

    win.webContents.on('console-message', (_event, _level, message) => {
      if (!message.startsWith(CAPTCHA_CONSOLE_PREFIX)) return
      const jsonStr = message.slice(CAPTCHA_CONSOLE_PREFIX.length)
      try {
        const payload = JSON.parse(jsonStr) as {
          type?: string
          token?: string
          action?: string
          code?: string
        }
        if (payload.type === 'openExternal') {
          if (externalTargetUrl && /^https?:\/\//i.test(externalTargetUrl)) {
            void shell.openExternal(externalTargetUrl)
          }
        } else if (payload.type === 'cancel') {
          finish({ success: false, cancelled: true, errMsg: '已取消人机验证' })
        } else if (payload.type === 'success' && typeof payload.token === 'string' && payload.token.trim()) {
          finish({
            success: true,
            provider,
            token: payload.token.trim(),
            action: payload.action || action
          })
        } else if (payload.type === 'expired') {
          console.warn('[Turnstile] 验证 token 已过期，等待用户重新完成验证')
        } else if (payload.type === 'timeout') {
          console.warn('[Turnstile] 验证超时，等待用户重试')
        } else if (payload.type === 'error') {
          console.warn('[Turnstile] 验证组件报错:', payload.code || 'unknown')
        }
      } catch (e) {
        console.warn('[Turnstile] 解析验证消息失败:', e)
      }
    })

    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
      // 忽略页面切换时的取消加载
      if (errorCode === -3) return
      console.error('[Turnstile] 页面加载失败:', errorCode, errorDescription, validatedURL)
      finish({
        success: false,
        errMsg: `人机验证页面加载失败 (${errorCode}: ${errorDescription})`
      })
    })

    win.on('closed', () => {
      if (parent && !parent.isDestroyed()) {
        parent.removeListener('closed', onParentClosed)
      }
      if (activeCaptchaWindow === win) activeCaptchaWindow = null
      if (!settled) {
        settled = true
        resolve({ success: false, cancelled: true, errMsg: '已取消人机验证' })
      }
    })

    if (pageUrl) {
      try {
        const finalUrl = buildPageUrl(pageUrl, siteKey || undefined, action)
        externalTargetUrl = finalUrl
        console.log('[Turnstile] 打开承载页进行人机验证:', finalUrl)
        void win.loadURL(finalUrl)
      } catch (err) {
        finish({
          success: false,
          errMsg: `人机验证承载页 URL 无效: ${err instanceof Error ? err.message : String(err)}`
        })
      }
    } else {
      console.log('[Turnstile] 使用 siteKey 内联渲染人机验证窗口, action:', action)
      const html = buildInlineTurnstileHtml(siteKey, action, req.message)
      void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    }
  })
}

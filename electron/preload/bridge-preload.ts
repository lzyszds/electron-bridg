import { contextBridge, ipcRenderer } from 'electron'
import { installWebviewBridge } from '../../src/bridge/sdk'

/**
 * WebView preload：必须在 H5 任意脚本之前挂上桥。
 * 直接以原生 JS 函数挂载（不走 eval），避免页面 CSP 未开 'unsafe-eval' 时注入失败导致
 * H5 回落到 axios 并被 connect-src CSP 拦截。
 */
const flutterWebView = {
  postMessage: (message: string) => {
    ipcRenderer.sendToHost('bridge-message', message)
  }
}

try {
  const w = window as unknown as {
    FlutterWebView?: typeof flutterWebView
    __QQLINK_WEBVIEW__?: boolean
  }
  w.FlutterWebView = flutterWebView
  w.__QQLINK_WEBVIEW__ = true
  installWebviewBridge()
} catch (err) {
  console.warn('[bridge-preload] 主世界注入失败，尝试 contextBridge:', err)
}

try {
  if (typeof contextBridge?.exposeInMainWorld === 'function') {
    contextBridge.exposeInMainWorld('FlutterWebView', flutterWebView)
    contextBridge.exposeInMainWorld('__QQLINK_WEBVIEW__', true)
  }
} catch {
  // contextIsolation=no 时 expose 会失败，上面已直接写 window
}

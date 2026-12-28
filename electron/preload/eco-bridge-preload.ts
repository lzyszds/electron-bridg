import { contextBridge, ipcRenderer, webFrame } from 'electron'
import { ECO_SDK_SHIM_CODE, installEcoSdk } from '../../src/bridge/ecoSdk'

/**
 * 生态开放平台 SDK 专属 WebView preload：
 * 与旧版 bridge-preload.ts 完全隔离，不注入 FlutterWebView / WebViewJSBridge。
 * 在 H5 任意脚本执行前挂载 window.QQLinkEcoNative 与 window.qqlink / window.sdk。
 */
const ecoNative = {
  postMessage: (message: string) => {
    ipcRenderer.sendToHost('eco-bridge-message', message)
  }
}

try {
  const w = window as unknown as {
    QQLinkEcoNative?: typeof ecoNative
    __QQLINK_ECO_WEBVIEW__?: boolean
  }
  w.QQLinkEcoNative = ecoNative
  w.__QQLINK_ECO_WEBVIEW__ = true
} catch {
  // 忽略
}

try {
  if (typeof contextBridge?.exposeInMainWorld === 'function') {
    contextBridge.exposeInMainWorld('QQLinkEcoNative', ecoNative)
    contextBridge.exposeInMainWorld('__QQLINK_ECO_WEBVIEW__', true)
  }
} catch {
  // contextIsolation=no 时 expose 会失败，上面已直接写 window
}

// 必须通过 webFrame 直接注入到页面主世界（Main World），
// 否则无论 contextIsolation 开或关，preload 里的 window.qqlink 都可能与 H5 脚本不在同一世界，
// 导致 @lzy_szds/sdk 读取到的 window.qqlink.postMessage 为 undefined。
try {
  void webFrame.executeJavaScript(ECO_SDK_SHIM_CODE)
} catch (err) {
  console.warn('[eco-bridge-preload] webFrame 注入主世界失败，降级 installEcoSdk:', err)
  installEcoSdk()
}

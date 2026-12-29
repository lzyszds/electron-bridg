import { contextBridge, ipcRenderer, webFrame } from 'electron'
import { ECO_SDK_SHIM_CODE, installEcoSdk } from '../../src/bridge/ecoSdk'

const CONSOLE_HOOK_SCRIPT = `(function () {
  if (window.__QQLINK_CONSOLE_HOOKED__) return;
  window.__QQLINK_CONSOLE_HOOKED__ = true;
  var MAX_DEPTH = 6, MAX_KEYS = 80;
  function serializeValue(val, depth, seen) {
    if (val === null || val === undefined) return val;
    var t = typeof val;
    if (t === 'string' || t === 'number' || t === 'boolean') return val;
    if (t === 'bigint') return val.toString() + 'n';
    if (t === 'symbol') return String(val);
    if (t === 'function') return '[Function ' + (val.name || 'anonymous') + ']';
    if (val instanceof Date) return val.toISOString();
    if (val instanceof RegExp) return String(val);
    if (val instanceof Error) {
      var errObj = { name: val.name, message: val.message };
      if (val.stack) errObj.stack = val.stack;
      try {
        var extraKeys = Object.keys(val);
        for (var k = 0; k < extraKeys.length; k++) {
          var key = extraKeys[k];
          if (!(key in errObj)) errObj[key] = serializeValue(val[key], depth + 1, seen);
        }
      } catch (e) {}
      return errObj;
    }
    if (typeof Element !== 'undefined' && val instanceof Element) {
      return '<' + val.tagName.toLowerCase() + (val.id ? '#' + val.id : '') + '>';
    }
    if (depth >= MAX_DEPTH) return Array.isArray(val) ? '[Array(' + val.length + ')]' : '[Object]';
    if (seen.indexOf(val) !== -1) return '[Circular]';
    var nextSeen = seen.concat([val]);
    if (Array.isArray(val)) {
      var arr = [], len = Math.min(val.length, MAX_KEYS);
      for (var i = 0; i < len; i++) arr.push(serializeValue(val[i], depth + 1, nextSeen));
      if (val.length > MAX_KEYS) arr.push('... (' + (val.length - MAX_KEYS) + ' more)');
      return arr;
    }
    var out = {};
    try {
      var keys = Object.keys(val), klen = Math.min(keys.length, MAX_KEYS);
      for (var j = 0; j < klen; j++) {
        var prop = keys[j];
        try { out[prop] = serializeValue(val[prop], depth + 1, nextSeen); } catch (e) { out[prop] = '[Unreadable]'; }
      }
      if (keys.length > MAX_KEYS) out['...'] = '(' + (keys.length - MAX_KEYS) + ' more keys)';
    } catch (e) { return String(val); }
    return out;
  }
  function formatInline(arg) {
    if (typeof arg === 'string') return arg;
    if (arg === undefined) return 'undefined';
    if (arg === null) return 'null';
    if (typeof arg === 'number' || typeof arg === 'boolean') return String(arg);
    try { return JSON.stringify(arg); } catch (e) { return String(arg); }
  }
  var levels = ['debug', 'log', 'info', 'warn', 'error'];
  for (var i = 0; i < levels.length; i++) {
    (function (level) {
      var orig = console[level];
      if (typeof orig !== 'function') return;
      console[level] = function () {
        try {
          var rawArgs = Array.prototype.slice.call(arguments), serialized = [], parts = [], hasObject = false;
          var startIdx = 0;
          if (rawArgs.length > 0 && typeof rawArgs[0] === 'string' && rawArgs[0].indexOf('%c') !== -1) {
            var fmt = rawArgs[0];
            var styleCount = (fmt.match(/%c/g) || []).length;
            var cleanFmt = fmt.replace(/%c/g, '').trim();
            if (cleanFmt) {
              serialized.push(cleanFmt);
              parts.push(cleanFmt);
            }
            startIdx = Math.min(rawArgs.length, 1 + styleCount);
          }
          for (var a = startIdx; a < rawArgs.length; a++) {
            var item = rawArgs[a];
            if (item && typeof item === 'object') hasObject = true;
            var s = serializeValue(item, 0, []);
            serialized.push(s);
            parts.push(formatInline(s));
          }
          var sender = window.__QQLINK_CONSOLE_SEND__;
          if (typeof sender === 'function') {
            sender(JSON.stringify({ level: level, text: parts.join(' '), args: serialized, hasObject: hasObject }));
          }
        } catch (e) {}
        return orig.apply(console, arguments);
      };
    })(levels[i]);
  }
})();`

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

const sendConsoleLog = (payload: string) => {
  try {
    ipcRenderer.sendToHost('console-log', payload)
  } catch {
    // 忽略
  }
}
try {
  ;(window as unknown as { __QQLINK_CONSOLE_SEND__?: typeof sendConsoleLog }).__QQLINK_CONSOLE_SEND__ = sendConsoleLog
} catch {
  // 忽略
}
try {
  if (typeof contextBridge?.exposeInMainWorld === 'function') {
    contextBridge.exposeInMainWorld('__QQLINK_CONSOLE_SEND__', sendConsoleLog)
  }
} catch {
  // 忽略
}
try {
  void webFrame.executeJavaScript(CONSOLE_HOOK_SCRIPT)
} catch {
  // 忽略
}

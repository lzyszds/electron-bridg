/**
 * WebViewJSBridge SDK 源码
 *
 * 1:1 移植自 Flutter 端 js_bridge_controller.dart 中通过 runJavaScript 注入的 SDK，
 * 协议字段、编码方式、事件派发与 Flutter webview 保持一致，
 * 保证 H5 镜像在 Electron 中无需改动即可跑通桥接。
 *
 * 通过 <webview>.executeJavaScript() 注入到 H5 主世界。
 */
export const webviewBridgeSdk = `(function () {
  function JSBridge() {
    var _handlers = {};
    var _callbacks = {};
    var _promises = {};
    var _id = 0;
    var _debug = false;
    var _channel = ['flutter'];

    function _log() {
      if (_debug) {
        var args = Array.prototype.slice.call(arguments);
        console.log.apply(null, args);
      }
    }

    function _isIframeChannel() {
      return _channel.indexOf('iframe') > -1;
    }

    function _isFlutterChannel() {
      return _channel.indexOf('flutter') > -1;
    }

    function _isReactNativeChannel() {
      return _channel.indexOf('reactnative') > -1;
    }

    function _init(config) {
      if (config) {
        if (config.debug) {
          _debug = !!config.debug;
        }
        if (config.channel && Object.prototype.toString.apply(config.channel) === '[object Array]') {
          _channel = config.channel;
          if (_isIframeChannel()) {
            window.addEventListener('message', (event) => {
              window.eval(event.data);
            });
          }
        }
      }

      _registerHandler('#evalJavaScript#', function (data, success, fail) {
        try {
          success(Function('"use strict";return (' + data.toString() + ')')());
        } catch (error) {
          _log(error);
          fail(error.toString());
        }
      });
      _callHandler('#jsbridgeReady#', {
        data: true,
        success: function (data) {
          _log('[#jsbridgeReady#] success response: ' + data);
        },
        fail: function (err) {
          _log('[#jsbridgeReady#] fail response: ' + err);
        }
      });
    }

    function _registerHandler(handlerName, handler) {
      _handlers[handlerName] = handler;
    }

    function _unregisterHandler(handlerName) {
      if (!_handlers[handlerName]) {
        return;
      }
      delete _handlers[handlerName];
    }

    function _callHandler(handlerName, payload) {
      return _receiverCall(handlerName, payload);
    }

    function _onMessageReceived(messageString) {
      var decodeString = decodeURIComponent(messageString);
      var jsonData = JSON.parse(decodeString);
      _log('[WebViewJSBridge receiveMessage]: ', jsonData);
      var message = jsonData;

      if (message.type === 'request') {
        _senderCall(message);
      }
      if (message.type === 'response') {
        _receiverCallResponse(message);
      }
    }

    function _postMessage(jsonData) {
      _log('[WebViewJSBridge postMessage]: ', jsonData);
      var jsonString = JSON.stringify(jsonData);
      var encodeString = encodeURIComponent(jsonString);
      if (_isIframeChannel()) {
        if (self != top) {
          window.parent.postMessage(encodeString, '*');
        }
      }
      if (_isFlutterChannel()) {
        window.FlutterWebView && window.FlutterWebView.postMessage(encodeString);
      }
      if (_isReactNativeChannel()) {
        window.ReactNativeWebView && window.ReactNativeWebView.postMessage(encodeString);
      }
    }

    function _receiverCall(handlerName, payload) {
      if (!handlerName) {
        throw Error('WebViewJSBridge: handler name can not be null!!!');
      }

      var message = {
        id: _id++,
        type: 'request',
        resolved: false,
        rejected: false
      };
      message.action = handlerName;
      if (payload) {
        if (payload.data !== undefined) {
          message.data = payload.data;
        }

        if (payload.success) {
          if (!_callbacks[message.id]) {
            _callbacks[message.id] = {};
          }
          _callbacks[message.id].success = payload.success;
        }
        if (payload.fail) {
          if (!_callbacks[message.id]) {
            _callbacks[message.id] = {};
          }
          _callbacks[message.id].fail = payload.fail;
        }
      }

      _postMessage(message);

      if (!_callbacks[message.id]) {
        if (/native code/.test(Promise.toString()) && typeof Promise !== 'undefined') {
          return new Promise((resolve, reject) => _promises[message.id] = { resolve: resolve, reject: reject });
        }
      }
    }

    function _receiverCallResponse(message) {
      var id = message.id;
      var data = message.data;
      var isResolved = message.resolved;
      var isRejected = message.rejected;

      if (_callbacks[id]) {
        if (isResolved) {
          _callbacks[id].success && _callbacks[id].success(data);
        }
        if (isRejected) {
          _callbacks[id].fail && _callbacks[id].fail(data);
        }
        delete _callbacks[id];
      }
      if (_promises[id]) {
        if (isResolved) {
          _promises[id].resolve(data);
        }
        if (isRejected) {
          _promises[id].reject(data);
        }
        delete _promises[id];
      }
    }

    function _senderCall(message) {
      function _successResponse(data) {
        message = {
          action: message.action,
          data: data,
          id: message.id,
          type: 'response',
          resolved: true,
          rejected: false
        };
        _senderCallResponse(message);
      }

      function _failResponse(err) {
        message = {
          action: message.action,
          data: err,
          id: message.id,
          type: 'response',
          resolved: false,
          rejected: true
        };
        _senderCallResponse(message);
      }

      var handlerName = message.action;
      if (handlerName in _handlers) {
        var handler = _handlers[handlerName];
        var promise = handler(message.data, function (data) {
          _successResponse(data);
        }, function (err) {
          _failResponse(err);
        });
        if (Object.prototype.toString.call(promise) == '[object Promise]') {
          promise.then(function (data) {
            _successResponse(data);
          }).catch(function (err) {
            _failResponse(err.toString());
          });
        }
      } else {
        _failResponse('handler name -> ' + handlerName + " can't find!!!");
      }
    }

    function _senderCallResponse(message) {
      _postMessage(message);
    }

    return {
      init: _init,
      registerHandler: _registerHandler,
      unregisterHandler: _unregisterHandler,
      callHandler: _callHandler,
      onMessageReceived: function (messageString) {
        setTimeout(function () {
          _onMessageReceived(messageString);
        }, 0);
      }
    };
  }

  // 注意不能写成 if (window.WebViewJSBridge) { return; }
  // 线上 H5 的 index.html 里有 "var WebViewJSBridge;" 的占位声明，页面里已经存在同名变量，
  // 但这不等于桥已经建好。刷新时宿主再次注入会被这里直接忽略，H5 就永远拿不到 callHandler。
  // 判断标准改为「是不是我们建的那个实例」（有 onMessageReceived 方法）。
  if (window.WebViewJSBridge && typeof window.WebViewJSBridge.onMessageReceived === 'function') {
    return;
  }
  window.WebViewJSBridge = new JSBridge();

  setTimeout(() => {
    var doc = document;
    var readyEvent = doc.createEvent('Event');
    var jobs = window.WVJBCallbacks || [];
    readyEvent.initEvent('WebViewJSBridgeReady', true, false);
    readyEvent.bridge = WebViewJSBridge;
    delete window.WVJBCallbacks;
    for (var i = 0; i < jobs.length; i++) {
      var job = jobs[i];
      job(WebViewJSBridge);
    }
    doc.dispatchEvent(readyEvent);
  }, 0);
})();`

/**
 * H5 页面可能依赖的 ES 兼容 polyfill（还原 Flutter 端注入行为）
 */
export const webviewPolyfills = `(function () {
  if (typeof Object.hasOwn !== 'function') {
    Object.hasOwn = function (obj, prop) {
      return Object.prototype.hasOwnProperty.call(Object(obj), prop);
    };
  }

  if (typeof Array.prototype.at !== 'function') {
    Object.defineProperty(Array.prototype, 'at', {
      value: function (index) {
        var i = Number(index) || 0;
        if (i < 0) i += this.length;
        if (i < 0 || i >= this.length) return undefined;
        return this[i];
      },
      writable: true,
      enumerable: false,
      configurable: true
    });
  }

  if (typeof String.prototype.at !== 'function') {
    Object.defineProperty(String.prototype, 'at', {
      value: function (index) {
        var s = String(this);
        var i = Number(index) || 0;
        if (i < 0) i += s.length;
        if (i < 0 || i >= s.length) return undefined;
        return s.charAt(i);
      },
      writable: true,
      enumerable: false,
      configurable: true
    });
  }
})();`

/**
 * 直接在 preload 阶段挂载 WebViewJSBridge（不依赖 eval / new Function），
 * 即使页面存在严格 CSP (script-src 'self' 'unsafe-inline') 也能在 H5 任何脚本执行前就位。
 */
export function installWebviewBridge(): void {
  const w = window as any
  if (w.WebViewJSBridge && typeof w.WebViewJSBridge.onMessageReceived === 'function') {
    return
  }

  const _handlers: Record<string, (data: unknown, success: (d: unknown) => void, fail: (e: unknown) => void) => unknown> = {}
  const _callbacks: Record<number, { success?: (d: unknown) => void; fail?: (e: unknown) => void }> = {}
  const _promises: Record<number, { resolve: (d: unknown) => void; reject: (e: unknown) => void }> = {}
  let _id = 0
  let _debug = false
  let _channel = ['flutter']

  const _log = (...args: unknown[]) => {
    if (_debug) console.log(...args)
  }

  const _postMessage = (jsonData: unknown) => {
    _log('[WebViewJSBridge postMessage]: ', jsonData)
    const encodeString = encodeURIComponent(JSON.stringify(jsonData))
    if (_channel.includes('iframe') && self !== top) {
      window.parent.postMessage(encodeString, '*')
    }
    if (_channel.includes('flutter') && w.FlutterWebView?.postMessage) {
      w.FlutterWebView.postMessage(encodeString)
    }
    if (_channel.includes('reactnative') && w.ReactNativeWebView?.postMessage) {
      w.ReactNativeWebView.postMessage(encodeString)
    }
  }

  const _receiverCallResponse = (message: any) => {
    const { id, data, resolved, rejected } = message
    if (_callbacks[id]) {
      if (resolved) _callbacks[id].success?.(data)
      if (rejected) _callbacks[id].fail?.(data)
      delete _callbacks[id]
    }
    if (_promises[id]) {
      if (resolved) _promises[id].resolve(data)
      if (rejected) _promises[id].reject(data)
      delete _promises[id]
    }
  }

  const _senderCall = (message: any) => {
    const respond = (resolved: boolean, payload: unknown) => {
      _postMessage({
        action: message.action,
        data: payload,
        id: message.id,
        type: 'response',
        resolved,
        rejected: !resolved
      })
    }
    const handler = _handlers[message.action]
    if (!handler) {
      respond(false, `handler name -> ${message.action} can't find!!!`)
      return
    }
    try {
      const result = handler(
        message.data,
        (data) => respond(true, data),
        (err) => respond(false, err)
      )
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        ;(result as Promise<unknown>).then(
          (data) => respond(true, data),
          (err) => respond(false, String(err))
        )
      }
    } catch (err) {
      respond(false, String(err))
    }
  }

  const _callHandler = (handlerName: string, payload?: any) => {
    if (!handlerName) throw new Error('WebViewJSBridge: handler name can not be null!!!')
    const message: any = {
      id: _id++,
      type: 'request',
      action: handlerName,
      resolved: false,
      rejected: false
    }
    if (payload) {
      if (payload.data !== undefined) message.data = payload.data
      if (payload.success || payload.fail) {
        _callbacks[message.id] = { success: payload.success, fail: payload.fail }
      }
    }
    _postMessage(message)
    if (!_callbacks[message.id]) {
      return new Promise((resolve, reject) => {
        _promises[message.id] = { resolve, reject }
      })
    }
    return undefined
  }

  const _init = (config?: { debug?: boolean; channel?: string[] }) => {
    if (config?.debug) _debug = Boolean(config.debug)
    if (Array.isArray(config?.channel)) _channel = config.channel
    _handlers['#evalJavaScript#'] = (data, success, fail) => {
      try {
        // eslint-disable-next-line no-new-func
        success(Function('"use strict";return (' + String(data) + ')')())
      } catch (error) {
        _log(error)
        fail(String(error))
      }
    }
    _callHandler('#jsbridgeReady#', {
      data: true,
      success: (d: unknown) => _log('[#jsbridgeReady#] success response:', d),
      fail: (e: unknown) => _log('[#jsbridgeReady#] fail response:', e)
    })
  }

  const bridge = {
    init: _init,
    registerHandler: (name: string, handler: any) => {
      _handlers[name] = handler
    },
    unregisterHandler: (name: string) => {
      delete _handlers[name]
    },
    callHandler: _callHandler,
    onMessageReceived: (messageString: string) => {
      setTimeout(() => {
        try {
          const message = JSON.parse(decodeURIComponent(messageString))
          _log('[WebViewJSBridge receiveMessage]: ', message)
          if (message.type === 'request') _senderCall(message)
          if (message.type === 'response') _receiverCallResponse(message)
        } catch (err) {
          _log('[WebViewJSBridge parse error]: ', err)
        }
      }, 0)
    }
  }

  w.WebViewJSBridge = bridge

  setTimeout(() => {
    try {
      const readyEvent = document.createEvent('Event') as any
      readyEvent.initEvent('WebViewJSBridgeReady', true, false)
      readyEvent.bridge = bridge
      const jobs = Array.isArray(w.WVJBCallbacks) ? w.WVJBCallbacks : []
      delete w.WVJBCallbacks
      for (const job of jobs) {
        try {
          job(bridge)
        } catch {}
      }
      document.dispatchEvent(readyEvent)
    } catch {}
  }, 0)
}
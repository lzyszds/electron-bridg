/**
 * 生态开放平台 WebView SDK Shim（对齐原生 webview_eco_sdk_shim.js）
 *
 * 与旧版内部桥接（WebViewJSBridge / FlutterWebView）完全隔离：
 * - 通信通道：window.QQLinkEcoNative.postMessage(encodeURIComponent(JSON))
 * - 回调通道：window.__QQLinkEcoOnNativeMessage(encodeURIComponent(JSON))
 * - 对外门面：window.qqlink / window.sdk / window.QQLinkEcoSdk / window.QQLinkEcoBridge / window.callNative
 */

export const ECO_SDK_SHIM_CODE = `
(function () {
  var QQLINK_POSTMESSAGE_SHIM_VERSION = 5;
  var QQLINK_ECO_SDK_SHIM_VERSION = 5;

  function cloneJson(value) {
    try {
      return JSON.parse(JSON.stringify(value == null ? {} : value));
    } catch (e) {
      return value && typeof value === "object" ? value : {};
    }
  }

  function normalizeVibrateParams(params) {
    if (params == null) return {};
    if (typeof params === "number" && isFinite(params) && params >= 0) {
      return { duration: params };
    }
    if (typeof params === "string") {
      var t = params.trim().toLowerCase();
      if (t === "light" || t === "medium" || t === "heavy") return { type: t };
      return {};
    }
    if (typeof params === "object") return cloneJson(params);
    return {};
  }

  function bridgeError(err) {
    return err && err.code ? err : { code: "INTERNAL", message: String(err) };
  }

  function makeError(code, message) {
    return { code: code, message: message };
  }
  window.makeError = makeError;

  function callNative(action, data, options) {
    return new Promise(function (resolve, reject) {
      if (!action) {
        reject(makeError("INTERNAL", "action required"));
        return;
      }
      var message = {
        id: _id++,
        type: "request",
        action: action,
        data: data == null ? {} : data,
        resolved: false,
        rejected: false
      };
      _promises[message.id] = { resolve: resolve, reject: reject };
      if (options && typeof options === "object") {
        if (typeof options.success === "function" || typeof options.fail === "function") {
          _callbacks[message.id] = { success: options.success, fail: options.fail };
        }
      }
      var tries = 0;
      function trySend() {
        var encodeString = encodeURIComponent(JSON.stringify(message));
        if (window.QQLinkEcoNative && typeof window.QQLinkEcoNative.postMessage === "function") {
          window.QQLinkEcoNative.postMessage(encodeString);
          return true;
        }
        return false;
      }
      if (trySend()) return;
      var timer = setInterval(function () {
        tries += 1;
        if (trySend()) {
          clearInterval(timer);
          return;
        }
        if (tries >= 40) {
          clearInterval(timer);
          if (_promises[message.id] && !_promises[message.id].done) {
            _promises[message.id].done = true;
            _promises[message.id].reject(makeError("INTERNAL", "QQLinkEcoNative unavailable"));
            delete _promises[message.id];
          }
        }
      }, 50);
    });
  }

  function withSdkOptions(promise, options) {
    return promise.then(
      function (d) {
        if (options && typeof options.success === "function") {
          try { options.success(d); } catch (e1) {}
        }
        return d;
      },
      function (e) {
        var err = bridgeError(e);
        if (options && typeof options.fail === "function") {
          try { options.fail(err); } catch (e2) {}
        }
        return Promise.reject(err);
      }
    );
  }

  // ---------- 1. window.qqlink.postMessage（@lzy_szds/sdk 协议） ----------
  window.qqlink = window.qqlink || {};
  if (!window.__QQLinkQqlinkPending) window.__QQLinkQqlinkPending = [];
  var qqlinkPending = window.__QQLinkQqlinkPending;

  function hasRealQqlinkOnMessage() {
    return (
      window.qqlink &&
      typeof window.qqlink._onMessage === "function" &&
      !window.qqlink._onMessage.__QQLinkEcoWrapper
    );
  }

  function deliverQqlink(id, method, error, result) {
    var msg = JSON.stringify({ id: id, method: method, error: error, result: result });
    var hasReal = hasRealQqlinkOnMessage();
    try {
      console.log("[EcoOpenSdk] <- deliverQqlink", method, "id=" + id, "hasReal=" + hasReal, error ? "ERR=" + JSON.stringify(error) : "OK");
    } catch (e) {}
    if (hasReal) {
      window.qqlink._onMessage(msg);
    } else {
      qqlinkPending.push(msg);
    }
  }

  if (!window.__QQLinkQqlinkDrainTimer) {
    window.__QQLinkQqlinkDrainTimer = setInterval(function () {
      if (!hasRealQqlinkOnMessage()) return;
      while (qqlinkPending.length) {
        window.qqlink._onMessage(qqlinkPending.shift());
      }
    }, 50);
  }

  if (
    window.__QQLinkQqlinkShimVersion !== QQLINK_POSTMESSAGE_SHIM_VERSION ||
    typeof window.qqlink.postMessage !== "function" ||
    !window.qqlink.postMessage.__QQLinkNativeBridge
  ) {
    window.__QQLinkQqlinkBootstrap = true;
    window.__QQLinkQqlinkShimVersion = QQLINK_POSTMESSAGE_SHIM_VERSION;

    function settlePostMessage(reqId, method, promise, mapResult) {
      promise
        .then(function (data) {
          deliverQqlink(reqId, method, null, mapResult ? mapResult(data) : data);
        })
        .catch(function (err) {
          deliverQqlink(reqId, method, bridgeError(err), null);
        });
    }

    var extractCode = function (data) {
      var code =
        data && data.code != null
          ? data.code
          : data && data.data && data.data.code != null
            ? data.data.code
            : "";
      return { code: code };
    };

    var QQLINK_METHODS = {
      getauth: { action: "getAuth", buildPayload: function () { return {}; }, mapResult: extractCode },
      login: { action: "login", buildPayload: function () { return {}; }, mapResult: extractCode },
      getpayment: {
        action: "getPayment",
        buildPayload: function (params) {
          var payPayload = cloneJson(params);
          if (payPayload.orderInfo != null && typeof payPayload.orderInfo === "object") {
            try { payPayload.orderInfo = JSON.stringify(payPayload.orderInfo); } catch (e2) {}
          }
          return payPayload;
        }
      },
      choosepaymentmethod: {
        action: "choosePaymentMethod",
        buildPayload: function (params) { return cloneJson(params); }
      },
      getappinfo: {
        action: "getAppInfo",
        custom: function (params, reqId, method) {
          var timeoutMs = 60000;
          if (params && typeof params.timeout === "number" && params.timeout > 0 && isFinite(params.timeout)) {
            timeoutMs = params.timeout;
          }
          var settled = false;
          var timeoutTimer = setTimeout(function () {
            if (settled) return;
            settled = true;
            deliverQqlink(reqId, method, { code: "TIMEOUT", message: "getAppInfo timeout" }, null);
          }, timeoutMs);
          callNative("getAppInfo", {}, {})
            .then(function (data) {
              if (settled) return;
              settled = true;
              clearTimeout(timeoutTimer);
              var info = data && typeof data === "object" ? data : {};
              if (typeof info.safeArea !== "string" || info.safeArea === "") info.safeArea = "0px";
              if (typeof info.language !== "string") info.language = "";
              if (typeof info.locale !== "string") info.locale = "";
              deliverQqlink(reqId, method, null, info);
            })
            .catch(function (err) {
              if (settled) return;
              settled = true;
              clearTimeout(timeoutTimer);
              deliverQqlink(reqId, method, bridgeError(err), null);
            });
        }
      },
      share: { action: "share", buildPayload: function (p) { return cloneJson(p); } },
      tochat: {
        action: "toChat",
        buildPayload: function (p) { return typeof p === "string" ? { userID: p } : cloneJson(p); }
      },
      vibrate: {
        action: "vibrate",
        buildPayload: normalizeVibrateParams,
        mapResult: function () { return { ok: true }; }
      },
      setscreenshotguard: {
        action: "setScreenshotGuard",
        buildPayload: function (p) {
          var body = cloneJson(p);
          if (body.enable == null && body.enabled != null) body.enable = body.enabled;
          return body;
        },
        mapResult: function (data) { return { enabled: !!(data && data.enabled) }; }
      },
      openesim: { action: "openEsim", buildPayload: function () { return {}; } },
      tosystemscan: { action: "toSystemScan", buildPayload: function () { return {}; } },
      openurl: {
        action: "openUrl",
        buildPayload: function (p) { return typeof p === "string" ? { url: p } : cloneJson(p); },
        mapResult: function (data) { return data === true || data === "true" ? true : data; }
      },
      navigatetominiapp: {
        action: "navigateToMiniApp",
        buildPayload: function (p) { return p && typeof p === "object" ? cloneJson(p) : {}; }
      },
      getlaunchoptions: { action: "getLaunchOptions", buildPayload: function () { return {}; } },
      getuserinfo: { action: "getUserInfo", buildPayload: function () { return {}; } },
      openapppage: {
        action: "openAppPage",
        buildPayload: function (p) { return p && typeof p === "object" ? cloneJson(p) : {}; }
      },
      postnotification: {
        action: "postNotification",
        buildPayload: function (p) { return p && typeof p === "object" ? cloneJson(p) : {}; }
      },
      back: { action: "back", buildPayload: function () { return {}; } },
      close: { action: "close", buildPayload: function () { return {}; } },
      minimize: {
        action: "minimize",
        buildPayload: function () { return {}; },
        mapResult: function (data) {
          if (data && typeof data === "object" && data.status) return data;
          return { status: "minimized" };
        }
      },
      setbackgesturelock: {
        action: "setBackGestureLock",
        buildPayload: function (p) {
          if (typeof p === "boolean") return { enable: p };
          return p && typeof p === "object" ? cloneJson(p) : { enable: true };
        }
      }
    };

    window.qqlink.postMessage = function (jsonStr) {
      var req;
      try {
        req = typeof jsonStr === "string" ? JSON.parse(jsonStr) : jsonStr;
      } catch (e) {
        return;
      }
      if (!req || !req.method) return;
      var reqId = req.id;
      var method = req.method;
      var params = req.params || {};
      try {
        console.log("[EcoOpenSdk] -> postMessage", method, "id=" + reqId);
      } catch (e) {}
      var key = String(method || "").toLowerCase();
      var conf = QQLINK_METHODS[key];
      if (!conf) {
        deliverQqlink(
          reqId,
          method,
          { code: "APP_UNAVAILABLE", message: "当前调试宿主未实现该方法：" + method },
          null
        );
        return;
      }
      if (typeof conf.custom === "function") {
        conf.custom(params, reqId, method);
        return;
      }
      var payload = conf.buildPayload ? conf.buildPayload(params) : {};
      settlePostMessage(reqId, method, callNative(conf.action, payload, {}), conf.mapResult);
    };
    window.qqlink.postMessage.__QQLinkNativeBridge = true;
  }

  // ---------- 2. 生态 SDK 消息分发与便捷 API ----------
  if (window.__QQLinkEcoSdkShimVersion === QQLINK_ECO_SDK_SHIM_VERSION) {
    return;
  }
  window.__QQLinkEcoSdkShim = true;
  window.__QQLinkEcoSdkShimVersion = QQLINK_ECO_SDK_SHIM_VERSION;

  var _id = 0;
  var _callbacks = {};
  var _promises = {};
  var messageListeners = [];
  window.messageListeners = messageListeners;

  function decodeMessage(messageString) {
    return JSON.parse(decodeURIComponent(messageString));
  }

  function settleResponse(message) {
    if (!message || message.type !== "response") return;
    var id = message.id;
    if (typeof id !== "number" || !isFinite(id)) return;
    var isResolved = message.resolved === true;
    var isRejected = message.rejected === true;
    if (isResolved === isRejected) return;
    var data = message.data;
    if (_callbacks[id]) {
      if (_callbacks[id].done) return;
      _callbacks[id].done = true;
      if (isResolved) {
        _callbacks[id].success && _callbacks[id].success(data);
      } else {
        _callbacks[id].fail && _callbacks[id].fail(data);
      }
      delete _callbacks[id];
    }
    if (_promises[id]) {
      if (_promises[id].done) return;
      _promises[id].done = true;
      if (isResolved) {
        _promises[id].resolve(data);
      } else {
        _promises[id].reject(data);
      }
      delete _promises[id];
    }
  }

  var eventListeners = window.__QQLinkEcoEventListeners || {};
  window.__QQLinkEcoEventListeners = eventListeners;

  function normalizeEventName(name) {
    var n = typeof name === "string" ? name.trim() : "";
    if (n === "payCancel" || n === "onPayCancel") return "onPayCancel";
    if (n === "notificationClick" || n === "onNotificationClick") return "onNotificationClick";
    if (n === "minimize" || n === "onMinimize") return "onMinimize";
    if (n === "restore" || n === "onRestore") return "onRestore";
    return n;
  }

  function onEvent(name, cb) {
    var key = normalizeEventName(name);
    if (!key || typeof cb !== "function") return function () {};
    if (!eventListeners[key]) eventListeners[key] = [];
    eventListeners[key].push(cb);
    return function off() {
      var list = eventListeners[key];
      if (!list) return;
      for (var i = 0; i < list.length; i++) {
        if (list[i] === cb) {
          list.splice(i, 1);
          break;
        }
      }
    };
  }

  function dispatchEcoEvent(message) {
    if (!message || typeof message !== "object") return;
    var method = typeof message.method === "string" ? message.method : "";
    var key = normalizeEventName(method);
    if (!key) return;
    var list = eventListeners[key];
    if (!list || !list.length) return;
    var payload = message.result != null ? message.result : message;
    for (var i = 0; i < list.length; i++) {
      try { list[i](payload); } catch (e) {}
    }
  }

  function handleMessage(raw) {
    var message = raw;
    if (typeof raw === "string") {
      try { message = decodeMessage(raw); } catch (e) { return; }
    }
    if (message && message.type === "response") settleResponse(message);
    for (var i = 0; i < messageListeners.length; i++) {
      try { messageListeners[i](message); } catch (e) {}
    }
    dispatchEcoEvent(message);
  }

  window.handleMessage = handleMessage;
  window.callNative = callNative;
  window.__QQLinkEcoOnNativeMessage = function (messageString) {
    setTimeout(function () {
      try { handleMessage(messageString); } catch (e) {}
    }, 0);
  };

  var _prevQqlinkOnMessage = window.qqlink._onMessage;
  var _ecoOnMessageWrapper = function (raw) {
    if (typeof _prevQqlinkOnMessage === "function") {
      try { _prevQqlinkOnMessage(raw); } catch (e0) {}
    }
    try {
      var msg = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (msg && msg.method && (msg.id == null || msg.id === "")) {
        dispatchEcoEvent(msg);
      }
    } catch (e1) {}
  };
  _ecoOnMessageWrapper.__QQLinkEcoWrapper = true;
  window.qqlink._onMessage = _ecoOnMessageWrapper;

  function normalizeAppInfo(data) {
    var info = data && typeof data === "object" ? data : {};
    if (typeof info.safeArea !== "string" || info.safeArea === "") info.safeArea = "0px";
    if (typeof info.language !== "string") info.language = "";
    if (typeof info.locale !== "string") info.locale = "";
    return info;
  }

  function getAppInfo(options) {
    var timeout = options && typeof options.timeout === "number" && options.timeout > 0 ? options.timeout : 60000;
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        reject(makeError("TIMEOUT", "getAppInfo timeout"));
      }, timeout);
      callNative("getAppInfo", {}, options).then(
        function (data) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(normalizeAppInfo(data));
        },
        function (err) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  function vibrate(params, options) {
    return callNative("vibrate", normalizeVibrateParams(params), options);
  }

  function setScreenshotGuard(enableOrParams, options) {
    var body =
      typeof enableOrParams === "boolean"
        ? { enable: enableOrParams }
        : enableOrParams && typeof enableOrParams === "object"
          ? cloneJson(enableOrParams)
          : { enable: !!enableOrParams };
    if (body.enable == null && body.enabled != null) body.enable = body.enabled;
    return callNative("setScreenshotGuard", body, options);
  }

  function setBackGestureLock(enableOrParams, options) {
    var body =
      typeof enableOrParams === "boolean"
        ? { enable: enableOrParams }
        : enableOrParams && typeof enableOrParams === "object"
          ? cloneJson(enableOrParams)
          : { enable: !!enableOrParams };
    if (body.enable == null && body.enabled != null) body.enable = body.enabled;
    if (body.enable == null && body.lock != null) body.enable = body.lock;
    return callNative("setBackGestureLock", body, options);
  }

  function openEsim(options) { return callNative("openEsim", {}, options); }
  function toSystemScan(options) { return callNative("toSystemScan", {}, options); }
  function openUrl(params, options) {
    var body = typeof params === "string" ? { url: params } : params && typeof params === "object" ? cloneJson(params) : {};
    return callNative("openUrl", body, options);
  }
  function choosePaymentMethod(params, options) {
    return callNative("choosePaymentMethod", params && typeof params === "object" ? cloneJson(params) : {}, options);
  }
  function navigateToMiniApp(params, options) {
    return callNative("navigateToMiniApp", params && typeof params === "object" ? cloneJson(params) : {}, options);
  }
  function getLaunchOptions(options) { return callNative("getLaunchOptions", {}, options); }
  function getUserInfo(options) { return callNative("getUserInfo", {}, options); }
  function openAppPage(params, options) {
    return callNative("openAppPage", params && typeof params === "object" ? cloneJson(params) : {}, options);
  }
  function postNotification(params, options) {
    return callNative("postNotification", params && typeof params === "object" ? cloneJson(params) : {}, options);
  }
  function minimize(options) {
    return withSdkOptions(
      callNative("minimize", {}, {}).then(function (data) {
        if (data && typeof data === "object" && data.status) return data;
        return { status: "minimized" };
      }),
      options
    );
  }
  function closeMiniApp(options) { return withSdkOptions(callNative("close", {}, {}), options); }
  function onPayCancel(cb) { return onEvent("onPayCancel", cb); }
  function onMinimize(cb) { return onEvent("onMinimize", cb); }
  function onRestore(cb) { return onEvent("onRestore", cb); }
  function onNotificationClick(cb) { return onEvent("onNotificationClick", cb); }

  function nativePostMessage(msg) {
    if (window.QQLinkEcoNative && typeof window.QQLinkEcoNative.postMessage === "function") {
      if (typeof msg === "string") {
        window.QQLinkEcoNative.postMessage(msg);
      } else {
        window.QQLinkEcoNative.postMessage(encodeURIComponent(JSON.stringify(msg)));
      }
    }
  }
  window.nativePostMessage = nativePostMessage;

  window.qqlink.getAppInfo = getAppInfo;
  window.qqlink.vibrate = vibrate;
  window.qqlink.setScreenshotGuard = setScreenshotGuard;
  window.qqlink.setBackGestureLock = setBackGestureLock;
  window.qqlink.openEsim = openEsim;
  window.qqlink.toSystemScan = toSystemScan;
  window.qqlink.openUrl = openUrl;
  window.qqlink.choosePaymentMethod = choosePaymentMethod;
  window.qqlink.navigateToMiniApp = navigateToMiniApp;
  window.qqlink.getLaunchOptions = getLaunchOptions;
  window.qqlink.getUserInfo = getUserInfo;
  window.qqlink.openAppPage = openAppPage;
  window.qqlink.postNotification = postNotification;
  window.qqlink.on = onEvent;
  window.qqlink.onPayCancel = onPayCancel;
  window.qqlink.onNotificationClick = onNotificationClick;
  window.qqlink.minimize = minimize;
  window.qqlink.close = closeMiniApp;
  window.qqlink.onMinimize = onMinimize;
  window.qqlink.onRestore = onRestore;

  var sdk = {
    getAuth: function (options) { return callNative("getAuth", {}, options); },
    login: function (options) { return callNative("login", {}, options); },
    getPayment: function (orderInfo, options) {
      var payload = {};
      if (orderInfo && typeof orderInfo === "object") {
        payload = Object.assign({}, orderInfo);
        if (payload.isVerifyMode === true) {
          delete payload.orderInfo;
          return callNative("getPayment", payload, options);
        }
        if (payload.orderInfo != null && typeof payload.orderInfo === "object") {
          payload.orderInfo = JSON.stringify(payload.orderInfo);
        } else if (payload.orderInfo == null) {
          payload.orderInfo = JSON.stringify(orderInfo);
        }
      } else if (typeof orderInfo === "string") {
        payload.orderInfo = orderInfo;
      } else {
        return Promise.reject(makeError("INTERNAL", "orderInfo must be a string or object"));
      }
      return callNative("getPayment", payload, options);
    },
    share: function (params, options) { return callNative("share", params && typeof params === "object" ? params : {}, options); },
    getAppInfo: getAppInfo,
    vibrate: vibrate,
    setScreenshotGuard: setScreenshotGuard,
    setBackGestureLock: setBackGestureLock,
    openEsim: openEsim,
    toSystemScan: toSystemScan,
    openUrl: openUrl,
    choosePaymentMethod: choosePaymentMethod,
    navigateToMiniApp: navigateToMiniApp,
    getLaunchOptions: getLaunchOptions,
    getUserInfo: getUserInfo,
    openAppPage: openAppPage,
    postNotification: postNotification,
    on: onEvent,
    onPayCancel: onPayCancel,
    onNotificationClick: onNotificationClick,
    toChat: function (params, options) {
      var body = typeof params === "string" ? { userID: params } : params && typeof params === "object" ? params : {};
      return callNative("toChat", body, options);
    },
    back: function (options) { return callNative("back", {}, options); },
    close: closeMiniApp,
    minimize: function (params, options) {
      var opts = options;
      if (!opts && params && (typeof params.success === "function" || typeof params.fail === "function")) {
        opts = params;
      }
      return minimize(opts);
    },
    onMinimize: onMinimize,
    onRestore: onRestore,
    onMessage: function (cb) { if (typeof cb === "function") messageListeners.push(cb); },
    postMessage: nativePostMessage,
    _onMessage: handleMessage
  };

  window.sdk = sdk;
  window.QQLinkEcoSdk = sdk;
  window.QQLinkEcoBridge = sdk;

  try {
    console.log("[EcoOpenSdk] isolated shim ready (window.qqlink + window.sdk + QQLinkEcoNative)");
  } catch (e) {}
})();
`

/** 在 preload 或 dom-ready 阶段执行 Eco SDK shim 安装 */
export function installEcoSdk(): void {
  try {
    // eslint-disable-next-line no-new-func
    new Function(ECO_SDK_SHIM_CODE)()
  } catch (err) {
    console.warn('[EcoOpenSdk] shim install failed:', err)
  }
}

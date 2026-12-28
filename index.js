import { app, BrowserWindow, globalShortcut, session, ipcMain, shell, dialog, webContents } from "electron";
import { join } from "node:path";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import Store from "electron-store";
import { writeFile } from "node:fs/promises";
import { v4 } from "uuid";
import "node:https";
import axios from "axios";
import { createHash, publicEncrypt, constants, randomBytes, createCipheriv, createHmac } from "node:crypto";
import pkg from "node-machine-id";
import { HttpsProxyAgent } from "https-proxy-agent";
import __cjs_mod__ from "node:module";
const __filename = import.meta.filename;
const __dirname = import.meta.dirname;
const require2 = __cjs_mod__.createRequire(import.meta.url);
const STORE_CHANNELS = {
  GET: "electron-store:get",
  SET: "electron-store:set",
  DELETE: "electron-store:delete",
  CLEAR: "electron-store:clear",
  CHANGE: "electron-store:change"
};
const BRIDGE_CHANNELS = {
  GET_PRELOAD_PATH: "bridge:get-preload-path",
  OPEN_EXTERNAL: "bridge:open-external",
  HTTP_REQUEST: "bridge:http-request",
  SELECT_FILE: "bridge:select-file",
  /** 选中本地文件后走「三步走」S3 预签名直传，返回可访问的图片 URL */
  UPLOAD_FILE: "bridge:upload-file",
  SAVE_IMAGE: "bridge:save-image",
  GET_NODE_CONFIG: "bridge:get-node-config",
  /** H5 登录后没有钱包 token：刷新钱包会话并返回给 H5 内存态凭据 */
  WALLET_SESSION_REFRESH: "bridge:wallet-session-refresh",
  WALLET_WS: "bridge:wallet-ws",
  WALLET_WS_MESSAGE: "bridge:wallet-ws-message"
};
const ENV_PRESETS = {
  prod: {
    mode: "prod",
    label: "正式环境 (main)",
    tag: "PROD",
    h5BaseUrl: "https://module.qqlink.live",
    walletUrl: "https://api.qqlink.live",
    apiBaseUrl: "https://chat.qqlink.live/chat",
    nodeConfigUrl: "https://qqlink.obs.ap-southeast-3.myhuaweicloud.com/configQQLink.txt",
    nodeConfigContent: "qqlink.live,qqlink.live\nqqlink.xin,qqlink.xin"
  },
  test: {
    mode: "test",
    label: "测试环境 (test)",
    tag: "TEST",
    h5BaseUrl: "https://module.vmorw.com",
    walletUrl: "https://api.vmorw.com",
    apiBaseUrl: "https://chat.vmorw.com/chat",
    nodeConfigUrl: "https://qqlink.obs.ap-southeast-3.myhuaweicloud.com/configQQLinkTest.txt",
    nodeConfigContent: "vmorw.com,vmorw.com"
  },
  local: {
    mode: "local",
    // 本地开发：H5 起在 8888，接口仍走测试环境（本地一般不提供钱包/Chat 服务）
    label: "本地开发 (local)",
    tag: "LOCAL",
    h5BaseUrl: "http://localhost:8888",
    walletUrl: "https://api.vmorw.com",
    apiBaseUrl: "https://chat.vmorw.com/chat",
    nodeConfigUrl: "https://qqlink.obs.ap-southeast-3.myhuaweicloud.com/configQQLinkTest.txt",
    nodeConfigContent: "vmorw.com,vmorw.com"
  }
};
const DEFAULT_CONFIG = {
  envMode: "prod",
  h5BaseUrl: "https://module.qqlink.live",
  webviewUrl: "https://module.qqlink.live/zh-hans/financial/usStocks?safeArea=50&vconsole=yes",
  lastModuleId: "financial-usStocks",
  locale: "zh-hans",
  withDebugParams: true,
  apiBaseUrl: "https://chat.qqlink.live/chat",
  walletUrl: "https://api.qqlink.live",
  usStockWsUrl: "wss://ws.keepbit.com/v2/ws/public",
  usStockWsApiKey: "kbappSys",
  proxy: {
    enabled: true,
    url: "http://127.0.0.1:7890"
  }
};
let configPath = "";
let cached$1 = null;
function getPath() {
  if (!configPath) {
    configPath = join(app.getPath("userData"), "app-config.json");
  }
  return configPath;
}
function migrateLegacyH5Host(value) {
  return value.replace(/module\.qqlink\.info/gi, "module.qqlink.live");
}
function merge(base, patch) {
  const envMode = patch.envMode ?? base.envMode ?? "prod";
  const preset = ENV_PRESETS[envMode] || ENV_PRESETS.prod;
  const isModeChanged = patch.envMode && patch.envMode !== base.envMode;
  const defaultH5Base = isModeChanged ? preset.h5BaseUrl : base.h5BaseUrl ?? preset.h5BaseUrl;
  const defaultWallet = isModeChanged ? preset.walletUrl : base.walletUrl ?? preset.walletUrl;
  const defaultApi = isModeChanged ? preset.apiBaseUrl : base.apiBaseUrl ?? preset.apiBaseUrl;
  const h5BaseUrl = migrateLegacyH5Host(patch.h5BaseUrl ?? defaultH5Base);
  const webviewUrl = migrateLegacyH5Host(patch.webviewUrl ?? base.webviewUrl);
  return {
    envMode,
    localBackend: patch.localBackend ?? base.localBackend ?? "test",
    h5BaseUrl,
    webviewUrl,
    lastModuleId: patch.lastModuleId ?? base.lastModuleId ?? "financial-usStocks",
    locale: patch.locale ?? base.locale ?? "zh-hans",
    withDebugParams: patch.withDebugParams ?? base.withDebugParams ?? true,
    apiBaseUrl: patch.apiBaseUrl ?? defaultApi,
    walletUrl: patch.walletUrl ?? defaultWallet,
    usStockWsUrl: patch.usStockWsUrl ?? base.usStockWsUrl ?? DEFAULT_CONFIG.usStockWsUrl,
    usStockWsApiKey: patch.usStockWsApiKey ?? base.usStockWsApiKey ?? DEFAULT_CONFIG.usStockWsApiKey,
    proxy: { ...base.proxy, ...patch.proxy }
  };
}
function loadConfig() {
  if (cached$1) return cached$1;
  try {
    if (existsSync(getPath())) {
      const raw = JSON.parse(readFileSync(getPath(), "utf-8"));
      cached$1 = merge(DEFAULT_CONFIG, raw);
      if (cached$1.h5BaseUrl !== raw.h5BaseUrl || cached$1.webviewUrl !== raw.webviewUrl) {
        try {
          writeFileSync(getPath(), JSON.stringify(cached$1, null, 2));
        } catch {
        }
      }
    } else {
      cached$1 = { ...DEFAULT_CONFIG };
    }
  } catch (e) {
    console.error("[Config] 读取失败，使用默认配置:", e);
    cached$1 = { ...DEFAULT_CONFIG };
  }
  return cached$1;
}
function saveConfig(patch) {
  cached$1 = merge(loadConfig(), patch);
  try {
    writeFileSync(getPath(), JSON.stringify(cached$1, null, 2), "utf-8");
  } catch (e) {
    console.error("[Config] 保存失败:", e);
  }
  return cached$1;
}
function getProxyAgent() {
  const { proxy } = loadConfig();
  if (!proxy?.enabled || !proxy.url) return void 0;
  return new HttpsProxyAgent(proxy.url);
}
const ERR_NEED_SECURITY_VERIFY = 20016;
const VERIFY_TYPE_EMAIL = "1";
const DEFAULT_VERIFY_TYPES = [VERIFY_TYPE_EMAIL];
function extractVerifiys(text) {
  const m = text.match(/["']?verifiys["']?\s*[:=]\s*(\[[^\]]*\]|["'][^"']*["']|\d[\d,\s|]*)/i);
  if (!m) return [];
  const types = m[1].match(/\d+/g) ?? [];
  return Array.from(new Set(types));
}
function extractEmail(text) {
  const m = text.match(/["']?email["']?\s*[:=]\s*["']?([^\s,;&"'}\]]+@[^\s,;&"'}\]]+)/i);
  return m?.[1] ?? "";
}
function parseVerifyRequirement(errDlt, fallbackEmail = "") {
  if (!errDlt) return null;
  const verifiys = extractVerifiys(errDlt);
  if (verifiys.length === 0) return null;
  return { verifiys, email: extractEmail(errDlt) || fallbackEmail };
}
const { machineIdSync } = pkg;
let cachedMachineId = "";
function toNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : void 0;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return void 0;
}
function buildPhoneDeviceId(identifier) {
  const bytes = Buffer.from(identifier, "utf8");
  let hash1 = 0;
  let hash2 = 0;
  for (const byte of bytes) {
    hash1 = hash1 * 31 + byte & 4294967295;
    hash2 = hash2 * 37 + byte & 4294967295;
  }
  const hashedId1 = (hash1 >>> 0).toString(16).padStart(8, "0");
  const hashedId2 = (hash2 >>> 0).toString(16).padStart(8, "0");
  const finalDeviceId = `phone_${hashedId1}_${hashedId2}`;
  return finalDeviceId.length > 32 ? finalDeviceId.substring(0, 32) : finalDeviceId;
}
function getMachineId() {
  if (!cachedMachineId) {
    try {
      cachedMachineId = buildPhoneDeviceId(`macos_${machineIdSync()}`);
    } catch {
      cachedMachineId = "phone_unknown";
    }
  }
  return cachedMachineId;
}
const requestSkipToken = axios.create({
  timeout: 15e3,
  proxy: false
});
requestSkipToken.interceptors.request.use((config) => {
  const appConfig = loadConfig();
  if (!config.baseURL) {
    config.baseURL = appConfig.apiBaseUrl || appConfig.walletUrl;
  }
  config.headers = config.headers ?? {};
  config.headers["operationID"] = v4();
  config.headers["Version"] = "android-2.0.19";
  config.headers["Terminal-Version"] = "2.0.19";
  config.headers["AppType"] = "QQLink";
  config.headers["DeviceId"] = getMachineId();
  config.headers["Accept-Language"] = "zh-CN";
  const agent = getProxyAgent();
  if (agent) {
    config.httpsAgent = agent;
    config.httpAgent = agent;
  }
  const sanitized = config.data && typeof config.data === "object" ? { ...config.data, password: config.data.password ? "******" : void 0 } : config.data;
  console.log(`[API Request] POST ${config.baseURL}${config.url}`);
  console.log(`[API Request Data]`, JSON.stringify(sanitized));
  return config;
});
requestSkipToken.interceptors.response.use(
  (response) => {
    console.log(`[API Response] POST ${response.config.baseURL}${response.config.url} -> Status: ${response.status}`);
    console.log(`[API Response Data]`, JSON.stringify(response.data));
    return response;
  },
  (error) => {
    const respData = error?.response?.data;
    console.error(`[API Error] POST ${error?.config?.baseURL}${error?.config?.url} -> Status: ${error?.response?.status || "No Response"}, Message: ${error.message}`);
    if (respData) {
      console.error(`[API Error Data]`, JSON.stringify(respData));
    }
    return Promise.reject(error);
  }
);
const LOGIN_ENVELOPE_TAG = "l7k.";
const loginPubKeyCache = /* @__PURE__ */ new Map();
const loginPubKeyInflight = /* @__PURE__ */ new Map();
async function fetchLoginPublicKey(baseUrl) {
  const cached2 = loginPubKeyCache.get(baseUrl);
  if (cached2) return cached2;
  const inflight2 = loginPubKeyInflight.get(baseUrl);
  if (inflight2) return inflight2;
  const task = requestSkipToken.post("/account/login/public_key", {}, { baseURL: baseUrl }).then((r) => {
    const body = r.data ?? {};
    const data = body.data ?? body.ResData ?? {};
    const key = data.publicKey ?? data.pubKey;
    if (typeof key !== "string" || !key.includes("PUBLIC KEY")) {
      throw new Error("登录公钥为空或格式异常");
    }
    loginPubKeyCache.set(baseUrl, key);
    return key;
  }).finally(() => {
    loginPubKeyInflight.delete(baseUrl);
  });
  loginPubKeyInflight.set(baseUrl, task);
  return task;
}
async function buildLoginPassword(plainPwd, baseUrl) {
  const md5Hex = createHash("md5").update(plainPwd, "utf8").digest("hex");
  try {
    const pubKey = await fetchLoginPublicKey(baseUrl);
    const cipher = publicEncrypt(
      { key: pubKey, padding: constants.RSA_PKCS1_PADDING },
      Buffer.from(md5Hex, "utf8")
    );
    return LOGIN_ENVELOPE_TAG + cipher.toString("base64");
  } catch (err) {
    console.warn(
      "[API] 登录公钥获取/加密失败，降级为裸 MD5:",
      err instanceof Error ? err.message : err
    );
    return md5Hex;
  }
}
async function login(params) {
  const cfg = loadConfig();
  const targetEnv = params.envMode || cfg.envMode || "prod";
  const preset = ENV_PRESETS[targetEnv] || ENV_PRESETS.prod;
  const targetBaseUrl = preset.apiBaseUrl || preset.walletUrl;
  const body = {
    email: params.email ?? "",
    account: params.email ?? "",
    password: await buildLoginPassword(params.password, targetBaseUrl),
    platform: 2,
    areaCode: "+86",
    version: "android-2.0.19",
    deviceID: getMachineId(),
    deviceType: "phone"
  };
  if (params.emailCode) body.emailCode = params.emailCode;
  if (params.googleCode) body.googleCode = params.googleCode;
  let response;
  try {
    response = await requestSkipToken.post("/account/login", body, { baseURL: targetBaseUrl });
  } catch (err) {
    if (err?.response?.status === 404) {
      console.log(`[API] /account/login 返回 404，降级尝试 /v1/user/login (${targetBaseUrl})...`);
      response = await requestSkipToken.post("/v1/user/login", body, { baseURL: targetBaseUrl });
    } else {
      throw err;
    }
  }
  const raw = response.data ?? {};
  const errCode = toNumber(raw.errCode ?? raw.ErrCode ?? raw.code ?? raw.Code) ?? (raw.data || raw.ResData ? 0 : -1);
  const errMsg = raw.errMsg ?? raw.ErrMsg ?? raw.msg ?? raw.message ?? (errCode === 0 ? "" : "未知错误");
  const errDlt = raw.errDlt ?? raw.ErrDlt ?? "";
  const data = raw.data ?? raw.ResData ?? {};
  let verify;
  if (errCode === ERR_NEED_SECURITY_VERIFY) {
    const parsed = parseVerifyRequirement(errDlt, params.email ?? "");
    if (parsed) {
      verify = parsed;
    } else {
      console.warn("[API] 服务端要求安全验证但 errDlt 未解析出 verifiys，按邮箱验证兜底。errDlt:", errDlt);
      verify = { email: params.email ?? "", verifiys: [...DEFAULT_VERIFY_TYPES] };
    }
  }
  return {
    errCode,
    errMsg,
    errDlt,
    data,
    verify
  };
}
axios.create({
  timeout: 6e4,
  proxy: false
});
const MOCK_UPLOAD_URL = "https://test.fuhaoaitech.com/Images/other/Temp_1_20261117032215536.jpg";
async function uploadImageFile({
  filePath,
  baseUrl,
  token,
  userID
}) {
  {
    console.log(`[Upload] 使用临时写死图片地址: ${MOCK_UPLOAD_URL}`);
    return { url: MOCK_UPLOAD_URL };
  }
}
const defaults = {
  token: "",
  refreshToken: "",
  expireTime: 0,
  userID: "",
  loginTime: "",
  walletToken: "",
  secretKey: "",
  kbitToken: "",
  chatToken: "",
  imToken: "",
  kbitAppKey: "",
  kbitAppSecret: ""
};
function resolveEnv(env) {
  return env || loadConfig().envMode || "prod";
}
function getStorePath(env) {
  const currentEnv = resolveEnv(env);
  const dir = join(app.getPath("userData"), "auth");
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const envPath = join(dir, `auth_${currentEnv}.json`);
  const legacyPath = join(dir, "auth.json");
  if (currentEnv === "prod" && !existsSync(envPath) && existsSync(legacyPath)) {
    try {
      const oldData = readFileSync(legacyPath, "utf-8");
      writeFileSync(envPath, oldData, "utf-8");
    } catch {
    }
  }
  return envPath;
}
function loadStore(env) {
  try {
    const path = getStorePath(env);
    if (existsSync(path)) {
      const store2 = { ...defaults, ...JSON.parse(readFileSync(path, "utf-8")) };
      if (!store2.token && !store2.chatToken && !store2.walletToken) {
        const legacyPath = join(app.getPath("userData"), "auth", "auth.json");
        if (existsSync(legacyPath)) {
          try {
            const legacyStore = JSON.parse(readFileSync(legacyPath, "utf-8"));
            if (legacyStore.token || legacyStore.chatToken || legacyStore.walletToken) {
              const merged = { ...defaults, ...legacyStore };
              saveStore(merged, env);
              return merged;
            }
          } catch {
          }
        }
      }
      return withMemorySecrets(store2, env);
    }
  } catch (e) {
    console.error(`[Auth] 读取存储失败 (${resolveEnv(env)}):`, e);
  }
  return withMemorySecrets({ ...defaults }, env);
}
const memorySecrets = {};
function withMemorySecrets(store2, env) {
  const mem = memorySecrets[resolveEnv(env)];
  return mem ? { ...store2, ...mem } : store2;
}
function getStore(env) {
  return loadStore(env);
}
function saveWalletSession(data, env) {
  const store2 = loadStore(env);
  store2.walletToken = data.walletToken;
  store2.secretKey = data.secretKey ?? store2.secretKey;
  saveStore(store2, env);
}
function saveStore(data, env) {
  try {
    const { kbitAppKey, kbitAppSecret, ...persisted } = data;
    void kbitAppKey;
    void kbitAppSecret;
    writeFileSync(getStorePath(env), JSON.stringify(persisted, null, 2), "utf-8");
  } catch (e) {
    console.error(`[Auth] 写入存储失败 (${resolveEnv(env)}):`, e);
  }
}
function saveToken(data, env) {
  const store2 = loadStore(env);
  store2.token = data.token;
  store2.refreshToken = data.refreshToken;
  const nowSec = Math.floor(Date.now() / 1e3);
  store2.expireTime = data.expireTime > nowSec ? data.expireTime : nowSec + (data.expireTime || 7776e3);
  store2.userID = data.userID;
  store2.loginTime = (/* @__PURE__ */ new Date()).toISOString();
  store2.walletToken = data.walletToken ?? "";
  store2.secretKey = data.secretKey ?? "";
  store2.kbitToken = data.kbitToken ?? "";
  store2.chatToken = data.chatToken ?? data.token ?? "";
  store2.imToken = data.imToken ?? "";
  saveStore(store2, env);
}
function getAuthTokens(env) {
  const store2 = loadStore(env);
  return {
    token: store2.walletToken || store2.token,
    walletToken: store2.walletToken || store2.token,
    secretKey: store2.secretKey,
    kbitToken: store2.kbitToken,
    chatToken: store2.chatToken || store2.token
  };
}
function getToken(env) {
  const store2 = loadStore(env);
  return store2.token || store2.chatToken || store2.walletToken;
}
function getUserID(env) {
  return loadStore(env).userID;
}
function isTokenValid(env) {
  const store2 = loadStore(env);
  const token = store2.token || store2.chatToken || store2.walletToken;
  if (!token) return false;
  if (store2.expireTime && store2.expireTime * 1e3 <= Date.now()) return false;
  return true;
}
function clearToken(env) {
  delete memorySecrets[resolveEnv(env)];
  saveStore({ ...defaults }, env);
}
function getAuthInfo(env) {
  return loadStore(env);
}
let cachedPubKey = null;
let pubKeyPromise = null;
function encryptRequestData(data, publicKeyPem) {
  const aesKey = randomBytes(32);
  const iv = aesKey.subarray(0, 16);
  const cipher = createCipheriv("aes-256-cbc", aesKey, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(data), "utf8"),
    cipher.final()
  ]);
  const encryptedDataBase64 = encrypted.toString("base64");
  const aesKeyHex = aesKey.toString("hex");
  const encryptedKey = publicEncrypt(
    { key: publicKeyPem, padding: constants.RSA_PKCS1_PADDING },
    Buffer.from(aesKeyHex, "utf8")
  );
  return {
    data: encodeURIComponent(encryptedDataBase64),
    aes_key: encodeURIComponent(encryptedKey.toString("base64"))
  };
}
async function fetchPubKey(walletUrl) {
  if (cachedPubKey) return cachedPubKey;
  if (pubKeyPromise) return pubKeyPromise;
  const headers = {
    ...buildWalletHeaders(),
    Authorization: "",
    "Kbit-Token": ""
  };
  console.log(
    `[Wallet Request Headers] DeviceId=${headers.DeviceId} Deviceld=${headers.Deviceld} platform=${headers.platform} deviceType=${headers.deviceType} Version=${headers.Version} (getConfig 取公钥)`
  );
  pubKeyPromise = axios.get(`${walletUrl}/v1/common/getConfig`, {
    timeout: 15e3,
    proxy: false,
    httpsAgent: getProxyAgent(),
    httpAgent: getProxyAgent(),
    // 这里必须带上完整的设备/应用头。该接口不带 DeviceId 会被服务端拒绝
    // （报「设备ID无效或缺失」），进而导致整个钱包链路拿不到公钥、所有 POST 全部失败。
    headers
  }).then((r) => {
    const body = r.data ?? {};
    const resData = typeof body.ResData === "string" && body.ResData ? (() => {
      try {
        return JSON.parse(body.ResData);
      } catch {
        return null;
      }
    })() : body.ResData;
    const key = body.pubKey ?? resData?.pubKey ?? body.data?.pubKey;
    if (!key) {
      console.error("[Wallet] getConfig 未返回 pubKey，响应原文:", JSON.stringify(body));
      throw new Error("getConfig 未返回 pubKey");
    }
    cachedPubKey = key;
    return cachedPubKey;
  }).catch((err) => {
    console.error(
      `[Wallet] 获取钱包公钥失败 GET ${walletUrl}/v1/common/getConfig ->`,
      err?.response?.status ?? "No Response",
      err?.message
    );
    if (err?.response?.data !== void 0) {
      console.error("[Wallet] 获取公钥失败响应原文:", JSON.stringify(err.response.data));
    }
    throw err;
  }).finally(() => {
    pubKeyPromise = null;
  });
  return pubKeyPromise;
}
function getWalletSignSecret(walletToken, secretKey) {
  if (walletToken) {
    let raw = walletToken.trim();
    if (raw.toLowerCase().startsWith("bearer ")) {
      raw = raw.slice(7).trim();
    }
    const parts = raw.split(".");
    if (parts.length >= 2) {
      try {
        let payload = parts[1];
        const mod = payload.length % 4;
        if (mod > 0) payload += "=".repeat(4 - mod);
        payload = payload.replace(/-/g, "+").replace(/_/g, "/");
        const decoded = JSON.parse(Buffer.from(payload, "base64").toString("utf8"));
        const secret = decoded.userSecret || decoded.user_secret;
        if (secret) return String(secret);
      } catch {
      }
    }
  }
  return secretKey || "";
}
function decodeJwtPayload(token) {
  if (!token) return null;
  let raw = token.trim();
  if (raw.toLowerCase().startsWith("bearer ")) raw = raw.slice(7).trim();
  const parts = raw.split(".");
  if (parts.length < 2) return null;
  try {
    let payload = parts[1];
    const mod = payload.length % 4;
    if (mod > 0) payload += "=".repeat(4 - mod);
    payload = payload.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(Buffer.from(payload, "base64").toString("utf8"));
  } catch {
    return null;
  }
}
const walletSessionCache = /* @__PURE__ */ new Map();
async function refreshWalletSession(envMode) {
  const env = loadConfig().envMode || "prod";
  const store2 = getStore(env);
  const candidates = Array.from(new Set([store2.walletToken, store2.token].filter(Boolean)));
  if (candidates.length === 0) return { token: "", secretKey: "" };
  for (const old of candidates.slice(0, 1)) {
    const payload = decodeJwtPayload(old);
    const userId = payload?.userID ?? payload?.userId ?? store2.userID;
    if (!userId) continue;
    const key = `${env}:${String(userId)}:${old.slice(-12)}`;
    const cached2 = walletSessionCache.get(key);
    if (cached2) return cached2;
    try {
      const resp = await axios.post(
        `${loadConfig().walletUrl}/v1/user/thirdPartyUserTokenRefresh`,
        { tokens: { [String(userId)]: old } },
        {
          headers: { ...buildWalletHeaders(), Authorization: "", "Kbit-Token": "" },
          timeout: 15e3,
          proxy: false
        }
      );
      const body = resp.data;
      const resData = body?.ResData ?? body?.resData;
      const newTokens = resData?.new_tokens ?? resData?.NewTokens;
      const entry = newTokens?.[String(userId)];
      const newToken = entry?.newtoken ?? entry?.newToken ?? entry?.token;
      if (typeof newToken === "string" && newToken) {
        const secret = String(decodeJwtPayload(newToken)?.userSecret ?? "");
        const result = { token: newToken, secretKey: secret };
        saveWalletSession({ walletToken: newToken, secretKey: secret }, env);
        walletSessionCache.set(key, result);
        console.log("[Wallet Session] 已通过 thirdPartyUserTokenRefresh 恢复钱包会话");
        return result;
      }
      console.warn("[Wallet Session] 刷新钱包会话无新 token，响应:", JSON.stringify(body)?.slice(0, 300));
    } catch (err) {
      console.warn("[Wallet Session] 刷新钱包会话失败:", err?.message || err);
    }
  }
  return { token: "", secretKey: "" };
}
function generateWalletSignature(params) {
  const now = Math.floor(Date.now() / 1e3);
  const nonce = v4();
  let buffer = "";
  if (params.data && typeof params.data === "object") {
    const obj = params.data;
    const keys = Object.keys(obj).sort();
    buffer = keys.map((k) => `${obj[k]}`).join("&");
    if (buffer.length > 0) buffer += "&";
  }
  buffer += `${now}&${nonce}`;
  const signature = createHmac("sha256", params.secret || "").update(buffer).digest("hex");
  return {
    timestamp: now,
    nonce,
    signature
  };
}
function maskEmail(email) {
  if (typeof email !== "string" || !email.includes("@")) return email;
  const [name, domain] = email.split("@");
  const head = name.slice(0, 1);
  return `${head}${"*".repeat(Math.max(name.length - 1, 0))}@${domain}`;
}
function sanitizeForLog(data) {
  if (!data || typeof data !== "object") return data;
  const obj = { ...data };
  for (const key of ["password", "tradePassword", "emailCode", "googleCode"]) {
    if (key in obj) obj[key] = "******";
  }
  if ("email" in obj) obj.email = maskEmail(obj.email);
  return obj;
}
function buildWalletHeaders() {
  const deviceId = getMachineId();
  const envMode = loadConfig().envMode || "prod";
  const tokens = getAuthTokens(envMode);
  const walletToken = tokens.walletToken || tokens.token || "";
  return {
    operationID: v4(),
    // 对齐 Flutter _WalletDioIntercetor：每个钱包请求都带 Authorization: Bearer <walletToken>
    Authorization: walletToken ? `Bearer ${walletToken}` : "",
    // 对齐 Flutter：userAgent 取平台名（android / iphone）
    "User-Agent": "android",
    AppType: "QQLink",
    "Accept-Language": "zh-CN",
    "Terminal-Version": "2.0.19",
    // Flutter 同时下发 DeviceId 与 Deviceld 两个头（后者结尾为小写 L）
    DeviceId: deviceId,
    Deviceld: deviceId,
    Version: "android-2.0.19",
    // 签名密钥来自 walletToken 内的 userSecret（见 applyWalletSignature）
    "Kbit-Token": `Bearer ${tokens.kbitToken || ""}`
  };
}
const PUBLIC_WALLET_PATHS = ["/v1/user/sendEmailCode"];
function isPublicWalletPath(url) {
  if (!url) return false;
  return PUBLIC_WALLET_PATHS.some((p) => url.includes(p));
}
function applyWalletSignature(config) {
  if (config.headers?.["X-Signature"]) return;
  const envMode = loadConfig().envMode || "prod";
  const tokens = getAuthTokens(envMode);
  let signData = config.data ?? config.params;
  if (typeof signData === "string") {
    try {
      signData = JSON.parse(signData);
    } catch {
    }
  }
  const authHeader = config.headers?.["Authorization"] ?? config.headers?.["authorization"];
  const authStr = typeof authHeader === "string" ? authHeader.trim() : "";
  const secret = authStr ? getWalletSignSecret(authStr || tokens.walletToken || tokens.token, tokens.secretKey) : isPublicWalletPath(config.url) ? "" : getWalletSignSecret(tokens.walletToken || tokens.token, tokens.secretKey);
  if (!secret) {
    if (!isPublicWalletPath(config.url)) {
      console.warn("[Wallet] 未能提取到 HMAC secretKey，无法生成 X-Signature。tokens:", {
        hasWalletToken: Boolean(tokens.walletToken),
        hasToken: Boolean(tokens.token),
        hasSecretKey: Boolean(tokens.secretKey)
      });
      return;
    }
  }
  const signResult = generateWalletSignature({ data: signData, secret: secret || "" });
  config.headers["X-Timestamp"] = String(signResult.timestamp);
  config.headers["X-Nonce"] = signResult.nonce;
  config.headers["X-Signature"] = signResult.signature;
  console.log(
    `[Wallet Request Sign] X-Signature: ${signResult.signature.slice(0, 16)}... X-Nonce: ${signResult.nonce.slice(0, 8)}...`
  );
}
const walletRequest = axios.create({
  timeout: 15e3,
  proxy: false
});
walletRequest.interceptors.request.use(async (config) => {
  const walletUrl = loadConfig().walletUrl;
  config.baseURL = walletUrl;
  config.headers = config.headers ?? {};
  for (const [key, value] of Object.entries(buildWalletHeaders())) {
    config.headers[key] = value;
  }
  if (isPublicWalletPath(config.url)) {
    config.headers["Authorization"] = "";
    config.headers["Kbit-Token"] = "";
  }
  const agent = getProxyAgent();
  if (agent) {
    config.httpsAgent = agent;
    config.httpAgent = agent;
  }
  console.log(
    `[Wallet Request Headers] DeviceId=${config.headers["DeviceId"]} Deviceld=${config.headers["Deviceld"]} platform=${config.headers["platform"]} deviceType=${config.headers["deviceType"]} Version=${config.headers["Version"]}`
  );
  const isPost = config.method?.toUpperCase() === "POST";
  if (isPost && config.data != null) {
    const pubKey = await fetchPubKey(walletUrl);
    const rawData = typeof config.data === "string" ? JSON.parse(config.data) : { ...config.data };
    console.log(`[Wallet Request] POST ${walletUrl}${config.url}`);
    console.log(`[Wallet Request Body(加密前)]`, JSON.stringify(sanitizeForLog(rawData)));
    config.data = encryptRequestData(rawData, pubKey);
  } else {
    console.log(`[Wallet Request] ${config.method?.toUpperCase()} ${walletUrl}${config.url}`);
  }
  applyWalletSignature(config);
  return config;
});
walletRequest.interceptors.response.use(
  (response) => {
    console.log(
      `[Wallet Response] ${response.config.method?.toUpperCase()} ${response.config.baseURL}${response.config.url} -> HTTP ${response.status}`
    );
    console.log(`[Wallet Response Data]`, JSON.stringify(response.data));
    return response;
  },
  (error) => {
    const status = error?.response?.status ?? "No Response";
    const respData = error?.response?.data;
    console.error(
      `[Wallet Error] ${error?.config?.method?.toUpperCase()} ${error?.config?.baseURL}${error?.config?.url} -> HTTP ${status}, Message: ${error?.message}`
    );
    if (respData !== void 0) {
      console.error(`[Wallet Error Data]`, JSON.stringify(respData));
    }
    return Promise.reject(error);
  }
);
async function sendEmailCode(params) {
  const { data } = await walletRequest.post("/v1/user/sendEmailCode", params);
  return data ?? {};
}
function getWalletErrCode(data) {
  if (!data || typeof data !== "object") return null;
  const obj = data;
  const raw = obj.errCode ?? obj.ErrCode ?? obj.code ?? obj.Code;
  if (raw === void 0 || raw === null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}
function getWalletErrMsg(data, fallback = "发送验证码失败") {
  if (!data || typeof data !== "object") return fallback;
  const obj = data;
  const msg = obj.errMsg ?? obj.ErrMsg ?? obj.errDlt ?? obj.ErrDlt ?? obj.msg ?? obj.message;
  return typeof msg === "string" && msg ? msg : fallback;
}
const TOKEN_URL = "https://api.xueqiu.com/provider/oauth/token";
const CLIENT_ID = "IVUeiLjVBA";
const CLIENT_SECRET = "kf70EbdBk4ZvVOfBk0e9Bb";
let cached = null;
let expiresAt = 0;
let inflight = null;
function isXueqiuHost(host) {
  return host.toLowerCase().endsWith("xueqiu.com");
}
function isXueqiuTokenEndpoint(url) {
  return isXueqiuHost(url.hostname) && url.pathname.includes("/provider/oauth/token");
}
async function fetchAccessToken() {
  const deviceUuid = getMachineId().replace(/-/g, "");
  const body = new URLSearchParams({
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    device_uuid: deviceUuid,
    grant_type: "password",
    is_register: "0",
    type: "2",
    version: "4.49"
  }).toString();
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Host: "api.xueqiu.com",
      "User-Agent": "Snowball iPhone 4.49",
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body
  });
  const data = await res.json();
  if (!res.ok || typeof data.access_token !== "string" || !data.access_token) {
    throw new Error(
      data.error_description || `xueqiu access_token missing (HTTP ${res.status})`
    );
  }
  const expiresIn = (typeof data.expires_in === "number" ? Math.trunc(data.expires_in) : Number.parseInt(String(data.expires_in ?? ""), 10)) || 3600;
  cached = { access_token: data.access_token, expires_in: expiresIn };
  expiresAt = Date.now() + (expiresIn > 120 ? expiresIn - 60 : expiresIn) * 1e3;
  return cached;
}
function getXueqiuTokenPayload() {
  if (cached && Date.now() < expiresAt) return Promise.resolve(cached);
  if (inflight) return inflight;
  inflight = fetchAccessToken().catch((e) => {
    console.warn("[xueqiu] 获取 access_token 失败:", e);
    throw e;
  }).finally(() => {
    inflight = null;
  });
  return inflight;
}
async function getXueqiuAccessToken() {
  const payload = await getXueqiuTokenPayload();
  return payload.access_token;
}
function cookieHeaderKey(headers) {
  return Object.keys(headers).find((k) => k.toLowerCase() === "cookie") ?? null;
}
function needsToken(cookie) {
  const match = /xq_a_token=([^;]*)/i.exec(cookie);
  if (!match) return true;
  const value = (match[1] ?? "").trim();
  return !value || value === "null";
}
function injectToken(cookie, token) {
  const pattern = /xq_a_token=([^;]*)/i;
  if (pattern.test(cookie)) return cookie.replace(pattern, `xq_a_token=${token}`);
  const trimmed = cookie.trim();
  if (!trimmed) return `xq_a_token=${token};`;
  return `${trimmed}${trimmed.endsWith(";") ? "" : ";"} xq_a_token=${token};`;
}
async function patchXueqiuHeaders(url, headers) {
  if (!isXueqiuHost(url.hostname) || isXueqiuTokenEndpoint(url)) return headers;
  const key = cookieHeaderKey(headers);
  const rawCookie = key ? headers[key] ?? "" : "";
  if (!needsToken(rawCookie)) return headers;
  try {
    const token = await getXueqiuAccessToken();
    if (key) {
      return { ...headers, [key]: injectToken(rawCookie, token) };
    }
    return { ...headers, Cookie: `xq_a_token=${token};` };
  } catch {
    return headers;
  }
}
app.commandLine.appendSwitch("ignore-certificate-errors");
app.commandLine.appendSwitch("disable-site-isolation-trials");
app.commandLine.appendSwitch("disable-web-security");
const store = new Store({
  name: "app-data",
  defaults: {}
});
let mainWindow = null;
function createWindow() {
  const iconPath = join(__dirname, "../../build/icon.png");
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    title: "生态调试",
    ...existsSync(iconPath) ? { icon: iconPath } : {},
    autoHideMenuBar: true,
    webPreferences: {
      preload: existsSync(join(__dirname, "../preload/index.cjs")) ? join(__dirname, "../preload/index.cjs") : join(__dirname, "../preload/index.mjs"),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true
    }
  });
  mainWindow.on("ready-to-show", () => {
    mainWindow?.show();
  });
  setupDevToolsShortcuts(mainWindow.webContents);
  if (process.env["ELECTRON_RENDERER_URL"]) {
    mainWindow.loadURL(process.env["ELECTRON_RENDERER_URL"]);
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  }
}
function registerStoreIpc() {
  ipcMain.handle(STORE_CHANNELS.GET, (_event, key) => {
    return store.get(key);
  });
  ipcMain.handle(STORE_CHANNELS.SET, (_event, key, value) => {
    store.set(key, value);
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send(STORE_CHANNELS.CHANGE, key, value);
    });
  });
  ipcMain.handle(STORE_CHANNELS.DELETE, (_event, key) => {
    store.delete(key);
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send(STORE_CHANNELS.CHANGE, key, void 0);
    });
  });
  ipcMain.handle(STORE_CHANNELS.CLEAR, () => {
    store.clear();
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send(STORE_CHANNELS.CHANGE, "*", void 0);
    });
  });
}
let activeWalletWs = null;
function registerBridgeIpc() {
  ipcMain.handle(BRIDGE_CHANNELS.GET_PRELOAD_PATH, () => {
    const cjs = join(__dirname, "../preload/bridge-preload.cjs");
    return existsSync(cjs) ? cjs : join(__dirname, "../preload/bridge-preload.mjs");
  });
  ipcMain.handle(BRIDGE_CHANNELS.OPEN_EXTERNAL, async (_event, url) => {
    if (!url) return;
    await shell.openExternal(url);
  });
  ipcMain.handle(
    BRIDGE_CHANNELS.HTTP_REQUEST,
    async (_event, payload) => {
      const appConfig = loadConfig();
      const { method = "POST", params, header } = payload;
      let rawUrl = (payload.url || "").trim();
      if (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://")) {
        const base = rawUrl.startsWith("/chat/") || rawUrl.startsWith("chat/") ? appConfig.apiBaseUrl : appConfig.walletUrl;
        const cleanBase = base.replace(/\/+$/, "");
        const cleanPath = rawUrl.startsWith("/") ? rawUrl : `/${rawUrl}`;
        rawUrl = `${cleanBase}${cleanPath}`;
      }
      const target = new URL(rawUrl);
      if (params) {
        Object.entries(params).forEach(([key, value]) => {
          if (value === void 0 || value === null) return;
          target.searchParams.set(key, String(value));
        });
      }
      const headers = {
        ...header ?? {}
      };
      const rawEnvMode = appConfig.envMode || "prod";
      const envMode = rawEnvMode === "local" ? appConfig.localBackend || "test" : rawEnvMode;
      const deviceId = getMachineId();
      const userId = getUserID(envMode);
      const tokens = getAuthTokens(envMode);
      const hasHeader = (name) => Object.keys(headers).some((k) => k.toLowerCase() === name.toLowerCase());
      const hostname = target.hostname.toLowerCase();
      const isSameOrigin = (base) => {
        if (!base) return false;
        try {
          return target.origin === new URL(base).origin;
        } catch {
          return false;
        }
      };
      const isXueqiu = isXueqiuHost(hostname);
      const isFirstParty = !isXueqiu;
      const isChat = !isXueqiu && (hostname.startsWith("chat.") || isSameOrigin(appConfig.apiBaseUrl));
      const isWallet = !isXueqiu && !isChat;
      if (isXueqiuTokenEndpoint(target)) {
        const startTime2 = Date.now();
        try {
          console.log(`[Proxy Bridge] >>> 代取雪球 token ${target.toString()}`);
          const tokenData = await getXueqiuTokenPayload();
          const duration = Date.now() - startTime2;
          console.log(`[Proxy Bridge] <<< 200 /provider/oauth/token (${duration}ms)`);
          return {
            status: 200,
            statusText: "OK",
            data: tokenData,
            headers: { "content-type": "application/json" },
            timeMs: duration,
            sizeBytes: JSON.stringify(tokenData).length,
            requestInfo: {
              url: target.toString(),
              method: "POST",
              headers,
              body: void 0
            }
          };
        } catch (err) {
          const duration = Date.now() - startTime2;
          console.error(`[Proxy Bridge] 雪球 token 获取失败:`, err?.message || err);
          return {
            status: 500,
            statusText: "Internal Error",
            data: { error_description: err?.message || "xueqiu token error", error_code: "proxy" },
            headers: {},
            timeMs: duration,
            sizeBytes: 0,
            requestInfo: {
              url: target.toString(),
              method: "POST",
              headers,
              body: void 0
            }
          };
        }
      }
      if (isXueqiu) {
        Object.assign(headers, await patchXueqiuHeaders(target, headers));
      }
      if (isFirstParty) {
        if (!hasHeader("DeviceId")) headers["DeviceId"] = deviceId;
        if (!hasHeader("Deviceld")) headers["Deviceld"] = deviceId;
        if (!hasHeader("AppType")) headers["AppType"] = "QQLink";
        if (!hasHeader("Accept-Language")) headers["Accept-Language"] = "zh-CN";
        if (!hasHeader("Version")) headers["Version"] = "android-2.0.19";
        if (!hasHeader("Terminal-Version")) headers["Terminal-Version"] = "2.0.19";
        if (userId && !hasHeader("userId") && !hasHeader("userID")) {
          headers["userId"] = userId;
        }
      } else {
        console.log(`[Proxy Bridge] 第三方请求，跳过 Wallet/Chat 鉴权注入: ${target.host}`);
      }
      let finalBody = payload.body;
      if (isWallet) {
        const walletToken = tokens.walletToken || tokens.token;
        if (!hasHeader("Authorization") && walletToken) {
          headers["Authorization"] = `Bearer ${walletToken}`;
        }
        console.log(
          `[Proxy Bridge] Wallet 鉴权 ${method.toUpperCase()} ${target.host}${target.pathname} Authorization=${walletToken ? `${walletToken.slice(0, 16)}...` : "(未注入，当前环境未登录?)"} hasWalletToken=${Boolean(tokens.walletToken)} hasSecret=${Boolean(tokens.secretKey)}`
        );
        if (!hasHeader("Kbit-Token") && tokens.kbitToken) {
          headers["Kbit-Token"] = `Bearer ${tokens.kbitToken}`;
        }
        if (!hasHeader("operationID")) {
          headers["operationID"] = v4();
        }
        const isPostOrPut = ["POST", "PUT", "PATCH"].includes(method.toUpperCase());
        if (isPostOrPut && finalBody !== void 0 && finalBody !== null) {
          let bodyObj = null;
          if (typeof finalBody === "string") {
            try {
              bodyObj = JSON.parse(finalBody);
            } catch {
              bodyObj = null;
            }
          } else if (typeof finalBody === "object") {
            bodyObj = { ...finalBody };
          }
          const isEncrypted = bodyObj && typeof bodyObj.data === "string" && typeof bodyObj.aes_key === "string";
          if (bodyObj && !isEncrypted) {
            try {
              const pubKey = await fetchPubKey(appConfig.walletUrl);
              finalBody = encryptRequestData(bodyObj, pubKey);
            } catch (err) {
              console.warn("[Proxy Bridge] 获取公钥或加密失败，保持原文发送:", err);
            }
          }
        }
        if (hasHeader("X-Signature")) {
          const queryDump = Array.from(target.searchParams.entries()).map(([k, v]) => `${k}=${v}`).join("&");
          console.log(
            `[Proxy Bridge] 沿用 H5 签名 ${method.toUpperCase()} ${target.pathname} | query="${queryDump}" | params=${JSON.stringify(params ?? null)} | ts=${headers["X-Timestamp"] ?? headers["x-timestamp"]} nonce=${headers["X-Nonce"] ?? headers["x-nonce"]} sig=${headers["X-Signature"] ?? headers["x-signature"]}`
          );
        }
        if (!hasHeader("X-Signature")) {
          const hasBody = finalBody !== void 0 && finalBody !== null && !(typeof finalBody === "string" && finalBody.trim() === "") && !(typeof finalBody === "object" && !Array.isArray(finalBody) && Object.keys(finalBody).length === 0);
          let signData = hasBody ? finalBody : params;
          if (!hasBody && (method || "").toUpperCase() !== "POST") {
            const queryParams = {};
            target.searchParams.forEach((v, k) => {
              queryParams[k] = v;
            });
            signData = Object.keys(queryParams).length > 0 ? queryParams : params;
          }
          if (typeof signData === "string") {
            try {
              signData = JSON.parse(signData);
            } catch {
            }
          }
          const authHeader = headers["Authorization"] || headers["authorization"];
          const secret = getWalletSignSecret(
            authHeader || tokens.walletToken || tokens.token,
            tokens.secretKey
          );
          if (secret) {
            const signResult = generateWalletSignature({
              data: signData,
              secret
            });
            headers["X-Timestamp"] = String(signResult.timestamp);
            headers["X-Nonce"] = signResult.nonce;
            headers["X-Signature"] = signResult.signature;
            const signPlain = signData && typeof signData === "object" ? Object.keys(signData).sort().map((k) => `${signData[k]}`).join("&") : "";
            console.log(
              `[Proxy Bridge] 签名 ${method.toUpperCase()} ${target.origin}${target.pathname} 原文="${signPlain}&${signResult.timestamp}&${signResult.nonce}" -> ${signResult.signature}`
            );
          } else {
            console.warn("[Proxy Bridge] 警告: 未能提取到 HMAC secretKey，无法生成 X-Signature!");
          }
        }
      }
      if (isChat) {
        if (!hasHeader("token") && (tokens.chatToken || tokens.token)) {
          headers["token"] = tokens.chatToken || tokens.token;
        }
        if (!hasHeader("operationID")) {
          headers["operationID"] = v4();
        }
      }
      let requestBody;
      if (finalBody !== void 0 && finalBody !== null) {
        requestBody = typeof finalBody === "string" ? finalBody : JSON.stringify(finalBody);
        if (!headers["content-type"] && !headers["Content-Type"]) {
          headers["content-type"] = "application/json";
        }
      }
      const startTime = Date.now();
      try {
        console.log(`[Proxy Bridge] >>> ${method.toUpperCase()} ${target.toString()}`);
        const res = await fetch(target.toString(), {
          method: method.toUpperCase(),
          headers,
          body: requestBody
        });
        const duration = Date.now() - startTime;
        const responseHeaders = {};
        res.headers.forEach((val, key) => {
          responseHeaders[key] = val;
        });
        const text = await res.text();
        let data = text;
        try {
          data = JSON.parse(text);
        } catch {
        }
        console.log(`[Proxy Bridge] <<< ${res.status} ${target.pathname} (${duration}ms)`);
        if (data && typeof data === "object") {
          const d = data;
          const code = d.errCode ?? d.ErrCode ?? d.code;
          const msg = d.errMsg ?? d.ErrMsg ?? d.message ?? d.errDlt;
          if (code && code !== 0 && code !== 200) {
            console.warn(`[Proxy Bridge] 接口返回异常 [code: ${code}]: ${msg} (${target.pathname})`);
          }
        }
        return {
          status: res.status,
          statusText: res.statusText || (res.status >= 200 && res.status < 300 ? "OK" : "Error"),
          data,
          headers: responseHeaders,
          timeMs: duration,
          sizeBytes: new TextEncoder().encode(text).length,
          requestInfo: {
            url: target.toString(),
            method: method.toUpperCase(),
            headers,
            body: finalBody
          }
        };
      } catch (err) {
        const duration = Date.now() - startTime;
        console.error(`[Proxy Bridge] 请求失败:`, err?.message || err);
        return {
          status: 500,
          statusText: "Internal Error",
          // isNetworkError 用于区分「网络/代理失败」与「真正的 token 失效」：
          // H5 侧 checkAuthError 见到该标记只提示网络异常，不会清空登录态。
          data: {
            errCode: -1,
            errMsg: err?.message || "Proxy request error",
            isNetworkError: true
          },
          headers: {},
          timeMs: duration,
          sizeBytes: 0,
          requestInfo: {
            url: target.toString(),
            method: method.toUpperCase(),
            headers,
            body: finalBody
          }
        };
      }
    }
  );
  ipcMain.handle(BRIDGE_CHANNELS.GET_NODE_CONFIG, () => {
    const cfg = loadConfig();
    const preset = ENV_PRESETS[cfg.envMode === "local" ? cfg.localBackend || "test" : cfg.envMode] || ENV_PRESETS.prod;
    const envLabel = cfg.envMode === "local" ? `local→${cfg.localBackend || "test"}` : cfg.envMode;
    console.log(`[Proxy Bridge] getNodeConfig (${envLabel}): ${preset.nodeConfigUrl}`);
    return {
      data: {
        url: preset.nodeConfigUrl,
        content: preset.nodeConfigContent
      }
    };
  });
  ipcMain.handle(BRIDGE_CHANNELS.WALLET_WS, (event, data) => {
    const cfg = loadConfig();
    const tokens = getAuthTokens();
    const payload = data && typeof data === "object" && "data" in data ? data.data : data;
    const obj = payload && typeof payload === "object" ? payload : {};
    const op = obj.op;
    if (op === "close") {
      if (activeWalletWs) {
        activeWalletWs.close();
        activeWalletWs = null;
      }
      return true;
    }
    if (op === "connect" || !activeWalletWs) {
      if (activeWalletWs) {
        activeWalletWs.close();
        activeWalletWs = null;
      }
      const walletUrlObj = new URL(cfg.walletUrl);
      const wsProtocol = walletUrlObj.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${wsProtocol}//${walletUrlObj.host}/ws?token=${encodeURIComponent(tokens.token || "")}`;
      console.log(`[WalletWs Bridge] 正在连接: ${wsUrl}`);
      try {
        const ws = new WebSocket(wsUrl);
        activeWalletWs = ws;
        ws.onopen = () => {
          console.log("[WalletWs Bridge] WebSocket 连接已建立");
        };
        ws.onmessage = (msgEvent) => {
          try {
            const parsed = typeof msgEvent.data === "string" ? JSON.parse(msgEvent.data) : msgEvent.data;
            event.sender.send(BRIDGE_CHANNELS.WALLET_WS_MESSAGE, parsed);
          } catch {
            event.sender.send(BRIDGE_CHANNELS.WALLET_WS_MESSAGE, msgEvent.data);
          }
        };
        ws.onerror = (err) => {
          console.warn("[WalletWs Bridge] WebSocket 异常:", err);
        };
        ws.onclose = () => {
          console.log("[WalletWs Bridge] WebSocket 连接已关闭");
          if (activeWalletWs === ws) activeWalletWs = null;
        };
      } catch (e) {
        console.error("[WalletWs Bridge] 创建 WebSocket 失败:", e);
      }
      if (op === "connect") {
        return { connected: true };
      }
    }
    if (activeWalletWs && activeWalletWs.readyState === WebSocket.OPEN) {
      const msg = obj.data !== void 0 ? obj.data : obj;
      const sendStr = typeof msg === "string" ? msg : JSON.stringify(msg);
      activeWalletWs.send(sendStr);
      return true;
    }
    return false;
  });
  ipcMain.handle(
    BRIDGE_CHANNELS.SELECT_FILE,
    async (_event, allowList) => {
      const result = await dialog.showOpenDialog({
        properties: ["openFile"],
        filters: allowList?.length ? [{ name: "Allowed", extensions: allowList }] : void 0
      });
      if (result.canceled || result.filePaths.length === 0) return null;
      return result.filePaths[0];
    }
  );
  ipcMain.handle(
    BRIDGE_CHANNELS.UPLOAD_FILE,
    async (_event, payload) => {
      const filePath = payload?.filePath;
      if (!filePath) throw new Error("uploadFile 缺少 filePath");
      const appConfig = loadConfig();
      const envMode = appConfig.envMode === "local" ? appConfig.localBackend || "test" : appConfig.envMode || "prod";
      const token = getAuthTokens(envMode).chatToken;
      if (!token) throw new Error("未登录，无法上传图片");
      if (!appConfig.apiBaseUrl) throw new Error("未配置 apiBaseUrl");
      const userID = getUserID(envMode);
      console.log(`[Upload] >>> 上传图片 ${filePath} (${envMode})`);
      try {
        const result = await uploadImageFile({
          filePath,
          baseUrl: appConfig.apiBaseUrl,
          token,
          userID
        });
        console.log(`[Upload] <<< 上传成功: ${result.url}`);
        return result;
      } catch (err) {
        console.error("[Upload] 上传失败:", err?.message || err);
        throw err;
      }
    }
  );
  ipcMain.handle(
    BRIDGE_CHANNELS.SAVE_IMAGE,
    async (_event, payload) => {
      let buf;
      if (payload.base64) {
        const base64 = payload.base64.includes(",") ? payload.base64.split(",")[1] : payload.base64;
        buf = Buffer.from(base64, "base64");
      } else if (payload.blob) {
        buf = Buffer.from(payload.blob);
      } else {
        return;
      }
      const name = payload.name || `QQLink-web-${Date.now()}.png`;
      const result = await dialog.showSaveDialog({
        defaultPath: name,
        filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }]
      });
      if (result.canceled || !result.filePath) return;
      await writeFile(result.filePath, buf);
    }
  );
}
function registerAuthIpc() {
  ipcMain.handle(
    "auth:login",
    async (_event, params) => {
      const cfg = loadConfig();
      const requestedEnv = params.envMode || cfg.envMode || "prod";
      const targetEnv = requestedEnv === "local" ? cfg.localBackend || "test" : requestedEnv;
      console.log(`[Auth IPC] >>> 收到前端登录请求 (${targetEnv}), 账号:`, params.email);
      try {
        const result = await login(params);
        console.log("[Auth IPC] <<< 登录 API 解析结果:", JSON.stringify(result));
        const chatToken = result.data?.chatToken || result.data?.token || "";
        if (result.errCode === 0 && result.data && chatToken) {
          saveToken({
            token: chatToken,
            refreshToken: result.data.refreshToken || "",
            expireTime: result.data.expireTime || result.data.chatTokenExpire || 7776e3,
            userID: result.data.userID,
            walletToken: result.data.walletToken,
            secretKey: result.data.secretKey,
            kbitToken: result.data.kbitToken,
            chatToken,
            imToken: result.data.imToken || result.data.token
          }, targetEnv);
          console.log(`[Auth IPC] 登录成功，Token 已保存到 [${targetEnv}], userID:`, result.data.userID);
          return { success: true, data: { ...result.data, token: chatToken } };
        }
        console.warn("[Auth IPC] 登录失败/需验证, errCode:", result.errCode, "errMsg:", result.errMsg, "errDlt:", result.errDlt);
        const detailedMsg = result.errDlt ? result.errMsg && result.errMsg !== result.errDlt ? `${result.errDlt} (${result.errMsg})` : result.errDlt : result.errMsg || (result.errCode !== void 0 ? `登录失败 (错误码: ${result.errCode})` : "登录失败");
        return {
          success: false,
          errMsg: detailedMsg,
          errCode: result.errCode,
          errDlt: result.errDlt
        };
      } catch (error) {
        console.error("[Auth IPC] 登录异常捕获:", error);
        const respData = error?.response?.data;
        const errDlt = respData?.errDlt || respData?.ErrDlt || "";
        const baseMsg = respData?.ErrMsg || respData?.errMsg || respData?.message || error?.message || "登录请求失败";
        const errMsg = errDlt ? `${errDlt} (${baseMsg})` : baseMsg;
        const errCode = respData?.ErrCode ?? respData?.errCode ?? -1;
        return {
          success: false,
          errMsg,
          errCode,
          errDlt
        };
      }
    }
  );
  ipcMain.handle(
    "auth:sendEmailCode",
    async (_event, params) => {
      try {
        const result = await sendEmailCode(params);
        const errCode = getWalletErrCode(result);
        if (errCode !== null && errCode !== 0) {
          return { success: false, errMsg: getWalletErrMsg(result) };
        }
        return { success: true };
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : "发送验证码失败";
        return { success: false, errMsg };
      }
    }
  );
  ipcMain.handle("auth:getToken", (_event, env) => getToken(env));
  ipcMain.handle("auth:isLoggedIn", (_event, env) => isTokenValid(env));
  ipcMain.handle("auth:getInfo", (_event, env) => getAuthInfo(env));
  ipcMain.handle("auth:getTokens", (_event, env) => getAuthTokens(env));
  ipcMain.handle(BRIDGE_CHANNELS.WALLET_SESSION_REFRESH, () => refreshWalletSession());
  ipcMain.handle("auth:getUserID", (_event, env) => getUserID(env));
  ipcMain.on("auth:logout", (_event, env) => {
    clearToken(env);
  });
}
function registerConfigIpc() {
  ipcMain.handle("config:get", () => loadConfig());
  ipcMain.handle("config:set", (_event, patch) => {
    const updated = saveConfig(patch);
    BrowserWindow.getAllWindows().forEach((win) => {
      win.webContents.send("config:changed", updated);
    });
    return updated;
  });
}
function setupDevToolsShortcuts(contents) {
  contents.on("before-input-event", (event, input) => {
    if (input.type === "keyDown") {
      const isF12 = input.key === "F12";
      const isDevTools = (input.control || input.meta) && (input.alt || input.shift) && input.key.toLowerCase() === "i";
      if (isF12 || isDevTools) {
        event.preventDefault();
        if (contents.isDevToolsOpened()) {
          contents.closeDevTools();
        } else {
          contents.openDevTools({ mode: "detach" });
        }
      }
    }
  });
}
function registerDevTools() {
  app.on("web-contents-created", (_event, contents) => {
    setupDevToolsShortcuts(contents);
  });
  ipcMain.on("devtools:toggleMain", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.webContents.isDevToolsOpened()) {
        mainWindow.webContents.closeDevTools();
      } else {
        mainWindow.webContents.openDevTools({ mode: "detach" });
      }
    }
  });
  ipcMain.on("devtools:toggleWebview", () => {
    for (const wc of webContents.getAllWebContents()) {
      if (wc !== mainWindow?.webContents && !wc.isDestroyed()) {
        if (wc.isDevToolsOpened()) {
          wc.closeDevTools();
        } else {
          wc.openDevTools({ mode: "detach" });
        }
      }
    }
  });
  const toggleFocusedDevTools = () => {
    const focused = webContents.getFocusedWebContents() || mainWindow?.webContents;
    if (focused && !focused.isDestroyed()) {
      if (focused.isDevToolsOpened()) {
        focused.closeDevTools();
      } else {
        focused.openDevTools({ mode: "detach" });
      }
    }
  };
  try {
    globalShortcut.register("F12", toggleFocusedDevTools);
    globalShortcut.register("CommandOrControl+Shift+I", toggleFocusedDevTools);
    globalShortcut.register("CommandOrControl+Alt+I", toggleFocusedDevTools);
  } catch (err) {
    console.warn("[DevTools] 注册全局快捷键异常:", err);
  }
}
function setupNetworkSecurity() {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const cfg = loadConfig();
    const isTest = cfg.envMode === "test";
    if (!isTest) {
      if (details.url.includes("api.qqlink.xin")) {
        const redirectURL = details.url.replace("api.qqlink.xin", "api.qqlink.live");
        return callback({ redirectURL });
      }
      if (details.url.includes("chat.qqlink.xin")) {
        const redirectURL = details.url.replace("chat.qqlink.xin", "chat.qqlink.live");
        return callback({ redirectURL });
      }
      if (details.url.includes("file.qqlink.xin")) {
        const redirectURL = details.url.replace("file.qqlink.xin", "file.qqlink.live");
        return callback({ redirectURL });
      }
    }
    callback({});
  });
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = details.responseHeaders;
    if (!responseHeaders) return callback({});
    delete responseHeaders["content-security-policy"];
    delete responseHeaders["Content-Security-Policy"];
    delete responseHeaders["content-security-policy-report-only"];
    delete responseHeaders["Content-Security-Policy-Report-Only"];
    responseHeaders["access-control-allow-origin"] = ["*"];
    responseHeaders["access-control-allow-methods"] = ["GET, POST, PUT, DELETE, PATCH, OPTIONS"];
    responseHeaders["access-control-allow-headers"] = ["*"];
    responseHeaders["access-control-allow-credentials"] = ["true"];
    callback({ responseHeaders });
  });
  app.on("certificate-error", (event, _webContents, _url, _error, _certificate, callback) => {
    event.preventDefault();
    callback(true);
  });
}
app.whenReady().then(() => {
  setupNetworkSecurity();
  registerStoreIpc();
  registerBridgeIpc();
  registerAuthIpc();
  registerConfigIpc();
  registerDevTools();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});
app.on("will-quit", () => {
  globalShortcut.unregisterAll();
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

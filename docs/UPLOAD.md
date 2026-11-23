# 图片上传功能说明与排查记录

本文记录 bridge 项目里 H5「上传图片」能力的现状、实现、踩过的坑与待确认事项，供前后端联调对照。

---

## 一、目标

H5 页面跑在 Electron `<webview>` 里，浏览器沙箱无法直接读取用户本地文件（不能 `fetch('file:///...')`，也不能把本地路径塞进 `FormData`）。因此「上传图片」必须由**主进程**完成：

1. 主进程弹出系统文件选择框，拿到本地文件绝对路径；
2. 主进程读取文件字节；
3. 主进程把文件上传到服务端；
4. 把**可访问的图片 URL** 返回给 H5。

H5 侧调用的是桥接方法 `selectImage` / `uploadImage`。

---

## 二、调用链

```
H5 (webview)
  └─ window.bridge.selectImage / uploadImage        // jsbridge
       └─ src/bridge/handlers.ts                     // 预加载侧 bridge.registerHandler
            ├─ window.bridge.selectFile(...)         // preload 暴露的 IPC
            │    └─ 主进程 dialog.showOpenDialog → 返回本地路径
            └─ window.bridge.uploadFile({ filePath }) // preload 暴露的 IPC
                 └─ 主进程 BRIDGE_CHANNELS.UPLOAD_FILE handler (electron/main/index.ts)
                      └─ electron/main/upload.ts     // 读取文件 + 发上传请求
                           └─ 返回 { url } → 回传 H5
```

相关文件：

| 文件 | 作用 |
| --- | --- |
| `electron/shared/bridge.ts` | `BRIDGE_CHANNELS.UPLOAD_FILE` 通道、`UploadFilePayload/Result`、`BridgeApi.uploadFile` |
| `electron/preload/index.ts` | 暴露 `window.bridge.uploadFile` |
| `src/bridge/handlers.ts` | `selectImage` / `uploadImage` 注册给 H5 的 handler |
| `electron/main/index.ts` | 注册 `UPLOAD_FILE` IPC handler，取 token、调用上传模块 |
| `electron/main/upload.ts` | 实际的上传实现（读文件 + 发请求 + 解析 URL） |
| `electron/main/auth.ts` | 登录态存储（含 chatToken / imToken） |

---

## 三、历史实现（已被替换）

> 早期 `selectImage` / `uploadImage` 只弹文件框、把**本地路径**返回给 H5，并没有真正上传。
> H5 又把这个本地路径当作服务端文件 key 去请求 `getPreviewUrl`，服务端当然认不得：
>
> ```text
> ErrCode: 50  "Internal server error"   // 因为 key 是 /Users/mac/xxx.png 这种本地路径
> ```
>
> 这就是最初「图片上传是不是假的」的根源：**当时确实只做了「选文件」，没有「上传」。**

后续尝试过两条真正上传的路线（均搬运自 `qqlink_im_pc`）。

### 路线 A：三步走 S3 预签名直传（`/object/*`）

对齐 `qqlink_im_pc/src/lib/uploadFile.ts` + `customizeApi.ts`：

1. `POST /object/initiate_form_data  { name, size }` → 返回 `{ id, formData(预签名表单) }`
2. `POST /object/chat` → `multipart/form-data`（formData 字段 + 文件）直传
3. `POST /object/complete_form_data  { id }` → 返回 `{ url }`

鉴权：**`imToken`**，放在**自定义 header `token`**（不是 `Authorization: Bearer`）。

### 路线 B：单请求直传（`/moment/upload/direct`）—— 当前采用

对齐 `qqlink_im_pc/src/lib/uploadMediaFile.ts` + `electron/api/link.ts`：

- `POST /moment/upload/direct`，`multipart/form-data`，表单字段名固定为 **`files`**。
- 鉴权：**`chatToken`**，放在 header `token`。
- 返回：`data.urls[0].url`。

base 地址：`apiBaseUrl`（test 环境 = `https://chat.qqlink.buzz/chat`），与 `qqlink_im_pc` 的 `VITE_CHAT_URL`（`https://{domain}/chat`）一致。

---

## 四、遇到的三类报错及含义

> 关键结论：这三类错误分属**完全不同的层**，不要混为一谈。

### 1. `50 Internal server error`（早期）

H5 把本地路径当服务端 key 请求 `getPreviewUrl`。属于**参数错误**，与上传无关。
→ 已在路由层修复（改为真正上传并返回 URL）。

### 2. `1503 TokenMalformedError` → `1504 TokenNotValidYetError`

发生在路线 A 的第一步 `initiate_form_data`：

- `1503`：token **格式/位置**不对（例如把 token 放错到 `Authorization: Bearer`，或用了错误的 token 字段）。
  → 已修：改用自定义 header `token`，并改用正确的 token 来源。
- `1504`：token 格式正确、服务端也能解析，但认为**尚未生效**（JWT 的 `nbf/iat` 在未来）。

针对 1504，我们直接读取了本机登录存储做了核对：

```text
文件：~/Library/Application Support/qqlink-h5-electron-bridge/auth/auth_test.json
imToken 存在，iat ≈ 登录时刻，且早于本机当前时间数分钟（已生效）
```

也就是说**客户端拿到的 token 是正确的、且未过期**，服务端仍判 `TokenNotValidYet`，指向**测试环境服务端的 token 时间校验 / 机器时钟不同步**，而非客户端问题。

### 3. `403 Forbidden`（Cloudflare）

发生在路线 B 的 `/moment/upload/direct`，响应体是 Cloudflare 的拦截页：

```html
403 Forbidden
<script src="https://static.cloudflareinsights.com/...">
```

这是 **Cloudflare/WAF 在接口入口直接拦截**了这次请求，**没有进入业务逻辑**（所以返回的是 HTML，不是 JSON 里的 `errCode`）。

`qqlink_im_pc` 的源码注释也点明：multipart 大体量上传很容易被 CloudFront/WAF 拦（尤其 UA/请求特征被认为像脚本）。

---

## 五、当前状态

- **上传实现路线：B（`/moment/upload/direct`，单请求 multipart）**，代码在 `electron/main/upload.ts`。
- 已对齐 `qqlink_im_pc` `requestChat` 的主要请求特征：
  - `token = chatToken`
  - `operationID = userID`
  - `Version` / `Terminal-Version` / `AppType` / `DeviceId` / `deviceid`
  - 浏览器形态 `User-Agent`、`Accept`、`Accept-Language`
  - 走现有代理配置，`maxBodyLength/maxContentLength = Infinity`
- 已 `npm run build` 通过；`typecheck:node` 仅剩 `walletApi.ts` 的**既有**类型错误（与上传无关）。
- **现状：仍然收到 Cloudflare `403`**，说明问题已不在 token、不在图片内容，而在网关拦截。

---

## 六、待确认 / 需要后端配合

客户端已按 `qqlink_im_pc` 的请求方式对齐，继续在客户端改 token 已无法解决 403。需要后端/运维确认测试环境 `chat.qqlink.buzz` 的相关配置：

1. **Cloudflare/WAF 是否放行** `POST /chat/moment/upload/direct` 这类 multipart 请求；
2. 是否按 **UA / 出口 IP / Origin / Referer** 做了拦截；
3. 是否只允许 `qqlink_im_pc` 的固定请求特征，bridge（Electron/Node）的请求被规则命中；
4. 若是 1504（路线 A 遗留问题）需后端核对**登录服务与 Chat/上传服务的服务器时间同步**及 JWT `nbf/iat` 校验口径。

---

## 七、自查手册

### 1. 看主进程日志

上传时主进程会打印：

```text
[Upload] >>> 上传图片 <本地路径> (<env>)
[Upload] <<< 上传成功: <url>          // 成功
[Upload] 上传失败: <原因>              // 失败（含 HTTP 状态和响应体片段）
```

- 若失败信息是 `HTTP 403: <html>...cloudflareinsights...` → 网关拦截（见第六节）。
- 若是 `HTTP 200` 但 `errCode !== 0` → 业务错误，看 `errMsg`。

### 2. 看登录存储（确认 token 是否存在/是否过期）

```bash
node -e '
const fs=require("fs");
const f=process.env.HOME+"/Library/Application Support/qqlink-h5-electron-bridge/auth/auth_test.json";
const s=JSON.parse(fs.readFileSync(f,"utf8"));
const dec=t=>{const p=(t||"").split(".");if(p.length<2)return null;try{const o=JSON.parse(Buffer.from(p[1].replace(/-/g,"+").replace(/_/g,"/"),"base64").toString());return {iat:o.iat,nbf:o.nbf,exp:o.exp};}catch{return null;}};
console.log("chatToken 时间:", dec(s.chatToken));
console.log("imToken   时间:", dec(s.imToken));
console.log("userID:", s.userID, "loginTime:", s.loginTime);
'
```

对比 `iat/nbf` 与当前时间，即可判断 token 是否已生效/已过期。

### 3. 改动后必须重启

主进程（`electron/main/**`、`electron/preload/**`、`electron/shared/**`）改动后，必须 `npm run build` 并**完全重启 Electron**（必要时重新登录），H5 侧刷新不会加载新主进程代码。

---

## 八、结论

- 「图片上传」最初确实只是**假功能**（只选文件、不上传），已改为真正上传。
- 上传协议细节（token 名、token 来源、multipart 字段名、响应字段）已对齐 `qqlink_im_pc`。
- 当前阻塞点已从**客户端代码**转移到**服务端网关（Cloudflare 403）/ token 时间校验（1504）**，需后端确认放行规则与时钟同步。

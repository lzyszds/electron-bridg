/**
 * 上传诊断脚本：用与 electron/main/upload.ts 一致的请求，真实发一次 /moment/upload/direct，
 * 打印「完整请求（行 + 头 + multipart 体结构）」与「完整响应（状态 + 头 + 体）」。
 *
 * 运行：node scripts/diagnose-upload.mjs
 * 说明：会读取本机登录态里的 chatToken 发真实请求；输出含活 token，请勿外发。
 */
import { readFileSync, existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { URL } from 'node:url'
import { basename, extname } from 'node:path'
import https from 'node:https'
import http from 'node:http'

const HOME = process.env.HOME
const AUTH = `${HOME}/Library/Application Support/qqlink-h5-electron-bridge/auth/auth_test.json`
const CFG = `${HOME}/Library/Application Support/qqlink-h5-electron-bridge/app-config.json`

const auth = JSON.parse(readFileSync(AUTH, 'utf8'))
const cfg = JSON.parse(readFileSync(CFG, 'utf8'))
const token = auth.chatToken || ''
const showSecret = process.argv.includes('--show-secret')
const userID = auth.userID || ''
const apiBase = (cfg.apiBaseUrl || 'https://chat.qqlink.buzz/chat').replace(/\/+$/, '')

if (!token) {
  console.error('auth_test.json 里没有 chatToken，请先登录')
  process.exit(1)
}

// 优先使用调用方提供的真实图片；未提供时使用极小 GIF（合法图片字节）。
const inputPath = process.argv.slice(2).find((arg) => !arg.startsWith('--'))
let fileBuf
let fileName
if (inputPath) {
  fileBuf = readFileSync(inputPath)
  fileName = basename(inputPath)
} else {
  fileBuf = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
  fileName = 'diagnose.gif'
}
const ext = extname(fileName).toLowerCase()
const mime = ext === '.png' ? 'image/png'
  : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
    : ext === '.webp' ? 'image/webp'
      : ext === '.heic' ? 'image/heic'
        : ext === '.heif' ? 'image/heif'
          : 'image/gif'

const deviceId = 'phone_diagnose_00000000'
const operationID = userID || randomBytes(8).toString('hex')

const headers = {
  operationID,
  Version: 'Mac',
  'Terminal-Version': '2.0.19',
  AppType: 'QQLink',
  DeviceId: deviceId,
  deviceid: deviceId,
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) QQLink/2.0.19 Chrome/140.0.0.0 Electron/33 Safari/537.36',
  'Accept-Language': 'zh-CN',
  Accept: 'application/json, text/plain, */*',
  token
}

// 构造 multipart body，字段名 files
const boundary = `----QQLinkFormBoundary${randomBytes(12).toString('hex')}`
const head = Buffer.from(
  `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="files"; filename="${fileName}"\r\n` +
    `Content-Type: ${mime}\r\n\r\n`,
  'utf8'
)
const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8')
const body = Buffer.concat([head, fileBuf, tail])

const fullHeaders = {
  'Content-Type': `multipart/form-data; boundary=${boundary}`,
  'Content-Length': String(body.length),
  ...headers
}

const url = new URL(`${apiBase}/moment/upload/direct`)

console.log('================= 完整请求 =================')
console.log(`POST ${url.toString()} HTTP/1.1`)
console.log(`Host: ${url.host}`)
for (const [k, v] of Object.entries(fullHeaders)) {
  if (k === 'token') {
    console.log(`token: ${showSecret ? v : '[REDACTED]'}   <-- 当前 chatToken（长度=${v.length}）`)
  } else {
    console.log(`${k}: ${v}`)
  }
}
console.log('\n----------------- multipart body 结构 -----------------')
console.log('--boundary: ' + boundary)
console.log(head.toString('utf8').trimEnd())
console.log(`<BINARY file bytes: ${fileBuf.length} bytes, mime=${mime}, filename=${fileName}>`)
console.log(tail.toString('utf8').trimEnd())
console.log(`\n(Content-Length = ${body.length} bytes)\n`)

const isHttps = url.protocol === 'https:'
const mod = isHttps ? https : http
const proxyEnabled = cfg.proxy?.enabled && cfg.proxy?.url
let agent
if (proxyEnabled) {
  const { HttpsProxyAgent } = await import('https-proxy-agent')
  agent = new HttpsProxyAgent(cfg.proxy.url)
}

const req = mod.request(
  {
    hostname: url.hostname,
    port: url.port || (isHttps ? 443 : 80),
    path: url.pathname + url.search,
    method: 'POST',
    headers: fullHeaders,
    agent,
    rejectUnauthorized: false
  },
  (res) => {
    res.setEncoding('utf8')
    let data = ''
    res.on('data', (c) => (data += c))
    res.on('end', () => {
      console.log('================= 完整响应 =================')
      console.log(`HTTP ${res.statusCode} ${res.statusMessage}`)
      console.log('--- 响应头 ---')
      for (const [k, v] of Object.entries(res.headers)) {
        console.log(`${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
      }
      console.log('--- 响应体（完整） ---')
      console.log(data)
    })
  }
)
req.on('error', (e) => {
  console.error('请求失败:', e.message)
})
req.write(body)
req.end()

/** 直接调用 /moment/upload/direct，按 qqlink_im_pc 的 Chat 请求方式上传图片。 */
import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import https from 'node:https'
import { app } from 'electron'
import axios from 'axios'
import { v4 as uuidv4 } from 'uuid'
import { getMachineId } from './api'
import { getClientVersion } from './config'
import { getProxyAgent } from './proxy'

const directRequest = axios.create({
  timeout: 60000,
  proxy: false
})

function mimeOf(fileName: string): string {
  switch (extname(fileName).toLowerCase()) {
    case '.png': return 'image/png'
    case '.jpg':
    case '.jpeg': return 'image/jpeg'
    case '.gif': return 'image/gif'
    case '.webp': return 'image/webp'
    case '.heic': return 'image/heic'
    case '.heif': return 'image/heif'
    default: return 'application/octet-stream'
  }
}

/** 与其他主进程请求保持一致：使用 getClientVersion() 与唯一 operationID */
function buildChatHeaders(token: string, userID?: string): Record<string, string> {
  const deviceId = getMachineId()
  const { version, fullVersion } = getClientVersion()
  const headers: Record<string, string> = {
    operationID: uuidv4(),
    Version: fullVersion,
    'Terminal-Version': version,
    AppType: 'QQLink',
    DeviceId: deviceId,
    deviceid: deviceId,
    'User-Agent':
      `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ` +
      `(KHTML, like Gecko) ${app.getName() || 'QQLink'}/${version} ` +
      `Chrome/140.0.0.0 Electron/${process.versions.electron} Safari/537.36`,
    'Accept-Language': 'zh-CN',
    Accept: 'application/json, text/plain, */*',
    token
  }
  if (userID) {
    headers.userId = userID
  }
  return headers
}

function extractError(data: unknown): string {
  if (!data || typeof data !== 'object') return String(data ?? '')
  const body = data as Record<string, unknown>
  return String(body.errMsg ?? body.message ?? JSON.stringify(data))
}

function extractUrl(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined
  const body = data as Record<string, any>
  const payload = body.data && typeof body.data === 'object' ? body.data : body
  const first = Array.isArray(payload.urls) ? payload.urls[0] : undefined
  const url = typeof first === 'string' ? first : first?.url
  return typeof url === 'string' && url ? url : undefined
}

export interface UploadImageFileInput {
  filePath: string
  baseUrl: string
  token: string
  userID?: string
}

/**
 * 临时写死的上传结果（占位）。
 *
 * 后端尚未放行 Cloudflare 对大体积 multipart 的拦截，真实上传大图会 403。
 * 在此之前，上传直接返回这张固定图片，保证 H5 正常走完上传流程。
 * 后端配好后，把这个常量改成空字符串 ''，即可自动恢复真实上传。
 */
const MOCK_UPLOAD_URL: string = ''

/** 通过 Chat 接口一次性上传，表单字段固定为 files。 */
export async function uploadImageFile({
  filePath,
  baseUrl,
  token,
  userID
}: UploadImageFileInput): Promise<{ url: string }> {
  if (MOCK_UPLOAD_URL) {
    console.log(`[Upload] 使用临时写死图片地址: ${MOCK_UPLOAD_URL}`)
    return { url: MOCK_UPLOAD_URL }
  }

  const fileBuffer = await readFile(filePath)
  const fileName = basename(filePath)
  const form = new FormData()
  form.append('files', new Blob([fileBuffer], { type: mimeOf(fileName) }), fileName)

  const agent = getProxyAgent()
  let response
  try {
    response = await directRequest.post(
      `${baseUrl.replace(/\/+$/, '')}/moment/upload/direct`,
      form,
      {
        headers: buildChatHeaders(token, userID),
        httpsAgent: agent || new https.Agent({ rejectUnauthorized: false }),
        httpAgent: agent || undefined,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
        validateStatus: () => true
      }
    )
  } catch (error: any) {
    throw new Error(`/moment/upload/direct 网络错误: ${error?.message || error}`)
  }

  if (response.status < 200 || response.status >= 300) {
    const body = typeof response.data === 'string' ? response.data.slice(0, 1000) : response.data
    throw new Error(`/moment/upload/direct HTTP ${response.status}: ${extractError(body)}`)
  }

  const body = response.data as Record<string, any>
  if (body?.errCode !== undefined && body.errCode !== 0) {
    throw new Error(`/moment/upload/direct 失败: ${extractError(body)}`)
  }
  const url = extractUrl(body)
  if (!url) throw new Error(`/moment/upload/direct 未返回 url: ${JSON.stringify(body)}`)
  return { url }
}

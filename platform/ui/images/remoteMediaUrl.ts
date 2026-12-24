/**
 * 博主帖外链预览图的「引用」契约（渲染层与主进程共用，纯函数、无 node 依赖）。
 *
 * 渲染层只拼 `app-image://remote-media/<base64url(https 预览图 URL)>`，不直接请求外链；
 * 主进程用 `parseRemoteMediaImageUrl()` 解回原始 https URL 后再做 host allowlist 与取图。
 * 这里只校验 URL 形状：https、标准端口、无凭据、长度上限；host 白名单归主进程（取图通道）。
 */
import { generatedImageUrlScheme } from './generatedImageUrl'

export const remoteMediaImageUrlHost = 'remote-media'
/** 预览图 URL 的长度上限；再长的地址不进入 app-image 引用（也不进入主进程取图）。 */
export const remoteMediaImageUrlMaxLength = 2048

function normalizeRemoteMediaTarget(value: string): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > remoteMediaImageUrlMaxLength) {
    return null
  }
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:') return null
  if (parsed.username !== '' || parsed.password !== '') return null
  if (parsed.port !== '') return null
  if (parsed.hostname === '') return null
  return parsed.href
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function decodeBase64Url(value: string): Uint8Array | null {
  if (value.length === 0 || !/^[A-Za-z0-9_-]+$/.test(value)) return null
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4)
  try {
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return bytes
  } catch {
    return null
  }
}

export function buildRemoteMediaImageUrl(previewUrl: string): string | null {
  const target = normalizeRemoteMediaTarget(previewUrl)
  if (target === null) return null
  const encoded = encodeBase64Url(new TextEncoder().encode(target))
  return `${generatedImageUrlScheme}://${remoteMediaImageUrlHost}/${encoded}`
}

export function parseRemoteMediaImageUrl(url: string): string | null {
  if (typeof url !== 'string') return null
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== `${generatedImageUrlScheme}:`) return null
  if (parsed.hostname !== remoteMediaImageUrlHost) return null
  if (parsed.username !== '' || parsed.password !== '' || parsed.port !== '') return null
  if (parsed.search !== '' || parsed.hash !== '') return null
  const segments = parsed.pathname.split('/').filter(Boolean)
  if (segments.length !== 1) return null
  const bytes = decodeBase64Url(segments[0])
  if (bytes === null) return null
  let decoded: string
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
  return normalizeRemoteMediaTarget(decoded)
}

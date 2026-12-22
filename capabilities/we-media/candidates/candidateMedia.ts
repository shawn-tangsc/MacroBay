import { join } from 'node:path'

import { getPlatformFetch } from '@platform/network/platformFetch'
import {
  readPublicPage,
  readPublicResource,
  type PublicPageReadResult,
  type PublicResourceReadInput,
  type PublicResourceReadResult
} from '@platform/network/publicPageReader'
import {
  contentAddressedBlobPolicy,
  createContentAddressedBlobStore,
  type ContentAddressedBlobStore,
  type ReadContentAddressedBlobResult
} from '@platform/storage/contentAddressedBlobs'

/**
 * 候选初读的图片/链接读取端口（S3）。
 * - 图片：平台 `readPublicResource`（与 `readPublicPage` 同一套 SSRF/逐跳重定向/超时/字节守卫）
 *   + 字节头嗅探 png/jpeg/webp，落 `contentAddressedBlobs`（we-media 专属目录），失败按原因码回，
 *   不猜、不降级存外链、不写 base64 到日志；
 * - 链接：平台 `readPublicPage`（只收文本；8s/512KB/20k 字符/3 跳默认守卫），失败按原因码回；
 * - 渲染层不接外网 `<img>`，真实图片页展示沿用 S2 占位（只读引用通道后续）。
 */
export type CandidateImageDownload =
  | Readonly<{ state: 'stored'; fileRef: string; mime: string; byteLength: number }>
  | Readonly<{ state: 'failed'; reasonCode: string }>

export type CandidateMediaPort = Readonly<{
  downloadImage: (url: string) => Promise<CandidateImageDownload>
  readImage: (fileRef: string) => Promise<ReadContentAddressedBlobResult>
  readLink: (url: string) => Promise<PublicPageReadResult>
}>

let currentPort: CandidateMediaPort | undefined

export function setCandidateMediaPort(port: CandidateMediaPort | undefined): void {
  currentPort = port
}

export function currentCandidateMediaPort(): CandidateMediaPort | undefined {
  return currentPort
}

function baseTypeOf(contentType: string): string {
  return contentType.split(';')[0]?.trim().toLowerCase() ?? ''
}

/** 只收 png/jpeg/webp 的声明类型；真实类型还要看字节头（防声明成 image/png 的 HTML/SVG）。 */
function isAcceptedImageContentType(contentType: string): boolean {
  const type = baseTypeOf(contentType)
  return type === 'image/png' || type === 'image/jpeg' || type === 'image/jpg' || type === 'image/pjpeg' || type === 'image/webp'
}

/** 按字节头嗅探：PNG/JPEG/WebP 之外一律不落库（SVG/HTML/octet-stream 假图都拒）。 */
export function sniffImageMime(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | undefined {
  const at = (index: number): number => bytes[index] ?? -1
  if (bytes.length >= 8
    && at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47
    && at(4) === 0x0d && at(5) === 0x0a && at(6) === 0x1a && at(7) === 0x0a) return 'image/png'
  if (bytes.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg'
  if (bytes.length >= 12 && at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46
    && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return 'image/webp'
  return undefined
}

export type CandidateMediaInput = Readonly<{
  dataDir?: string
  blobStore?: ContentAddressedBlobStore
  fetch?: typeof fetch
  readResource?: (input: PublicResourceReadInput) => Promise<PublicResourceReadResult>
  readPage?: typeof readPublicPage
}>

export function createCandidateMediaPort(input: CandidateMediaInput): CandidateMediaPort {
  const fetchOf = (): typeof fetch => input.fetch ?? getPlatformFetch()
  const readResource = input.readResource ?? readPublicResource
  const readPage = input.readPage ?? readPublicPage
  const blobStore = input.blobStore ?? createContentAddressedBlobStore({
    directory: join(input.dataDir ?? '', 'we-media-candidate-images')
  })
  return Object.freeze({
    async downloadImage(url) {
      const fetched = await readResource({
        fetch: fetchOf(),
        url,
        maxBytes: contentAddressedBlobPolicy.maxBytes,
        acceptContentType: isAcceptedImageContentType
      })
      if (fetched.state !== 'available') return { state: 'failed', reasonCode: fetched.failureCode }
      const mime = sniffImageMime(fetched.bytes)
      if (mime === undefined) return { state: 'failed', reasonCode: 'unsupported-image-type' }
      const written = await blobStore.write({ bytes: fetched.bytes, mime })
      if (!written.ok) return { state: 'failed', reasonCode: written.reasonCode }
      return { state: 'stored', fileRef: written.fileRef, mime: written.mime, byteLength: written.byteLength }
    },
    readImage: (fileRef) => blobStore.read(fileRef),
    readLink: (url) => readPage({ fetch: fetchOf(), url })
  })
}

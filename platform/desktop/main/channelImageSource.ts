import { sniffImageMime } from '../../channels/channelImageDelivery'
import type { BriefingPosterReadOutcome } from '../../channels/briefingPosterReadRegistry'

/**
 * 出站图片的读盘入口：只剩日报简报海报一种来源（旧助手消息图片随助手平台退役）。
 * 调用方只给记录里的 `contentHash`，给不出路径或「当前版次」。
 */
export type ChannelImageSourceRequest = { kind: 'briefing-poster'; contentHash: string }

export type ChannelImageSourceResult =
  | { ok: true; mime: string; bytes: Uint8Array }
  | { ok: false; code: 'delivery-image-unavailable' | 'delivery-image-source-not-allowed'; detail: string }

export type ChannelImageSource = {
  resolve: (input: ChannelImageSourceRequest) => Promise<ChannelImageSourceResult>
}

export function createChannelImageSource(deps: {
  /** 简报海报的只读取图入口（海报表与存储归简报线）；没装时那一支一律「没有」，不猜。 */
  readBriefingPoster?: (contentHash: string) => Promise<BriefingPosterReadOutcome>
}): ChannelImageSource {
  return {
    async resolve(input) {
      // 按记录里的内容 hash 取，绝不按目录、也绝不按「当前版次」（方案 §12.3）。
      if (deps.readBriefingPoster === undefined) {
        return { ok: false, code: 'delivery-image-unavailable', detail: 'poster-reader-unavailable' }
      }
      let poster: BriefingPosterReadOutcome
      try {
        poster = await deps.readBriefingPoster(input.contentHash)
      } catch {
        // 读入口自己抛了：仍是「拿不到」，不许冒充「这张图不许发」。
        return { ok: false, code: 'delivery-image-unavailable', detail: 'read-failed' }
      }
      if (!poster.ok) {
        // 「行不在」= 这一版没有海报（来源对不上）；「行在读不出」= 图拿不到。两种处境两种码。
        return poster.code === 'poster-not-found'
          ? { ok: false, code: 'delivery-image-source-not-allowed', detail: 'poster-not-found' }
          : { ok: false, code: 'delivery-image-unavailable', detail: poster.detail }
      }
      // 真实格式以字节为准：认不出就交回声明值，投递层仍会按字节判。
      return { ok: true, mime: sniffImageMime(poster.bytes) ?? poster.mime, bytes: poster.bytes }
    }
  }
}

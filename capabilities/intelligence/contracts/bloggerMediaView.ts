/**
 * 博主帖媒体（payload `media` 与只读视图 `BloggerPostView.media` 共用的唯一形状）。
 *
 * - `photo`：`previewUrl` 是原图；`video|gif`：`previewUrl` 是封面缩略图（不内嵌播放，点击原帖）。
 * - 只接受白名单 HTTPS 图片域（当前 `pbs.twimg.com`）；不带 mp4/video.twimg.com 地址。
 * - 最多 4 条：适配器写入前截断，读口再防御性校验/截断；坏条目逐条丢弃，不影响帖子正文。
 */
export type BloggerMediaView = Readonly<{
  kind: 'photo' | 'video' | 'gif'
  previewUrl: string
  width?: number
  height?: number
  altText?: string
}>

import rabbitUrl from './assets/agent-rabbit.jpg'
import roosterUrl from './assets/agent-rooster.jpg'

import type { AnalysisPosterBadgeKey } from './analysisPosterBadges'

/**
 * 哪些生肖用**真头像**（用户 2026-12-06 20:0x：「鸡、兔的头像可以给我换成 agent 的头像了」）。
 *
 * 图源是仓库里已有的那两张（`assets/brand/agent-rooster.jpg` / `agent-rabbit.jpg`，512×512、
 * 45–48 KB）：DSH 侧 bot 头像用的就是同一张字节，这里只是复制进渲染层的资源目录供 Vite 打包，
 * **不另画、不用 emoji 代替**。
 *
 * 只登记用户点名要换的这两枚：其余十枚仍是 emoji（同一张表里 `emoji` 不变）。
 * 将来要全换，只改这一张表——组件不认生肖名，只认这里有没有图。
 */
export const analysisZodiacBadgeImageByKey: Readonly<Partial<Record<AnalysisPosterBadgeKey, string>>> =
  Object.freeze({
    // 酉鸡：定时盘口
    scheduledOpen: roosterUrl,
    // 卯兔：每日简报
    dailyBriefing: rabbitUrl
  })

/** 这枚生肖有没有真头像；没有就由组件退回 emoji（这一层不猜、不兜底画图）。 */
export function analysisZodiacBadgeImageOf(key: AnalysisPosterBadgeKey): string | undefined {
  return analysisZodiacBadgeImageByKey[key]
}

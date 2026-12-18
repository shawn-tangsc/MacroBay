import dogUrl from '@avatars/zodiac-dog.jpg'
import dragonUrl from './assets/agent-dragon.jpg'
import goatUrl from './assets/agent-goat.jpg'
import monkeyUrl from './assets/agent-monkey.jpg'
import oxUrl from './assets/agent-ox.jpg'
import rabbitUrl from './assets/agent-rabbit.jpg'
import ratUrl from './assets/agent-rat.jpg'
import roosterUrl from './assets/agent-rooster.jpg'
import tigerUrl from './assets/agent-tiger.jpg'

import type { AnalysisPosterBadgeKey } from './analysisPosterBadges'

/**
 * 十二生肖徽记的**真头像**（用户 2026-12-06 20:0x：「鸡、兔的头像换成 agent 的头像」，
 * 20:3x：「帮我把 12 生肖殿的头像都换了」）。
 *
 * 图源是产品角色包里的那 12 张（`products/market-intelligence/desktop/pages/intelligence/assets/agent-<animal>.jpg`，512×512、35–48 KB）：
 * DSH 侧 bot 头像用的就是同一批字节，这里复制进渲染层资源目录供打包，**不另画、不用 emoji 顶**。
 *
 * 键是**徽记键**（时间轴／卡片／详情共用的那份闭集），不是动物名——同一种动物可能挂两枚徽记
 * （未羊挂 etf-flows 与 capital、戌狗挂 open-interest 与 funding-rate、辰龙挂 macro-calendar 与
 * ust-rates），图相同、色 token 各自一枚。对应关系与 `analysisPosterModuleBadges` 里的 emoji 一致：
 *
 * | 徽记键 | 生肖 | 图片 |
 * |---|---|---|
 * | market-state | 子鼠 | rat |
 * | news-sentiment | 申猴 | monkey |
 * | macro-calendar / ust-rates | 辰龙 | dragon |
 * | etf-flows / capital | 未羊 | goat |
 * | open-interest / funding-rate | 戌狗 | dog |
 * | fear-greed | 寅虎 | tiger |
 * | scheduledOpen | 酉鸡 | rooster |
 * | dailyBriefing | 卯兔 | rabbit |
 * | calendarBroadcast | 丑牛 | ox |
 *
 * 亥猪／午马／巳蛇三张图**不进这张表**：它们对应的角色还没有生产者，徽记表里没有可挂的键，
 * 挂上去就是死键（既有口径：不造挂不上的死键）。角色真产生运行那一天，键与图一起加。
 *
 * 判不出来的两档（`readerRerun`、`unknown`）**故意不在表里**：虚线圈本身就表达「判不出来」，
 * 贴一张脸等于替读者猜了来源。
 */
export const analysisZodiacBadgeImageByKey: Readonly<Partial<Record<AnalysisPosterBadgeKey, string>>> =
  Object.freeze({
    'market-state': ratUrl,
    'news-sentiment': monkeyUrl,
    'macro-calendar': oxUrl,
    'ust-rates': dragonUrl,
    'etf-flows': goatUrl,
    capital: goatUrl,
    'open-interest': dogUrl,
    'funding-rate': dogUrl,
    'fear-greed': tigerUrl,
    scheduledOpen: roosterUrl,
    dailyBriefing: rabbitUrl,
    calendarBroadcast: oxUrl
  })

/** 这枚生肖有没有真头像；没有就由组件退回 emoji（这一层不猜、不兜底画图）。 */
export function analysisZodiacBadgeImageOf(key: AnalysisPosterBadgeKey): string | undefined {
  return analysisZodiacBadgeImageByKey[key]
}

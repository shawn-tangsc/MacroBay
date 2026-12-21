/**
 * 殿与首页真实模式的 14 张头像登记（渲染层）：12 生肖 + 主理人（chief）+ 对外频道（channel-bot）。
 *
 * 12 张生肖头像随各自能力包（`capabilities/<name>/ui/assets/*.png`，经能力公开入口导出）；
 * 主理人与对外频道用通用层 `assets/avatars`。壳按 agentId 取，缺了退化色环、不编图。
 * 注册由产品 manifest 的 `rendererBootModules` 声明，壳启动时统一 import() 求值（首页冷启动也生效）；
 * `AnalysisHallNode.tsx` 的 import 保留，打开产品页时照样已注册。
 */
import chiefUrl from '@avatars/chief-avatar.jpg'
import masterUrl from '@avatars/founder-avatar.jpg'
import { BRIEFING_AGENT_AVATAR_URL as rabbitUrl } from '@capabilities/briefing/ui'
import { DERIVATIVES_AGENT_AVATAR_URL as dogUrl } from '@capabilities/derivatives/ui'
import { EVENT_WATCH_AGENT_AVATAR_URL as oxUrl } from '@capabilities/event-watch/ui'
import { FUNDS_LEDGER_AGENT_AVATAR_URL as goatUrl } from '@capabilities/funds-ledger/ui'
import { INTELLIGENCE_AGENT_AVATAR_URL as monkeyUrl } from '@capabilities/intelligence/ui'
import { MACRO_RESEARCH_AGENT_AVATAR_URL as dragonUrl } from '@capabilities/macro-research/ui'
import { MARKET_OPEN_AGENT_AVATAR_URL as roosterUrl } from '@capabilities/market-open/ui'
import { MARKET_WATCH_AGENT_AVATAR_URL as ratUrl } from '@capabilities/market-watch/ui'
import { RETROSPECT_AGENT_AVATAR_URL as horseUrl } from '@capabilities/retrospect/ui'
import { SENTIMENT_AGENT_AVATAR_URL as tigerUrl } from '@capabilities/sentiment/ui'
import { TRADING_DESK_AGENT_AVATAR_URL as pigUrl } from '@capabilities/trading-desk/ui'
import { WE_MEDIA_AGENT_AVATAR_URL as snakeUrl } from '@capabilities/we-media/ui'
import { registerAgentAvatarUrls } from '@platform/agent-hall/desktop/avatarUrls'

export const AGENT_HALL_AVATAR_URLS: Readonly<Record<string, string>> = Object.freeze({
  'zodiac-rat': ratUrl,
  'zodiac-ox': oxUrl,
  'zodiac-tiger': tigerUrl,
  'zodiac-rabbit': rabbitUrl,
  'zodiac-dragon': dragonUrl,
  'zodiac-snake': snakeUrl,
  'zodiac-horse': horseUrl,
  'zodiac-goat': goatUrl,
  'zodiac-monkey': monkeyUrl,
  'zodiac-rooster': roosterUrl,
  'zodiac-dog': dogUrl,
  'zodiac-pig': pigUrl,
  chief: chiefUrl,
  'channel-bot': masterUrl
})

registerAgentAvatarUrls(AGENT_HALL_AVATAR_URLS)

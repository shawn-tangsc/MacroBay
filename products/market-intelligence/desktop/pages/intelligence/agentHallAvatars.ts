/**
 * 殿与首页真实模式的 14 张头像登记（渲染层）：12 生肖 + 主理人（chief）+ 对外频道（channel-bot）。
 *
 * 图源用产品首页那批 `assets/home/*.png`（14 张静态 import，打包后路径才可靠）；壳按 agentId 取，
 * 缺了退化色环、不编图。注册由产品 manifest 的 `rendererBootModules` 声明，壳启动时统一 import()
 * 求值（首页冷启动也生效）；`AnalysisHallNode.tsx` 的 import 保留，打开产品页时照样已注册。
 */
import chiefUrl from './assets/home/chief.png'
import dogUrl from './assets/home/dog.png'
import dragonUrl from './assets/home/dragon.png'
import { FUNDS_LEDGER_AGENT_AVATAR_URL as goatUrl } from '@capabilities/funds-ledger/ui'
import horseUrl from './assets/home/horse.png'
import masterUrl from './assets/home/master.png'
import monkeyUrl from './assets/home/monkey.png'
import oxUrl from './assets/home/ox.png'
import pigUrl from './assets/home/pig.png'
import rabbitUrl from './assets/home/rabbit.png'
import roosterUrl from './assets/home/rooster.png'
import { MARKET_WATCH_AGENT_AVATAR_URL as ratUrl } from '@capabilities/market-watch/ui'
import snakeUrl from './assets/home/snake.png'
import tigerUrl from './assets/home/tiger.png'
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

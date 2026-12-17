/**
 * 殿与首页真实模式的 14 张头像登记（渲染层）：12 生肖 + 主理人（chief）+ 对外频道（channel-bot）。
 *
 * 图源用产品首页那批 `assets/home/*.png`（14 张静态 import，打包后路径才可靠）；壳按 agentId 取，
 * 缺了退化色环、不编图。**本文件必须在会被求值的页面模块里 import**（`AnalysisHallNode.tsx`）——
 * 只写文件不被 import 等于表永远是空的（2026-12-18 H 阶段验收阻断 1）。
 */
import chiefUrl from './assets/home/chief.png'
import dogUrl from './assets/home/dog.png'
import dragonUrl from './assets/home/dragon.png'
import goatUrl from './assets/home/goat.png'
import horseUrl from './assets/home/horse.png'
import masterUrl from './assets/home/master.png'
import monkeyUrl from './assets/home/monkey.png'
import oxUrl from './assets/home/ox.png'
import pigUrl from './assets/home/pig.png'
import rabbitUrl from './assets/home/rabbit.png'
import ratUrl from './assets/home/rat.png'
import roosterUrl from './assets/home/rooster.png'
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

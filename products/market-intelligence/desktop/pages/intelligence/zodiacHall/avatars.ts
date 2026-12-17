/**
 * 殿用的 12 张头像（用户 2026-12-11：网格里要真头像，不要 emoji）。
 *
 * 图源是仓库里那套 `docs/assets/agents/<key>.png`（144×144 RGBA 透明底，14 张里的 12 只生肖）；
 * 每个都走 **静态 import**（与 FearGreedDial 同一种写法），不用运行时拼路径——打包后路径才可靠。
 * 组件自己的 assets 目录这次不复制：同一份图只留一个来源，避免两份漂移。
 */
import dogUrl from '../../../../../../docs/assets/agents/dog.png'
import dragonUrl from '../../../../../../docs/assets/agents/dragon.png'
import goatUrl from '../../../../../../docs/assets/agents/goat.png'
import horseUrl from '../../../../../../docs/assets/agents/horse.png'
import monkeyUrl from '../../../../../../docs/assets/agents/monkey.png'
import oxUrl from '../../../../../../docs/assets/agents/ox.png'
import pigUrl from '../../../../../../docs/assets/agents/pig.png'
import rabbitUrl from '../../../../../../docs/assets/agents/rabbit.png'
import ratUrl from '../../../../../../docs/assets/agents/rat.png'
import roosterUrl from '../../../../../../docs/assets/agents/rooster.png'
import snakeUrl from '../../../../../../docs/assets/agents/snake.png'
import tigerUrl from '../../../../../../docs/assets/agents/tiger.png'
import chiefUrl from '../../../../../../docs/assets/agents/chief.png'
import { registerAgentAvatarUrls } from '@platform/agent-hall/desktop/avatarUrls'

const BY_ACTOR: Readonly<Record<string, string>> = Object.freeze({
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
  // 殿列表里的「小道童 · 测试群能力」一行用主理人的真头像（用户 2026-12-13）。
  chief: chiefUrl
})

// B2：把这张表登记进平台的头像 URL 表——壳按 agentId 取，不 import 产品资源；
// 产品内的旧调用仍走 actorAvatarOf（B2 迁 UI 后一起删）。
registerAgentAvatarUrls(BY_ACTOR)

/** 某只生肖的头像地址；不是十二生肖（或没有图）就返回 undefined，由调用方退化。 */
export function actorAvatarOf(actorKey: string): string | undefined {
  return BY_ACTOR[actorKey]
}

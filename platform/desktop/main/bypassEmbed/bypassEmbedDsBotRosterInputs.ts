/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 接线层：读 bot 存档、读映射表、拼 Chief 的改名/人设，产出一份**完整**的 roster 入参。
 *
 * 单独成模块的两个理由：那个文件已到 500 行上限；2026-12-05 真机的 bug 正是「接线漏传」，
 * 分开之后用例可以直接断言「这些键一个都不能少」，而不是只能断言"调用了某个函数"。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  CHIEF_LEGACY_NAME,
  CHIEF_NAME,
  buildChiefInstructions,
  buildRosterPlans,
  ensureDsBotRoster,
  readBotNames,
  readRosterMap,
  writeRosterMap,
  type RosterMap
} from './bypassEmbedDsBotRoster'

export { CHIEF_NAME }

/** 从 bot 存档读出接线要用的「已有 bot 详情」；读不到返回空数组。 */
export function readBotsForRoster(dshHome: string): Array<{
  id: string
  name: string
  instructions: string
  avatarImage?: string
  agentPreset?: string
}> {
  try {
    const parsed = JSON.parse(readFileSync(join(dshHome, 'bot', 'state.json'), 'utf8')) as {
      bots?: Record<string, { id?: unknown; name?: unknown; instructions?: unknown; avatar?: { image?: unknown }; agentPreset?: unknown }>
    }
    return Object.values(parsed.bots ?? {}).flatMap((bot) => {
      if (typeof bot.id !== 'string' || typeof bot.name !== 'string') return []
      return [{
        id: bot.id,
        name: bot.name,
        instructions: typeof bot.instructions === 'string' ? bot.instructions : '',
        ...(typeof bot.avatar?.image === 'string' ? { avatarImage: bot.avatar.image } : {}),
        ...(typeof bot.agentPreset === 'string' ? { agentPreset: bot.agentPreset } : {})
      }]
    })
  } catch {
    return []
  }
}

/**
 * 「接线该传哪些入参」收成纯函数：composition 只调它，用例直接断言键都在。
 * 2026-12-05：接线漏传 existingBots，Chief 的改名/人设/头像/清预设全部静默跳过。
 */
export function buildRosterRunInput(input: {
  dshHome: string
  root: string
  url: string
  sharedWriting: string
  fetchImpl: typeof fetch
  sessionExists: (botId: string) => boolean
  chiefAvatar?: { dataUrl: string }
}): Parameters<typeof ensureDsBotRoster>[0] {
  return {
    url: input.url,
    plans: buildRosterPlans({ sharedWriting: input.sharedWriting }),
    existingNames: readBotNames(input.dshHome),
    existingBots: readBotsForRoster(input.dshHome),
    rosterMap: readRosterMap(input.root),
    onRosterMap: (map) => writeRosterMap(input.root, map),
    chiefInstructions: buildChiefInstructions({ sharedWriting: input.sharedWriting }),
    chiefRename: { from: CHIEF_LEGACY_NAME, to: CHIEF_NAME },
    fetchImpl: input.fetchImpl,
    sessionExists: input.sessionExists,
    ...(input.chiefAvatar === undefined ? {} : { chiefAvatar: input.chiefAvatar })
  }
}

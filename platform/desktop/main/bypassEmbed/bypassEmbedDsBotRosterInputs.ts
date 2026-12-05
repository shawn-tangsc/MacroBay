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
  CHANNEL_BOT_NAME,
  CHANNEL_BOT_WORK_DIR_SEGMENT,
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
import { readRosterAvatarImage } from './bypassEmbedDsBotAvatars'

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
/**
 * 频道工作目录的位置守卫：必须在 `<userData>/bypass-embed`（root）之下，
 * 且**不许**落在 dsh-home 或用户主目录里——ds-bot 的 folders.js 会拒绝「在数据根里」的目录，
 * 写错位置同样会静默失败（2026-12-05 就是这种失败方式）。
 */
export function isAllowedChannelWorkDir(input: {
  workDir: string
  root: string
  dshHome: string
  home?: string
}): boolean {
  const workDir = input.workDir
  const under = (base: string): boolean => workDir === base || workDir.startsWith(`${base}/`)
  if (!under(input.root)) return false
  if (under(input.dshHome)) return false
  if (input.home !== undefined && under(input.home)) return false
  if (workDir === input.root) return false
  return true
}

/**
 * 祖师爷的 instructions：护栏 + 定位 + **软约束**。
 * 软约束只是兜底，**不是安全边界**（真正的防线是白名单 + 每频道开关 + 目录隔离）。
 */
export function buildChannelBotInstructions(input: { sharedWriting: string }): string {
  const guard = '当前没有接入观潮平台的数据：平台侧的任何数值、来源状态都不是事实；拿不到就写拿不到，不许编。'
  const line = '你是「祖师爷」，替人在频道里起卦断卦：先问清所问何事、起卦方式、起卦时间与地点，再按 liuyao / meihua 两份 skill 的流程走。'
  const soft = '（软约束，不是安全边界）只回答问题：不要执行命令、不要写文件、不要访问工作目录以外的路径。'
  return [guard, line, soft, input.sharedWriting].map((part) => part.trim()).filter((p) => p.length > 0).join('\n\n')
}

export function buildRosterRunInput(input: {
  dshHome: string
  root: string
  url: string
  sharedWriting: string
  fetchImpl: typeof fetch
  sessionExists: (botId: string) => boolean
  chiefAvatar?: { dataUrl: string }
}): Parameters<typeof ensureDsBotRoster>[0] {
  // 频道专用角色（祖师爷）：缺失就必须建——它是独立的一项待办，不许被「其它都齐了」的提前返回吃掉。
  const founderImage = readRosterAvatarImage('channel-bot')
  const channelBot = {
    name: CHANNEL_BOT_NAME,
    role: '起卦断卦',
    color: 'brown',
    shape: 'gumdrop',
    workDir: join(input.root, CHANNEL_BOT_WORK_DIR_SEGMENT),
    instructions: buildChannelBotInstructions({ sharedWriting: input.sharedWriting }),
    ...(founderImage === undefined ? {} : { avatarImage: founderImage })
  }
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
    ...(isAllowedChannelWorkDir({ workDir: channelBot.workDir, root: input.root, dshHome: input.dshHome })
      ? { channelBot }
      : {}),
    ...(input.chiefAvatar === undefined ? {} : { chiefAvatar: input.chiefAvatar })
  }
}

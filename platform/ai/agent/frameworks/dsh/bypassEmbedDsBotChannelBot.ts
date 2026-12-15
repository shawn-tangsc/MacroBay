/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 频道专用角色（祖师爷）的创建段：mkdir + create-bot + **四个失败分支都留日志**。
 *
 * 从 `bypassEmbedDsBotRosterRun` 拆出来（该文件到 450 行就按职责拆，不压注释换行数）。
 *
 * 两条真机教训（2026-12-05）：
 * 1. `workDir` 不存在 → ds-bot 的 cleanWorkDir() 直接抛「There is no folder at …」，create-bot 必被拒；
 *    所以目录必须自己建，否则换台机器就是静默失败。
 * 2. 只打成功日志 = 被拒时「什么都没发生」；四条失败路径（无响应 / 非 200 / ok:false / 无 id）
 *    一条都不许静默，且要带服务端原文。
 */

import { mkdirSync } from 'node:fs'

import { BYPASS_DS_BOT_MODEL } from './bypassEmbedDsBot.ts'

/**
 * 祖师爷要挂的技能目录（产品技能目录下的目录名，也就是共享能力名）。
 * instructions 里「按 liuyao / meihua 两份 skill 的流程走」引用的就是这两本；
 * 挂载由 roster 的 `mountRosterSkills` 走 capability-save + bot-capability，
 * 不再只写在 preset 里（花名册 Bot 不用 preset）。
 */
export const CHANNEL_BOT_SKILL_DIRS: readonly string[] = Object.freeze(['liuyao', 'meihua'])

export type ChannelBotSpec = {
  name: string
  role: string
  color: string
  instructions: string
  workDir: string
  avatarImage?: string
  shape: string
  /** 这只 bot 要挂的技能目录；缺省按 CHANNEL_BOT_SKILL_DIRS 算。 */
  skillDirs?: readonly string[]
}

export type ChannelBotResult =
  | { kind: 'created'; botId: string }
  | { kind: 'refused'; stage: string; detail: string }
  | { kind: 'workdir-failed'; detail: string }

export async function createChannelBot(input: {
  spec: ChannelBotSpec
  post: (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>
}): Promise<ChannelBotResult> {
  try {
    mkdirSync(input.spec.workDir, { recursive: true })
  } catch (error) {
    return { kind: 'workdir-failed', detail: error instanceof Error ? error.message : String(error) }
  }

  const response = await input.post('create-bot', {
    name: input.spec.name,
    role: input.spec.role,
    color: input.spec.color,
    avatar: input.spec.avatarImage === undefined ? { shape: input.spec.shape } : { image: input.spec.avatarImage },
    model: BYPASS_DS_BOT_MODEL,
    workDir: input.spec.workDir,
    instructions: input.spec.instructions
  })
  if (response === null) return { kind: 'refused', stage: 'request', detail: 'no response' }
  if (response.status !== 200) {
    const text = await response.text().catch(() => '')
    return { kind: 'refused', stage: 'status', detail: `${response.status} ${text.slice(0, 400)}`.trim() }
  }
  const body = (await response.json().catch(() => ({}))) as { ok?: unknown; error?: { message?: unknown }; value?: { id?: unknown } }
  if (body.ok !== true) {
    return {
      kind: 'refused',
      stage: 'refused',
      detail: typeof body.error?.message === 'string' ? body.error.message : 'create-bot refused'
    }
  }
  const botId = typeof body.value?.id === 'string' ? body.value.id : ''
  if (botId === '') return { kind: 'refused', stage: 'no-id', detail: 'create-bot returned no id' }
  return { kind: 'created', botId }
}

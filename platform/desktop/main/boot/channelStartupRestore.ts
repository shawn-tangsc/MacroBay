/**
 * 通道运行时的启动恢复：**挂载之后在后台跑**（为什么不等它，见 `desktopBootSequence.ts`）。
 *
 * 这里只搬调用顺序与参数映射，判据一个字没改：围栏、进程内放行、审计码都由 `bootChannelRuntimes`
 * 自己决定。六种适配器的 `start` 映射与原来 `app.ts` 里那串三元完全一致——**未知类型落到 telegram**，
 * 这条也照搬，不在搬家的同时改行为。
 */
import type { ChannelManagementRepository } from '../../../ai/agent-platform/channels/ChannelManagementRepository'
import type { SlackRuntimeRepository } from '../../../ai/agent-platform/channels/slack/SlackRuntimeRepository'
import type { TelegramOffsetRepository } from '../../../ai/agent-platform/channels/telegram/TelegramOffsetRepository'
import type { AgentChannelType } from '../../../ai/agent-platform/schemas/channelSchemas'
import { markBootStep } from '../../window/bootMarks'
import { bootChannelRuntimes } from '../channelBootFence'

/** 六个适配器的运行时入口：只用到 `start`，返回值（布尔或带原因的结果对象）不看。 */
export type ChannelRuntimeStarter = {
  start: (channelId: string, generation: number, token: string) => Promise<unknown>
}

export type ChannelStartupRestoreOptions = {
  repository: ChannelManagementRepository
  adapterRegistry: { canEnable: (type: AgentChannelType) => boolean }
  retainAcceptance: (type: AgentChannelType) => void
  slackRuntimeRepository: SlackRuntimeRepository
  telegramOffsetRepository: TelegramOffsetRepository
  runtimeStarters: Readonly<Record<ChannelRuntimeKind, ChannelRuntimeStarter>>
  resumeRequested: () => Promise<void>
  now?: () => string
}

export type ChannelRuntimeKind = 'slack' | 'feishu' | 'qq' | 'discord' | 'wechat' | 'telegram'

export async function restoreChannelRuntimesAfterWindow(options: ChannelStartupRestoreOptions): Promise<void> {
  const now = options.now ?? (() => new Date().toISOString())

  markBootStep('channels.boot-runtimes', 'start')
  await bootChannelRuntimes({
    active: options.repository.activeRuntimeChannels(now()),
    readType: (channelId) => options.repository.channelType(channelId),
    canEnable: (type) => options.adapterRegistry.canEnable(type),
    fenceKeepingIntent: (channelId, at) => options.repository.fenceRuntimeGenerationKeepingIntent(channelId, at),
    disableGeneration: (channelId, generation, at) =>
      options.repository.disableRuntimeGeneration(channelId, generation, at),
    retainAcceptance: options.retainAcceptance,
    auditFenced: (channelId, type, kind) => auditFenced(options, channelId, type, kind),
    start: (type, channelId, generation, token) =>
      starterFor(options, type).start(channelId, generation, token),
    now
  })
  markBootStep('channels.boot-runtimes', 'done')

  // 自检 + 退避只等自己：界面已经上来了，这里慢多久都不影响首屏。
  markBootStep('channels.resume-requested', 'start')
  await options.resumeRequested()
  markBootStep('channels.resume-requested', 'done')
}

/** 审计码形状与 `app.ts` 原实现一字不差：`slack-runtime-<suffix>` / `telegram-runtime-<suffix>`。 */
function auditFenced(
  options: ChannelStartupRestoreOptions,
  channelId: string,
  type: AgentChannelType | null,
  kind: 'evidence-missing' | 'start-failed'
): void {
  const suffix = kind === 'evidence-missing' ? 'evidence-missing' : 'start-failed'
  if (type === 'slack') options.slackRuntimeRepository.auditBootstrapFenced(channelId, `slack-runtime-${suffix}`)
  else if (type === 'telegram') {
    options.telegramOffsetRepository.auditBootstrapFenced(channelId, `telegram-runtime-${suffix}`)
  }
}

/** 未知类型落到 telegram：与 `app.ts` 原来那串三元一致（搬家不改行为）。 */
function starterFor(options: ChannelStartupRestoreOptions, type: AgentChannelType): ChannelRuntimeStarter {
  if (type === 'slack') return options.runtimeStarters.slack
  if (type === 'feishu') return options.runtimeStarters.feishu
  if (type === 'qq') return options.runtimeStarters.qq
  if (type === 'discord') return options.runtimeStarters.discord
  if (type === 'wechat') return options.runtimeStarters.wechat
  return options.runtimeStarters.telegram
}

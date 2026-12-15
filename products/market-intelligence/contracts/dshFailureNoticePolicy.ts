/**
 * DSH 报错该发哪一层通知（用户 2026-12-05：「dsh 的报错是要发通知的」）。
 *
 * 两层，只有第二层新开一条通知——**同一次失败绝不发两条**：
 *
 * 1. **任务级**（某一次日报/分析/解读跑挂了）：复用该任务**既有的**失败通知，把 DSH 码翻成一句人话
 *    塞进原因里，不新开事件、不加发一条。日报已有 `briefing.failed`，分析有它自己那套。
 * 2. **系统级**（会影响所有任务的那种）：模型额度用尽、DSH 没在跑。这两类读者能自己处理（充值 / 重启），
 *    所以进通知中心 + 桌面通知；**只有额度推手机**——「DSH 没在跑」是本地动作，手机上收到也做不了什么，
 *    留在桌面即可。同类同一天只发一次（去重键＝码 + 日期），不让日报、复盘、解读各发一条。
 *
 * 文案一个字都不在这里：码 → 文案键，句子在 `productText.pages.intelligence.portal.analysisTimeline.dshFailure`。
 */
import type { DshInvocationOutcome } from '@platform/ai/agent/frameworks/dsh/dshInvocationOutcome'

/** 端口/映射层给出的失败码（不含 `running/completed/waiting-human`）。 */
export type DshFailureCode =
  | 'dsh-model-quota'
  | 'dsh-unavailable'
  /** 鉴权失败（DSH 回 401/403，或我们拿不到可用凭据）：不是「跑了被停」，重试也不会好。 */
  | 'dsh-unauthorized'
  /** 找不到那个 bot（`/v1/bots/{id}/messages` 下真的 404）：身份问题，不是服务端故障。 */
  | 'dsh-bot-not-found'
  /** 我们请求的路径不对（真机：`/api/bot/...` 被 `segments[0] !== 'v1'` 直接拒成 404）。 */
  | 'dsh-route-not-found'
  /**
   * 握手被拒：**请求头过大**（真机 `431`，会话罐累积到约 16 KB）。与「凭据不对」分开——
   * 重试前要做的是把头清干净，不是去改密钥。
   */
  | 'dsh-handshake-headers-too-large'
  /** 打到了错的服务或错了方法（真机：`/v1/...` 打到 host 端口回 405）。 */
  | 'dsh-endpoint-method'
  /** 自检自己没解析出 bot id（角色键 ≠ bot id）：不发请求，也不冒充 404。 */
  | 'dsh-bot-id-unresolved'
  /**
   * 冷启动那一档（用户 2026-12-08 05:2x）：进程还在起、发送或读基线到了上限。
   * 三条都在「模型还没开始写」之前发生，可重试，**都不是系统级**——真起不来才是 `dsh-unavailable`。
   */
  | 'dsh-not-ready'
  | 'dsh-send-timeout'
  | 'dsh-read-timeout'
  // 2026-12-13：同一 bot 的上一跳没回来，这一跳排队等超（具名，不再吊死）。
  | 'dsh-queue-timeout'
  | 'dsh-run-timeout'
  /**
   * 「从未开始」：一轮跑完 120 秒都没有任何进展事件。
   * 与 `dsh-run-timeout`（跑了但卡住）分开——前者立刻重试有意义，后者重试是白费。
   */
  | 'dsh-run-not-started'
  | 'dsh-run-failed'
  | 'dsh-run-stopped'
  | 'dsh-empty-output'
  | 'dsh-output-truncated'

export type DshFailureNoticePolicy = Readonly<{
  /** `task` 走所属任务既有的失败通知；`system` 另发一条系统通知。 */
  layer: 'task' | 'system'
  /** 是否推手机。任务级恒为 false（它已经在那条任务自己的通知里）。 */
  phone: boolean
}>

export const dshFailureNoticePolicy: Readonly<Record<DshFailureCode, DshFailureNoticePolicy>> = Object.freeze({
  // 读者能自己处理（充值）：系统级 + 手机，值得把人从别处叫回来。
  'dsh-model-quota': Object.freeze({ layer: 'system', phone: true }),
  // 本地重启就能恢复：系统级、进中心与桌面，但不推手机（手机上做不了这件事）。
  'dsh-unavailable': Object.freeze({ layer: 'system', phone: true }),
  // 鉴权失败暂时按任务级走：它只会发生在被调用的那条任务上；要不要升级成系统级
  // （凭据是全局的）等 Chief 定，这一笔不擅自改系统级口径。
  'dsh-unauthorized': Object.freeze({ layer: 'task', phone: false }),
  'dsh-bot-not-found': Object.freeze({ layer: 'task', phone: false }),
  'dsh-route-not-found': Object.freeze({ layer: 'task', phone: false }),
  'dsh-handshake-headers-too-large': Object.freeze({ layer: 'task', phone: false }),
  'dsh-endpoint-method': Object.freeze({ layer: 'task', phone: false }),
  'dsh-bot-id-unresolved': Object.freeze({ layer: 'task', phone: false }),
  // 「还没起好 / 没发出去 / 读不到回答」都是这一跑自己的事：重试就好，不惊动全局。
  'dsh-not-ready': Object.freeze({ layer: 'task', phone: false }),
  'dsh-send-timeout': Object.freeze({ layer: 'task', phone: false }),
  'dsh-read-timeout': Object.freeze({ layer: 'task', phone: false }),
  'dsh-queue-timeout': Object.freeze({ layer: 'task', phone: false }),
  'dsh-run-timeout': Object.freeze({ layer: 'task', phone: false }),
  'dsh-run-not-started': Object.freeze({ layer: 'task', phone: false }),
  'dsh-run-failed': Object.freeze({ layer: 'task', phone: false }),
  'dsh-run-stopped': Object.freeze({ layer: 'task', phone: false }),
  'dsh-empty-output': Object.freeze({ layer: 'task', phone: false }),
  'dsh-output-truncated': Object.freeze({ layer: 'task', phone: false })
})

/** 文案键的一段：句子在 `productText…analysisTimeline.dshFailure[<这一段>]`。 */
export const dshFailureCopySegment: Readonly<Record<DshFailureCode, string>> = Object.freeze({
  'dsh-model-quota': 'quota',
  'dsh-unavailable': 'unavailable',
  'dsh-unauthorized': 'unauthorized',
  'dsh-bot-not-found': 'bot-not-found',
  'dsh-route-not-found': 'route-not-found',
  'dsh-handshake-headers-too-large': 'headers-too-large',
  'dsh-endpoint-method': 'route-not-found',
  'dsh-bot-id-unresolved': 'bot-not-found',
  'dsh-not-ready': 'not-ready',
  'dsh-send-timeout': 'send-timeout',
  'dsh-read-timeout': 'read-timeout',
  'dsh-queue-timeout': 'read-timeout',
  'dsh-run-timeout': 'run-timeout',
  'dsh-run-not-started': 'run-not-started',
  'dsh-run-failed': 'run-failed',
  'dsh-run-stopped': 'run-stopped',
  'dsh-empty-output': 'empty-output',
  'dsh-output-truncated': 'output-truncated'
})

/** 系统级通知的去重键：同类同一天只一条。 */
export function dshSystemNoticeKey(code: DshFailureCode, date: string): string {
  return `dsh-system:${code}:${date}`
}

/**
 * 这一次要不要发系统通知。任务级的码**永远返回 false**（它已经有自己的任务通知），
 * 系统级的码看当天发过没有——发过就不再发，发过几次都一样。
 */
export function shouldSendDshSystemNotice(input: Readonly<{
  code: DshFailureCode
  date: string
  alreadySentToday: readonly string[]
}>): boolean {
  if (dshFailureNoticePolicy[input.code].layer !== 'system') return false
  return !input.alreadySentToday.includes(dshSystemNoticeKey(input.code, input.date))
}

/** 从端口四态里挑出可通知的失败码；`running/completed/waiting-human/timeout` 各有各的处理。 */
export function dshFailureCodeOf(outcome: DshInvocationOutcome): DshFailureCode | undefined {
  if (outcome.state === 'failed') return outcome.code
  if (outcome.state === 'timeout') return 'dsh-run-timeout'
  if (outcome.state === 'unavailable') return 'dsh-unavailable'
  return undefined
}

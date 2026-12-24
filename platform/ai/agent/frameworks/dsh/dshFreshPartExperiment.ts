import type { ChannelLateReplyOutcome } from '@platform/channels/channelLateReply.ts'

/**
 * 一次性实验（2026-12-10 用户点头）：**写完一单后给那只 bot 开一段干净会话**。
 *
 * 背景：12 只 bot 各只有一个长期会话，巳蛇 86 次调用全在同一个 session（6 天），单次上下文 119K；
 * 越写越长会让每一单都拖着全部历史。DSH 有 `new-part { manual: true, clean: true }`——新 sessionId、
 * 旧 part 留档、不删任何东西。但 `manual` 只允许在「前台会话 + 线程 current + 空闲 + 无进行中的活」
 * 时调用，所以**必须等那一单真的结束**再动手。
 *
 * 触发点：频道迟到回复**投递成功**（= 委托写帖这一单真正结束、结果已到手机）→ 延时 5 秒 → 换 part。
 * 为什么延时：投递成功与 bot 侧「这一轮收尾」之间还有几秒（队列、落库），立刻换可能撞上忙。
 *
 * 边界（用户 2026-12-09 的实验约束）：
 *  - **只对一只**：按名字匹配（角色表里的名字 → DSH 里的 bot id），不硬编码 session id；
 *  - **默认关**：环境变量 `MACROBAY_FRESH_PART_AFTER_WRITE=1` 才生效，关掉即回滚；
 *  - **失败只记日志**：不重试、不阻塞、不动会话内容，绝不影响那次投递的结果；
 *  - 调用本身不删任何东西：旧 part 留档，读者仍能翻到。
 */
export const FRESH_PART_EXPERIMENT_ENV = 'MACROBAY_FRESH_PART_AFTER_WRITE'

/** 实验对象：巳蛇那一只（角色键）。名字从构建期角色表取，不在这里手抄。 */
export const FRESH_PART_EXPERIMENT_ROLE_KEY = 'zodiac-snake'

/**
 * 第二个实验对象：申猴（新闻分析）。**独立开关，默认关**（2026-12-13 Chief 定）：
 * 只有显式 `=1/true/yes/on` 才开；与巳蛇那条实验互不影响。
 *
 * 默认关的原因：多问链的后续问题只发问题本身、靠同一条会话承接前文的规则与读数；
 * 链中途换 part 会把后几问送进没有前文的新会话，模型只能寒暄（2026-12-13 真库三条坏行）。
 * 换段只能在「上一单整条链结束之后、下一单第一问之前」由 `dshNewsRunContext` 放行。
 */
export const FRESH_PART_NEWS_EXPERIMENT_ENV = 'MACROBAY_FRESH_PART_AFTER_NEWS'

/**
 * 新闻线换段开关：**默认开**（用户 2026-12-24：每次分析前先开一段干净 part）。
 * 环境变量只作回滚开关：显式 `0/false/no/off` 才关闭；未设置时照常换段。
 * 换段时机仍由 `dshNewsRunContext` 守住：只在上一单整条链结束、下一单第一问前换一次，链中途不换。
 */
export function newsFreshPartEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  const raw = env[FRESH_PART_NEWS_EXPERIMENT_ENV]
  if (raw === undefined) return true
  return !['0', 'false', 'no', 'off'].includes(raw.trim().toLowerCase())
}

/** 投递成功之后等多久再换 part：给 bot 侧留收尾的时间。 */
export const FRESH_PART_DELAY_MS = 5_000

export type FreshPartOutcome =
  | Readonly<{ ok: true; sessionId: string }>
  | Readonly<{ ok: false; code: string; detail?: string }>

export type FreshPartExperiment = Readonly<{
  /** 投递结果交进来：只有**真正投递成功**的那一次才排后续动作。 */
  noteDelivered: (delivery: ChannelLateReplyOutcome) => void
}>

export function isFreshPartExperimentEnabled(
  env: Readonly<Record<string, string | undefined>>,
  envKey: string = FRESH_PART_EXPERIMENT_ENV
): boolean {
  const raw = env[envKey]
  if (raw === undefined) return false
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase())
}

export function createFreshPartExperiment(input: {
  enabled: boolean
  /** 目标 bot 的名字（来自角色表）；空则不动作。 */
  botName: string | undefined
  findBotId: (botName: string) => string | undefined | Promise<string | undefined>
  startFreshPart: (botId: string) => Promise<FreshPartOutcome>
  log: (event: string, fields: Record<string, unknown>) => void
  delayMs?: number
  schedule?: (run: () => Promise<void> | void, delayMs: number) => unknown
}): FreshPartExperiment {
  const delayMs = input.delayMs ?? FRESH_PART_DELAY_MS
  const schedule =
    input.schedule ?? ((run: () => Promise<void> | void, ms: number) => setTimeout(() => { void run() }, ms) as unknown)

  const scheduleFreshPart = () => {
    if (!input.enabled) return
    const botName = input.botName
    if (botName === undefined || botName.trim().length === 0) return
    schedule(async () => {
      try {
        const botId = await input.findBotId(botName)
        if (botId === undefined || botId === '') {
          // 名字对不上（改过名、还没建出来）：只记一条，不动任何人。
          input.log('dsh.fresh-part', { botName, ok: false, code: 'bot-not-found' })
          return
        }
        const outcome = await input.startFreshPart(botId)
        input.log('dsh.fresh-part', outcome.ok
          ? { botName, ok: true, sessionId: outcome.sessionId }
          : { botName, ok: false, code: outcome.code, ...(outcome.detail === undefined ? {} : { detail: outcome.detail }) })
      } catch (error) {
        // 实验绝不许把异常带回投递路径（这里是延时任务，本来也已经和投递分开了）。
        input.log('dsh.fresh-part', {
          botName,
          ok: false,
          code: 'fresh-part-threw',
          detail: error instanceof Error ? error.message : String(error)
        })
      }
    }, delayMs)
  }

  return {
    noteDelivered(delivery) {
      if (delivery.state !== 'delivered') return
      scheduleFreshPart()
    }
  }
}

import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'

import { dshAnalysisRoleForTrigger, dshAnalysisRoleForZodiacKey, type DshAnalysisRole } from '@products/market-intelligence/service/intelligence/analysis/analysisDshRoles'
import { createDshAnalysisInvocation } from '@platform/ai/analysis-run/run/dshInvocation'
import { buildDshAnalysisTaskMessages } from './analysisDshTaskMessage'
import { analysisDshAllowedToolsFor } from './analysisDshAllowedTools'
import { newsFreshPartEnabled } from '@platform/ai/agent/capabilities/runtime'
import type { DshAnalysisRuntime } from '@platform/ai/analysis-run/run/dshInvocation'

/**
 * 已切到生肖 bot 的模块，作者从这里取（用户 2026-12-06：分析按模块拆到预制的生肖 bot）。
 *
 * 为什么不走函数签名一路传：运行时的装配链（module → runtimes → register → orchestrator）有
 * 五层，每层加一个参数只为传同一件事，改六个文件、还容易漏。这里用一个进程级注册点：
 * 模块启动时登记一次「这个触发键族由谁写」，orchestrator 每次运行现查。
 *
 * 三条边界：
 * 1. **认不出来就是没有**：没登记的模块返回 undefined，调用方继续走产品侧作者，不猜；
 * 2. **一次登记、多处读**：注册只发生在模块装配处；
 * 3. 用例可用 `resetDshAnalysisAuthors()` 清空，避免互相影响。
 */
export type DshAnalysisAuthor = Pick<StructuredModelInvocationService, 'invoke'>
type RunLike = Readonly<{ triggerKey?: string; moduleId?: string | null }>

type Registration = Readonly<{ matches: (run: RunLike) => boolean; author: DshAnalysisAuthor }>

const registrations: Registration[] = []

export function registerDshAnalysisAuthor(input: Readonly<{ matches: (run: RunLike) => boolean; author: DshAnalysisAuthor }>): void {
  registrations.push(input)
}

/** 这次运行该由哪位生肖 bot 写；没有登记就 undefined（=仍走产品侧作者）。 */
export function dshAnalysisAuthorFor(run: RunLike): DshAnalysisAuthor | undefined {
  return registrations.find((registration) => registration.matches(run))?.author
}

/**
 * 已经切到生肖 bot 的档位（用户 2026-12-07：申猴补上，六档之外最后一只）。
 *
 * 装配处（`intelligenceModule`）照这张表逐个登记，用例照它断言「一个都不许漏」——
 * 列表和登记循环分两处写的话，加一只 bot 只会变成「代码里没这一行」，而表现是
 * 「读者看到别人的署名」，不会报错。
 *
 * **2026-12-07 真机已经踩过一次**：这张表只写了三档，子鼠/寅虎/未羊/戌狗四档没登记，
 * 那四档回落到产品侧作者（只有 `invoke`、没有 `invokeText`），表现是
 * `analysis-provider-not-ready / dialogue-previous:text-invoker-missing`——一条具名但读者
 * 看不懂的失败。所以守卫按 `MODULE_ZODIAC` **派生**断言，不手抄第二份清单。
 *
 * 加一只的顺序：角色表 `agentRoles` 有这枚 → `analysisDshRoles` 认得出它的触发键 →
 * 这张表加一行 → 该档的输出契约（`analysisDshTaskMessage`）能按它的线校验。
 */
export const DSH_AUTHOR_ZODIAC_KEYS = Object.freeze([
  // 顺序照 `agentRoles` 的生肖序：子鼠、丑牛、寅虎、辰龙、未羊、申猴、酉鸡、戌狗。
  'market-state',
  // 丑牛：日历发布解读自 2026-12-10 起由它写（`MODULE_ZODIAC['macro-calendar']`），
  // 不登记它的表现就是那一档回落到产品侧作者——只有 `invoke`、没有 `invokeText`，真机报
  // `dialogue-previous:text-invoker-missing`。
  'calendarBroadcast',
  'fear-greed',
  'macro-calendar',
  'capital',
  'news-sentiment',
  'scheduledOpen',
  'open-interest'
] as const)

/** 只给用例：清空登记，避免文件之间互相影响。 */
export function resetDshAnalysisAuthors(): void {
  registrations.length = 0
}

/**
 * 按**角色**登记一枚作者（用户 2026-12-06：分析按模块拆到生肖 bot）。
 *
 * 为什么按角色建、而不是建一枚作者再在运行时里猜：2026-12-06 的登记点里写死了
 * `triggerKey: 'schedule.asia.open'`，于是辰龙那档（日历发布、国债、利率路径）跑起来会被酉鸡的 bot
 * 写、署酉鸡的名。这里让每一枚作者**各自解析自己的运行时**，匹配条件由同一个
 * `dshAnalysisRoleForTrigger` 判，两处不会漂。
 *
 * 角色表里没有这枚键 → 不登记（认不出就没有作者，调用方落具名失败，绝不拿别的 bot 顶上）。
 */
export function registerDshAnalysisAuthorForRole(input: Readonly<{
  zodiacKey: string
  timeoutMs: number
  resolveRuntime: (role: DshAnalysisRole) => Promise<DshAnalysisRuntime | undefined>
}>): void {
  const role = dshAnalysisRoleForZodiacKey(input.zodiacKey)
  if (role === undefined) return
  registerDshAnalysisAuthor({
    matches: (run) => dshAnalysisRoleForTrigger(run.triggerKey, run.moduleId)?.zodiacKey === role.zodiacKey,
    author: createDshAnalysisInvocation({
      resolveRuntime: async () => input.resolveRuntime(role).catch(() => undefined),
      timeoutMs: input.timeoutMs,
      buildTaskMessages: buildDshAnalysisTaskMessages,
      // 只有宏观那档拿到联网两件；其余档不传，行为与加这个位置之前一字不变。
      ...(analysisDshAllowedToolsFor(role.zodiacKey) === undefined ? {} : { allowedTools: analysisDshAllowedToolsFor(role.zodiacKey)! }),
      // 新闻线：每单第一问前换一次干净 part（**默认关**；显式 MACROBAY_FRESH_PART_AFTER_NEWS=1/
      // true/yes/on 才开，见 `newsFreshPartEnabled`）。只给申猴这一档，其它模块不动。
      ...(role.zodiacKey === 'news-sentiment' && newsFreshPartEnabled(globalThis.process.env)
        ? { freshPartBeforeRun: true }
        : {})
    })
  })
}

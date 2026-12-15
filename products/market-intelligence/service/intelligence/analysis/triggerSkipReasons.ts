/**
 * 「这条触发今天为什么没判」的具名理由——**一处闭集**。
 *
 * 2026-12-06 更正的事实：七个词里只有两个是现成的（`source-disabled`、`no-baseline` 有类型闭集），
 * `read-failed` 只出现在注释里，`market-closed` / `no-new-reading` / `no-meeting` /
 * `baseline-too-old` 全仓没有登记。所以这不是「复用现成词」，而是把这一族**登记到一处**：闭集、
 * 文案键、以及「声明了就一定有产出点、有产出点就一定已声明」的守卫都在这个文件里。
 *
 * 三条口径：
 *
 * 1. **理由不进分析时间轴**（用户 2026-11-29 定：时间轴不出「今天没跑」这种行）。它是数据源状态
 *    那一侧的事实，与 `ModuleSignal.readiness` 是两条不同的事实：一条信号可以是 `unavailable`
 *    （扫描据此计进 `skipped.unreadable`），而「为什么」住在这里。
 * 2. **「预期内」与「缺口」分开**：休市和读者自己关掉的源不是缺口，开市却没读到是缺口。两者的分别
 *    写在 `gapOf` 里，读这一层的人不用再各判一次。
 * 3. `no-baseline` **借用**已有的 `MarketPulseChangeReason`（`contracts/marketPulse.ts` 同一句话：
 *    「没有基线可比」），不在这里再造一个同义码——同义两码会让同一个病在两个面上叫两个名。
 */

/** 触发侧自己的五个码。闭集按类型导出：写侧用到一个未声明的码就编译不过。 */
const triggerSkipReasonCodes = Object.freeze([
  'market-closed',
  'no-new-reading',
  'read-failed',
  'source-disabled',
  'no-meeting',
  'baseline-too-old'
] as const)

export type TriggerSkipReasonCode = (typeof triggerSkipReasonCodes)[number]

/**
 * 每个码的文案键。**只登记键名，不写字**：可见文案零字面量，真正的中英文词条在产品的文案表里。
 *
 * 命名空间取 `intelligence.triggerSkip.<code>`，不挂到设置页情报源健康那一族下面：那一族回答的是
 * 「这个源还产出吗」（`no-output` / `normalize-failing`），这里回答的是「今天这条规则为什么没判」，
 * 两个问题一条源可以同时中、也可以只中一个。
 */
export const triggerSkipReasonCopyKeys: Readonly<Record<TriggerSkipReasonCode, string>> = Object.freeze({
  'market-closed': 'intelligence.triggerSkip.market-closed',
  'no-new-reading': 'intelligence.triggerSkip.no-new-reading',
  'read-failed': 'intelligence.triggerSkip.read-failed',
  'source-disabled': 'intelligence.triggerSkip.source-disabled',
  'no-meeting': 'intelligence.triggerSkip.no-meeting',
  'baseline-too-old': 'intelligence.triggerSkip.baseline-too-old'
})

/** 借用的码：词在别处登记过，这里只说明借的是哪一句。 */
export const borrowedSkipReasonCopyKeys: Readonly<Record<'no-baseline', string>> = Object.freeze({
  'no-baseline': 'marketPulse.changeReason.no-baseline'
})

/** 触发侧能产出的全部理由码（自己的 + 借来的）。写侧只许用这里的键。 */
export type TriggerSkipReason = TriggerSkipReasonCode | keyof typeof borrowedSkipReasonCopyKeys

/**
 * 这个理由算不算**缺口**。
 *
 * - 缺口（`true`）：数据本该在却没有。读者看到的分析少了一块，运维要修采集。
 * - 预期内（`false`）：休市没有新收盘、读者自己关掉了源、这一场会议的定价还没被采集——都不是病。
 *
 * 休市**是**缺口吗？不是。但**扫描仍然会计一次 `unavailable`**：那一条信号的读数是「今天没有
 * 新收盘」，不是「今天很平静」。两个事实分开记，谁也不冒充谁。
 */
export function isGapReason(reason: TriggerSkipReason): boolean {
  return reason === 'no-new-reading' || reason === 'read-failed' || reason === 'baseline-too-old'
}

/** 一个理由的文案键：借用过的码走借来的那一句。 */
export function copyKeyOf(reason: TriggerSkipReason): string {
  return reason === 'no-baseline'
    ? borrowedSkipReasonCopyKeys['no-baseline']
    : triggerSkipReasonCopyKeys[reason]
}

/**
 * 已登记、但**本线今天没有产出点**的两个码，以及为什么。这份清单是守卫的一半：`declared` 必须
 * 等于「有产出点的 + 这份清单」，所以新加一个码时，要么给它找产出点，要么在这里写清理由——
 * 不会出现一个谁也不产、也没人记得的码。
 */
export const triggerSkipReasonsWithoutProducer: Readonly<Record<'market-closed' | 'no-meeting', string>> = Object.freeze({
  'market-closed':
    '曲线读的是交易所交易日的官方收盘：休市那天**没有新行**，两个观测不变、桶键还是上一个交易日，' +
    '再扫一百次也不会出第二份。触发侧拿不到「今天为什么没有新收盘」这个输入（快照只给交易日收盘，' +
    '不给场历），所以这里不判它。它真正的归属是数据源状态那一侧：那一天该有收盘而没有，才叫缺口。',
  'no-meeting':
    '`queryPolicyPath` 把「没有下次会议」与「源读不到」都收成同一个 `unavailable`，在这一层分不出来。' +
    '加一个分不出来的码就是把两个病叫成一个名字——真要分，先让读口把 `no-meeting` 单独答出来。'
})

export { triggerSkipReasonCodes }

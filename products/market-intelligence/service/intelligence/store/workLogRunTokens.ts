import type { DatabaseSync } from 'node:sqlite'

/**
 * 一单分析**真实花了多少**（Chief 2026-12-12 派：殿的列表行尾要读得出「这一次花了多少」）。
 *
 * 三条硬规矩：
 * 1. **只写真拿到的**：拿不到就整个字段缺席，不写 0、不写「未知」——0 是「确实一次也没花」，
 *    与「读不到」是两件事（用户 2026-11-01 定的那条）。
 * 2. **绝不拿字符数冒充 token**：桥上的 `readProgress().usage` 是**会话里 bot 文本的字符数**
 *    （见 `dshHttpTransport.ts` 那个函数的注释），拿它当 token 就是一个看着像数字的谎。
 * 3. **`calls` 是真事实**：`mi_analysis_io` 一次模型调用一行，数得出来就写；读不到就缺席。
 *
 * 一次运行可能调多次模型（四问 + 取数 + 修正），所以口径是**合计**：`input` / `output` /
 * `cached` 都是这一单所有调用之和，`calls` 是调用次数。
 */

/** 一次调用的用量。服务端报了哪一段就写哪一段；没报的键不出现。 */
export type RunCallUsage = Readonly<{ input?: number; output?: number; cached?: number }>

/** 一单的累计用量。`calls` 是这一次运行真发生的模型调用次数。 */
export type RunTokenUsage = Readonly<{
  input?: number
  output?: number
  cached?: number
  calls: number
}>

/** 只认有限的非负整数；别的（NaN、负数、字符串）当缺席——坏值不许混进事实。 */
function countOf(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined
  return Math.round(value)
}

function sumOf(usages: readonly RunCallUsage[], key: 'input' | 'output' | 'cached'): number | undefined {
  let total: number | undefined
  for (const usage of usages) {
    const value = countOf(usage[key])
    if (value !== undefined) total = (total ?? 0) + value
  }
  return total
}

/**
 * 这一单调了几次模型：`mi_analysis_io` 一次调用一行。
 *
 * 读失败返回 `undefined`（不是 0）：表打不开与「没调过」对读者是两件事。
 */
export function analysisCallCountOf(database: DatabaseSync, runId: string): number | undefined {
  try {
    const row = database.prepare('select count(*) as count from mi_analysis_io where analysis_run_id=?').get(runId) as { count?: unknown } | undefined
    const count = Number(row?.count)
    return Number.isInteger(count) && count >= 0 ? count : undefined
  } catch {
    return undefined
  }
}

/**
 * 殿行 payload 里那一段 `tokens`。
 *
 * `usages` 是**装配处注入的逐次用量**（只有它看得见每次调用的服务端回报）；没注入就只写调用次数。
 * 一段用量都没有（`calls` 也数不出）时返回 `undefined` —— 调用方据此不写这个键。
 */
export function runTokensOf(
  database: DatabaseSync,
  runId: string,
  usages?: readonly RunCallUsage[]
): RunTokenUsage | undefined {
  const recorded = analysisCallCountOf(database, runId) ?? 0
  const calls = Math.max(recorded, usages?.length ?? 0)
  if (calls === 0) return undefined
  if (usages === undefined || usages.length === 0) return { calls }
  const input = sumOf(usages, 'input')
  const output = sumOf(usages, 'output')
  const cached = sumOf(usages, 'cached')
  return {
    calls,
    ...(input === undefined ? {} : { input }),
    ...(output === undefined ? {} : { output }),
    ...(cached === undefined ? {} : { cached })
  }
}

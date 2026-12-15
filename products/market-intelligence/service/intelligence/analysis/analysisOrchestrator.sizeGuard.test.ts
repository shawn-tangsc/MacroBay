import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * `analysisOrchestrator.ts` 的两道绳子：**只许降，不许升**。
 *
 * 事故（2026-12-09）：`53badf234`（资金面「工作记录接进真实运行」）把这个文件从 595 推到 **624**，
 * 基线仍写 595，而那道提交进了 HEAD——之后任何要碰它的提交都被体积门禁挡住，
 * AI分析 的自审接线只能拆成两笔交。
 *
 * 为什么会漏：钩子本身拦得住（`check-file-size.mjs` 的 `FILE_SIZE_PATHS` 模式超基线即 exit 1，
 * `pre-commit.mts` 收到 1 就 block，超时或跑不起来也 block），所以那一次是**钩子没有被执行**
 * （`SKIP_PRE_COMMIT=1` 或 `git commit -n`），不是规则放过。
 *
 * 结论：只靠「提交时那道检查」不够，绕过一次就是一次。这里把它变成**每次都会跑的用例**
 * （已登记进钩子的 `GUARDS`），并钉两条：
 *
 * 1. 这个文件不超过基线；
 * 2. 它的基线不超过 595——防的是「把基线抬上去让检查变绿」，那是废掉门禁的做法。
 *
 * 为什么不是「不许出现某个函数名」：新增职责可以合法地进来，只要同时又抽走等量的一行；
 * 真正要守的是**净增长**，而净增长只有行数说得清。
 */
const ORCHESTRATOR = 'products/market-intelligence/service/intelligence/analysis/analysisOrchestrator.ts'
const BASELINE = 'scripts/file-size-baseline.json'
/** 事故当天的基线值：此后只许往下走。 */
const CEILING = 595

const root = process.cwd()

/** 与 `scripts/check-file-size.mjs` 的 `countLines` 同一口径：行数按换行切，末尾换行不额外算一行。 */
function countLines(path: string): number {
  const content = readFileSync(path, 'utf8')
  return content.split('\n').length - (content.endsWith('\n') ? 1 : 0)
}

describe('analysisOrchestrator stays inside its size budget', () => {
  it('does not grow past its baseline, and the baseline itself never rises', () => {
    const baseline = JSON.parse(readFileSync(resolve(root, BASELINE), 'utf8')) as Record<string, number>
    const budget = baseline[ORCHESTRATOR]
    expect(budget, `${ORCHESTRATOR} 必须继续登记在基线里——删掉登记等于把这道检查关掉`).toBeTypeOf('number')
    // 基线只许降：抬它就能让下面那条通过，而门禁的意义正是「不让它涨」。
    expect(budget!, '基线不许抬过 595（事故当天的值）').toBeLessThanOrEqual(CEILING)

    const lines = countLines(resolve(root, ORCHESTRATOR))
    expect(lines, `${ORCHESTRATOR} 已超出基线（新增职责请抽到独立文件，别写进 orchestrator）`).toBeLessThanOrEqual(budget!)
  })
})

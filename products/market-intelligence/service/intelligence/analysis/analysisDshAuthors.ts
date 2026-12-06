import type { StructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'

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

/** 只给用例：清空登记，避免文件之间互相影响。 */
export function resetDshAnalysisAuthors(): void {
  registrations.length = 0
}

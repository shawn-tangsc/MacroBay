import type { JobRuntime } from './jobRuntime'
import {
  awaitStartupQuietWindow,
  type EnqueueDefinitionOptions,
  type EnqueueManualOptions,
  type StartupQuietGate
} from './startupQuietWindow'

/**
 * 「启动静默窗」在作业**对外入口**上的接线。
 *
 * 为什么包在这一层而不是写进 `dispatch()`：窗口要拦的是「谁在什么时候开始跑一个作业」，
 * 那正是三个 enqueue 入口的语义；把它塞进 `dispatch()` 会让每个调用点都多一个「来源」参数，
 * 而来源只有这两个答案（用户 / 不是用户）。包在外围，运行时的核心一行不变。
 *
 * 分工：
 *  - `startupQuietWindow.ts`：窗口本身（首帧起算、只 arm 一次、等到期的 promise）与「等到期」策略；
 *  - 本模块：三个入口的**默认值**（谁是用户语义、谁进窗）与包一层实现；
 *  - `jobRuntime.ts`：只负责把包好的对象返回，不出现任何窗口判断。
 *
 * 默认值（2026-12-09 Chief 认可）：
 *  - `enqueueManual` 默认 = 用户点的「立即运行」→ 不进窗；自动路径显式 `deferDuringStartupQuiet`。
 *  - `enqueueDefinition` 默认进窗；用户动作（回放、任务的立即运行）显式 `bypassStartupQuiet`。
 *  - `enqueueStartup` 一定进窗（它就是启动补跑）。
 */
export type { EnqueueDefinitionOptions, EnqueueManualOptions, StartupQuietGate } from './startupQuietWindow'
export { awaitStartupQuietWindow } from './startupQuietWindow'

export function withStartupQuiet(runtime: JobRuntime, gate?: StartupQuietGate): JobRuntime {
  if (gate === undefined) return runtime
  return {
    ...runtime,
    async enqueueManual(definitionId, options?: EnqueueManualOptions) {
      if (options?.deferDuringStartupQuiet === true) {
        await awaitStartupQuietWindow({ gate, definitionId })
      }
      return runtime.enqueueManual(definitionId)
    },
    async enqueueStartup(definitionId) {
      await awaitStartupQuietWindow({ gate, definitionId })
      return runtime.enqueueStartup(definitionId)
    },
    async enqueueDefinition(definition, options?: EnqueueDefinitionOptions) {
      if (options?.bypassStartupQuiet !== true) {
        await awaitStartupQuietWindow({ gate, definitionId: definition.id })
      }
      return runtime.enqueueDefinition(definition)
    }
  }
}

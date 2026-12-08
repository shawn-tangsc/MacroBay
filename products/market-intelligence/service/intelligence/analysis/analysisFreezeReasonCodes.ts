/**
 * 账本行「为什么没跑成」的那两个原因码。
 *
 * 单独一份的理由是体积门禁：仓库文件已经顶到 500 行，而这两个常量是**契约**而不是存储实现——
 * 入队方写、冻结作业写、sweep 写、界面读，谁都不该为了拿一个字符串去依赖仓库模块。
 *
 * 两者必须分开，不许合并成一句「没跑成」：
 * - `signal-freeze-unavailable`：**没排上队**。一次模型调用都没花，所以这一桶允许重试一次。
 * - `signal-freeze-job-failed`：**排上了、作业执行失败**。2026-11-30 那次冻结作业一进门就被
 *   载荷白名单拒掉，账本行却永远停在 `queued`——界面既没有结论也没有失败，谁也不知道它没在跑。
 *   这一桶不该再自动重跑。
 */

/**
 * The one attempt a signal may retry.
 *
 * Enqueue failure is the only refusal that never spent a model call, so it is the only row a retry
 * may re-open. The pair lives here because the receiver reads it instead of keeping a second copy
 * of the string.
 */
export const signalTriggerRetryPolicy = Object.freeze({
  decision: 'skipped' as const,
  /**
   * 允许重试的原因——**只看「下次还可能成」**，不看「这次为什么没成」。
   *
   * 2026-12-02 事故：原来只认 `signal-freeze-unavailable` 一种，于是 16:00 那拍 67 条里
   * 56 条 `hour-budget-exhausted`、9 条 `signal-freeze-job-failed` 被写进账本之后，
   * **每一拍再看都按「重复」跳过**——积压的 110 条永久卡死，之后三小时半一条分析都没出。
   *
   * 两条都是临时的：额度下一小时会回来；冻结作业失败可以再排一次。
   * `signal-freeze-unavailable` 保留（没排上队，一次模型调用都没花）。
   * **永久性的不在这里**：低档不分析、被别人接管、证据超限这些重试一万次也不会变。
   */
  reasonCodes: Object.freeze([
    'signal-freeze-unavailable',
    'hour-budget-exhausted',
    // 只收**临时**那一类；`signal-freeze-job-failed-permanent` 与历史混因码
    // `signal-freeze-job-failed` 都不在集合里——确定性失败不许循环重试（架构师 2026-12-02 收口 A）。
    'signal-freeze-job-failed-transient'
  ] as const)
})

/** 冻结**作业**死了（不是入队失败）时账本行翻成 skipped 用的原因码。 */
export const signalFreezeJobFailedReasonCode = 'signal-freeze-job-failed' as const

/**
 * 冻结作业失败要分**两类**写进账本（架构师 2026-12-02 收口 A）。
 *
 * 一个 `signal-freeze-job-failed` 盖住两种完全不同的失败：
 * - 临时：作业被杀、超时、运行时不可用、证据这一刻还看不到——下一拍再排有机会成，**可重试**；
 * - 确定：证据**结构上**就建不出来（条目已经不在了、摘录被判不可用）或输入本身非法——
 *   同样的输入再跑一万次还是同样的失败，**不许重试**，否则每拍 queued→失败→再 queued，
 *   把事件线额度烧光。
 */
export const signalFreezeFailureCodes = Object.freeze({
  transient: 'signal-freeze-job-failed-transient' as const,
  permanent: 'signal-freeze-job-failed-permanent' as const
})

export type FreezeFailureKind = 'transient' | 'permanent'

export type FreezeFailureClassification = Readonly<{
  kind: FreezeFailureKind
  /**
   * 凭什么这么判。**判永久时必须能说出是哪一条**（2026-12-09 用户「又没触发，到底为啥」）：
   * 只写一个 `permanent` 等于告诉读者「这条永远不会分析」，事后却没人能复核。
   */
  condition: string
}>

/**
 * 判永久的那几条——**结构性**的，换个时刻、多试一次都不会变：
 *
 * - `item-missing`：这条新闻已经不在条目库里，证据永远建不出来；
 * - `excerpt-unsafe`：摘录被判不可用（脱敏占位、空标题、含禁词），不是这次没取到；
 * - `invalid-job-payload` / `invalid-request`：输入本身不合法，是我们拼错了，重试只会重放同一个错。
 *
 * 其余一律**临时**：超时、被杀、运行时不可用、判定还没落地、摘录这一刻还不可见、以及认不出的原因。
 * 认不出就判临时是有意的——把「不认识」判成永久，正是 2026-12-09 那条
 * `analysis-missing-evidence:…:verdict-missing` 被说成「永远不分析」的原因。
 */
const PERMANENT_CONDITIONS: readonly Readonly<{ pattern: RegExp; condition: string }>[] = Object.freeze([
  { pattern: /item-missing/u, condition: 'evidence-item-missing' },
  { pattern: /excerpt-unsafe/u, condition: 'evidence-excerpt-unsafe' },
  { pattern: /invalid-job-payload|invalid-request|analysis-invalid/u, condition: 'invalid-input' }
])

const TRANSIENT_CONDITIONS: readonly Readonly<{ pattern: RegExp; condition: string }>[] = Object.freeze([
  { pattern: /triggered-item-not-yet-visible/u, condition: 'evidence-not-yet-visible' },
  { pattern: /verdict-missing/u, condition: 'verdict-not-ready' },
  { pattern: /excerpt-missing/u, condition: 'excerpt-not-readable-yet' },
  { pattern: /job-killed|aborted|stalled|cancelled/u, condition: 'job-interrupted' },
  { pattern: /timeout|timed-out|timed out|etimedout/u, condition: 'timeout' },
  { pattern: /unavailable|not-ready|econnreset|econnrefused|network/u, condition: 'runtime-unavailable' }
])

export function classifyFreezeFailureDetailed(message: string): FreezeFailureClassification {
  const text = message.toLowerCase()
  const permanent = PERMANENT_CONDITIONS.find(entry => entry.pattern.test(text))
  if (permanent !== undefined) return { kind: 'permanent', condition: permanent.condition }
  const transient = TRANSIENT_CONDITIONS.find(entry => entry.pattern.test(text))
  if (transient !== undefined) return { kind: 'transient', condition: transient.condition }
  // 认不出的原因：**判临时**。一次失败不等于这个故事的证据结构性缺失；把它判成永久，
  // 就是让一条我们还没看懂的错误永久静音（2026-12-09 那条 permanent 就是这么来的）。
  return { kind: 'transient', condition: 'unclassified-transient' }
}

/** 失败信息 → 临时 / 永久。要「凭什么」时用上面那个带条件的版本。 */
export function classifyFreezeFailure(message: string): FreezeFailureKind {
  return classifyFreezeFailureDetailed(message).kind
}

/**
 * 冻结失败 → 账本原因码，并**在被判永久时留一条带条件的日志**。
 *
 * 两个入口共用这一处：冻结作业自己的 catch（`registerMarketAnalysisJobs`）与周期 sweep
 * （`marketAnalysisRunHousekeeping`）。两处各写一遍分支，就会有一处忘了写日志——
 * 2026-12-09 用户「又没触发，到底为啥」时，账本上只有一个 `permanent`，没有任何解释。
 */
export function freezeFailureReasonCodeOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? 'analysis-freeze-job-failed')
  const classification = classifyFreezeFailureDetailed(message)
  if (classification.kind === 'permanent') {
    console.log(JSON.stringify({
      marker: 'MI_ANALYSIS_FREEZE_FAILURE_PERMANENT', condition: classification.condition, message
    }))
  }
  return classification.kind === 'transient' ? signalFreezeFailureCodes.transient : signalFreezeFailureCodes.permanent
}

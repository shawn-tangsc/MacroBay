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
 * - 临时：作业被杀、超时、运行时不可用——下一拍再排有机会成，**可重试**；
 * - 确定：`verdict-missing` / `item-missing` / `excerpt-unsafe` / 证据缺失——同样的输入再跑一万次
 *   还是同样的失败，**不许重试**，否则每拍 queued→失败→再 queued，把事件线额度烧光。
 */
export const signalFreezeFailureCodes = Object.freeze({
  transient: 'signal-freeze-job-failed-transient' as const,
  permanent: 'signal-freeze-job-failed-permanent' as const
})

/**
 * 失败信息 → 临时 / 永久。**默认永久**：读不出原因时宁可不再试，也不制造无限循环。
 *
 * 判据只看失败串里我们自己的码与作业层事实（超时、被杀、运行时不可用），不看句子措辞。
 */
export function classifyFreezeFailure(message: string): 'transient' | 'permanent' {
  const text = message.toLowerCase()
  // 「这条在 asOf 时还不可见」要排在前面：它和外层的 `analysis-missing-evidence` 一起出现，
  // 而那条是永久的。这类失败是**时刻**问题（换一次更晚的运行就能读到），判成永久就等于
  // 把「下次用对时刻就能成」说成「永远别试」——2026-12-07 那两条 permanent 正是这样。
  if (text.includes('triggered-item-not-yet-visible')) return 'transient'
  if (/news-trigger-evidence-missing|item-missing|excerpt-unsafe|analysis-missing-evidence|verdict-missing/.test(text)) {
    return 'permanent'
  }
  if (/job-killed|timeout|timed-out|timed out|unavailable|aborted|stalled|econnreset|etimedout/.test(text)) return 'transient'
  return 'permanent'
}

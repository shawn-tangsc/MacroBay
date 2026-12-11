/**
 * 成稿工作流的**时限与步骤名**（2026-12-11 从 `postWorkflow.ts` 抽出来：那个文件到了 599 行、超 500 门禁）。
 *
 * 为什么单独成模块：时限是「时间」这件事，不是「写稿」这件事；而且这两条都是**能在真机上单独出事**的
 * 规矩——单问挂住、整单挂住，各有一条真实事故在后面对应。
 */

/** 整单上限：等定稿那一步最长 300 秒，整单留 340 秒收尾。 */
export const POST_TOTAL_BUDGET_MS = 340_000

/** 等群里交定稿：一次长调用，300 秒（平台内层上限就是 300，别超）。 */
export const POST_FINAL_POST_TIMEOUT_MS = 300_000

/**
 * 单问上限：2026-12-11 真机 Q0.5 一问挂了 5 分钟，整单预算**没触发**（它只在每问返回后才检查）。
 * 平台那层的 `ASK_BOT_INNER_TIMEOUT_MS` 是 300 秒，等于没有；这是工作流自己的那道闸。
 */
export const POST_QUESTION_TIMEOUT_MS = 45_000

/**
 * 步骤的**读者可读名**（真机：读者只收到「巳蛇没在时限内答完」，不知道卡在哪）。
 * 超时/失败时塞进 detail，祖师爷照原话转述给读者。
 */
export const POST_STEP_LABELS: Readonly<Record<string, string>> = Object.freeze({
  'group-create': '建群',
  'group-kickoff': '群内开场',
  'group-notice': '设群公告',
  Q0: '判断能不能出稿',
  '初判+版面': '判断能不能写',
  'draft-fetch': '等群里交定稿',
  'Q0.5': '选版面',
  Q1: '起标题',
  Q2: '定身份',
  'Q3-Q6': '写正文四段',
  Q7: '交回执',
  Q8: '交过程',
  deliver: '发送到频道',
  'group-dissolve': '解散群',
  watchdog: '整单跑太久'
})

export function postStepLabel(step: string): string {
  return POST_STEP_LABELS[step] ?? step
}

/**
 * 单问闸：到点回 `{ ok: false }`，调用方按超时处理。
 * 定时器在 finally 里清掉，不泄漏；`unref` 让它不拖住进程。
 */
export async function withQuestionDeadline<T>(
  work: Promise<T>,
  timeoutMs: number
): Promise<{ ok: true; value: T } | { ok: false }> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<{ ok: false }>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false }), timeoutMs)
    timer.unref?.()
  })
  try {
    return await Promise.race([work.then((value) => ({ ok: true as const, value })), deadline])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

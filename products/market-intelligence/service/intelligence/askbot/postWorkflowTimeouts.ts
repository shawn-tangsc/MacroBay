/**
 * 成稿工作流的**时限与步骤名**（2026-12-11 从 `postWorkflow.ts` 抽出来：那个文件到了 599 行、超 500 门禁）。
 *
 * 为什么单独成模块：时限是「时间」这件事，不是「写稿」这件事；而且这两条都是**能在真机上单独出事**的
 * 规矩——单问挂住、整单挂住，各有一条真实事故在后面对应。
 */

/**
 * 整单上限（2026-12-12 随轮询改）：写稿要写、要审、要改、再审，5 分钟不够。
 * 轮询 12 次（间隔 60 秒、单问最长 45 秒）＋改稿最多额外 6 次，最坏 15 分钟往上，所以留 900 秒。
 * **次数有上限，整单时间也有上限**——不许无限轮询。
 */
export const POST_TOTAL_BUDGET_MS = 900_000

/**
 * 单问上限：2026-12-11 真机 Q0.5 一问挂了 5 分钟，整单预算**没触发**（它只在每问返回后才检查）。
 * 平台那层的 `ASK_BOT_INNER_TIMEOUT_MS` 是 300 秒，等于没有；这是工作流自己的那道闸。
 */
export const POST_QUESTION_TIMEOUT_MS = 45_000
/** 建群那一步的单问上限：建群＋拉 6 人本来就慢（真机 40 秒才建成，被 45 秒闸判成失败）。 */
export const POST_GROUP_CREATE_TIMEOUT_MS = 90_000

/**
 * 步骤的**读者可读名**（真机：读者只收到「巳蛇没在时限内答完」，不知道卡在哪）。
 * 超时/失败时塞进 detail，祖师爷照原话转述给读者。
 */
export const POST_STEP_LABELS: Readonly<Record<string, string>> = Object.freeze({
  'group-create': '建群',
  'group-kickoff': '群内开场',
  // 2026-12-13 真机截图：屏上冒出 `parallel-dispatch` —— 内部码顶到界面上了。
  'parallel-dispatch': '并行派前置',
  'poll-stall-nudge': '催一次进度',
  // 2026-12-13：时间线要覆盖全链（以前到 parallel-dispatch 就断了），这几步的中文名一起补上。
  'draft-poll': '等群里交稿',
  'publish-reviewed': '审稿通过',
  accepted: '接单',
  working: '写稿中',
  'ledger-override': '按账收口',
  final: '收口',
  // 2026-12-13 口径纠正：时间线只记「人干活的六棒」，基础设施步骤一律不进（它们只是机器在等）。
  'baton-verdict': '初判',
  'baton-candidates': '出候选',
  'baton-choose': '选观点',
  'baton-write': '写正文',
  'baton-review': '审稿',
  'baton-publish': '发布',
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
  // 兜底**不许回原始英文码**（那些人话在屏上就是这个样子：`parallel-dispatch`）。
  // 认不出来的统一写「其他步骤」，原码只留在日志里（日志那边记的是 step 原值）。
  return POST_STEP_LABELS[step] ?? '其他步骤'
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

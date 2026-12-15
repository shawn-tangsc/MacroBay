/**
 * 钩子的体积检查：**判什么**与**跑不跑得起来**分开，判定放在这里是为了能被用例钉住。
 *
 * 背景（2026-12-08）：`platform/product-registry/validate.ts` 在 `f91ec31b4` 里 496 → 536 落库，
 * 而规则本身没问题（同一份脚本以 `FILE_SIZE_PATHS` 单跑它当场红）。那么它一定是走了两条
 * **只打一行就放行**的分支之一：
 *   1. 超过 2s 预算 → 「本次跳过（未拦截）」；
 *   2. 跑不起来（退出码不是 0/1）→ 「本次没有检查」。
 *
 * 这两条都是错的，理由不是「应该更严格」，而是**这条检查是可判定且很便宜的**：实测 400 个文件
 * 76ms（含 node 启动），2s 预算是它真实成本的 26 倍。一个便宜的确定性检查一旦有静默放行，
 * 它就等于不存在——而这正是「超基线文件落库」第三次发生的方式。
 *
 * 所以现在的口径：
 * - 跑完 0 → 通过；跑完 1 → 违规（指名文件与两个数字）；
 * - 超时、杀信号、跑不起来 → **拦下并说清怎么绕过**。绕过只能显式（`SKIP_PRE_COMMIT=1`），
 *   不允许「因为没跑成所以算过」。
 */

export type FileSizeCheckInput = Readonly<{
  /** `spawnSync` 的退出码；被信号杀掉是 `null`。 */
  status: number | null
  /** 超时（`error.code === 'ETIMEDOUT'`）。 */
  timedOut: boolean
  stdout?: string | null
  stderr?: string | null
  /** spawn 层面的失败信息（例如可执行文件不存在）。 */
  spawnError?: string
}>

export type FileSizeCheckVerdict =
  | Readonly<{ decision: 'pass'; lines: readonly string[] }>
  | Readonly<{ decision: 'block'; lines: readonly string[] }>

/** 后继动作：违规时先抽离；没跑成时先确认检查为什么没跑起来——两者都不许「当作通过」。 */
const BLOCK_HINT = '紧急情况只能显式跳过：SKIP_PRE_COMMIT=1 git commit …（跳过的提交要自己跑 pnpm check:file-size）'

export function fileSizeCheckVerdict(input: FileSizeCheckInput): FileSizeCheckVerdict {
  const summary = (input.stdout ?? '').trim()
  if (input.timedOut) {
    return {
      decision: 'block',
      lines: [
        '✗ 体积检查超时，这次没有任何结论——按「没检查」处理，不放行（它实测只要几十毫秒，超时说明机器或脚本出了问题）',
        BLOCK_HINT
      ]
    }
  }
  if (input.status === 0) {
    return { decision: 'pass', lines: summary === '' ? [] : [summary] }
  }
  if (input.status === 1) {
    return {
      decision: 'block',
      lines: [
        '✗ 文件体积门禁未通过（只验本笔涉及的文件）：',
        (input.stderr ?? '').trimEnd(),
        '做法：先抽离再补功能；确实必须增长，就在同一提交里更新 scripts/file-size-baseline.json。',
        BLOCK_HINT
      ]
    }
  }
  const why = input.status === null
    ? (input.spawnError === undefined || input.spawnError === '' ? '被信号终止' : input.spawnError)
    : `退出码 ${input.status}`
  return {
    decision: 'block',
    lines: [
      `✗ 体积检查没能跑起来（${why}）——没跑成不等于没超标，按「没检查」处理，不放行`,
      '先自己跑一次 pnpm check:file-size 看它报什么，再提交。',
      BLOCK_HINT
    ]
  }
}

/** 两批路径去重合并，保留首次出现的顺序（报错按提交顺序读，读起来才顺）。 */
export function mergeSizePaths(staged: readonly string[], extra: readonly string[] = []): string[] {
  return [...new Set([...staged, ...extra].map((path) => path.replace(/^\.\//, '')).filter((path) => path !== ''))]
}

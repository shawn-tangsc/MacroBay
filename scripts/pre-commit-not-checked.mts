/**
 * 钩子里「这一次没检查成」的统一说法——**没有结论就不算通过**（2026-12-08 定）。
 *
 * 这类分支以前各自 `exit 0`：提交树落不出来、生成物生成不出来、树里没有 shellRegistry。
 * 它们都打一行就放行，于是一个「检查其实没发生」的提交看起来和通过一模一样。
 * 实测证据：`platform/product-registry/validate.ts` 536 行就是这样进的 HEAD。
 *
 * 两条边界，缺一条这个改动就会变成新的绕过理由：
 * - **必须说清怎么绕过**。拦下来但不说逃生口的检查，下一个人只会去找 `git commit --no-verify`
 *   或者干脆把钩子关掉——那比放行更糟。逃生口仍然是显式的 `SKIP_PRE_COMMIT=1`。
 * - **只拦「结构上不可能检查」**，不拦「机器忙没跑完」。预算超时是另一件事（见 tsc 那条），
 *   把它也变成阻塞会让忙机器上谁也提交不了。
 */

/** 逃生口的说法只写一处：改口径时不会有一半的提示过期。 */
export const NOT_CHECKED_ESCAPE = '紧急情况只能显式跳过：SKIP_PRE_COMMIT=1 git commit …（跳过的那一笔要自己跑 pnpm typecheck）'

export type NotCheckedVerdict = Readonly<{ decision: 'block'; lines: readonly string[] }>

/**
 * @param headline 哪一步没成（「提交树没能落出来」这种，人话）
 * @param detail 可选的技术细节（前几行原始错误），给想修的人
 */
export function notCheckedVerdict(headline: string, detail?: string): NotCheckedVerdict {
  const lines = [`✗ ${headline}——这一次**没有检查**，按「没通过」处理`]
  const trimmed = (detail ?? '').trim()
  if (trimmed !== '') lines.push(trimmed)
  lines.push(NOT_CHECKED_ESCAPE)
  return { decision: 'block', lines }
}

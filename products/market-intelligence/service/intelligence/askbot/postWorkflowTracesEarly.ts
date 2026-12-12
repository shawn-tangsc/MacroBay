import { capturePostOutline, outlineQuestion, OUTLINE_TIMEOUT_MS } from './postParallelBaton'
import { withQuestionDeadline } from './postWorkflowTimeouts'

/**
 * 开工卡 11 项 + 大纲六行 + 三拍 + 五段：**开场刚完、派活之前**一次问清（2026-12-13 真机）。
 *
 * 这一问原来挂在「取稿之后／发布之前」：那时巳蛇正在审稿、改稿、发布，问它只会排队——
 * 实测 `traces-ask ms=240007 chars=0`（等于两次 120 秒），11 项与大纲三键全空。
 * 开工卡本来就该在开工前交、大纲该在动笔前定，所以挪到群里刚开工、还没忙起来的时候。
 *
 * **只问一次**（120 秒）；拿不到就返回 undefined，调用方照旧记 `traces-empty` 与原因——
 * 不循环、不拿别的东西凑。抽成独立模块只为 `postWorkflow` 的体积（那文件顶在门禁上）。
 */
export async function captureTracesEarly(input: Readonly<{
  requestKey: string
  askWithStatus: (question: string) => Promise<{ status: string; text: string }>
  timeline: readonly Readonly<{ at: number; step: string; ms?: number; outcome: string; who?: string }>[]
  members: readonly string[]
  log: (event: string, fields: Record<string, unknown>) => void
}>): Promise<Record<string, unknown> | undefined> {
  let captured: Record<string, unknown> | undefined
  await capturePostOutline({
    requestKey: input.requestKey,
    askOutline: async () => {
      const raced = await withQuestionDeadline(input.askWithStatus(outlineQuestion()), OUTLINE_TIMEOUT_MS)
      return raced.ok && raced.value.status === 'ok' ? raced.value.text : undefined
    },
    askTarget: '巳蛇 · 新闻编辑部',
    board: { setVersionTraces: (_postId: string, _version: number, traces: Record<string, unknown>) => { captured = traces } },
    timeline: input.timeline,
    members: input.members,
    log: input.log
  })
  return captured
}

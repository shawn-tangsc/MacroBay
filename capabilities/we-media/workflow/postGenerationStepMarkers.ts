/**
 * 交付首行的固定标记 → 这一步（2026-12-14 用户与 Chief 定）。
 *
 * 为什么需要：同一单里巳蛇出现 5 步、写手出现 5 步，只按「谁说」认步，一旦群里缺了前几棒，
 * 后面整表前移（真机 01:16 那单：选观点被记成第 0 步「初判」，正文永远等不到）。
 *
 * 规则（Chief 2026-12-14 拍板）：**认步是路由，不是内容审查**——
 * 认到标记就按标记落位；标记缺失或不在全集里就回落 actor 顺序（运行时记 `step-matched-by-order`），
 * 绝不因为「内容不像这一步」拒收或判失败。
 *
 * 旧 8 棒（§9.47.3）：【初判】【素材单】【三候选】【选观点】【开工卡】【逻辑大纲】【正文】【终审】
 * （【标题】原为独立一棒；v74 起并入正文棒，是棒内小节标记，不再是提交标记/一步。）
 *
 * §9.60.1 三棒沿用旧 8 标记的子集【初判】【正文】【终审】，不新增【初读】标记；
 * `submit_delivery` 仍只按该单实际步骤表收（旧 8 单有 8 步、三棒单只有 3 步，同名初判不串单）。
 */
import { stepNameOf } from '@platform/ai/agent/capabilities/groupTask'
import type { GroupTaskStepSpec } from '@platform/ai/agent/capabilities/groupTask'

/** 标记 → 步骤表里的步骤名（`stepNameOf` 取交付说明冒号前那段）。 */
const MARKER_TO_STEP: Readonly<Record<string, string>> = Object.freeze({
  初判: '初判',
  素材单: '素材单',
  三候选: '三候选',
  选观点: '选观点',
  开工卡: '开工卡',
  逻辑大纲: '逻辑大纲',
  正文: '正文',
  终审: '终审'
})

/** 标记 → 步骤名（`submit_delivery` 的 `step` 入参也是这 8 个标记，工具按这里换名）。 */
export function stepNameOfMarker(marker: string): string | undefined {
  return MARKER_TO_STEP[marker.replace(/^【|】$/gu, '').trim()]
}

/** 全集（公告与技能要求只写这一份，别处不再抄；§9.60 起三棒沿用这个旧 8 标记全集）。 */
export const POSTGEN_STEP_MARKERS = Object.freeze(Object.keys(MARKER_TO_STEP).map((key) => `【${key}】`))

/** 三棒用的标记子集（新三棒单只认这三个；交错提交由运行时按步骤表回 step-not-expected）。 */
export const POSTGEN_THREE_STEP_MARKERS = Object.freeze(['【初判】', '【正文】', '【终审】'])

/** 取首行标记：只认交付首行的 `【…】`，其余行与散文里出现都不算（不猜）。 */
export function markerStepOf(data: string): string | undefined {
  const first = data.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? ''
  const matched = /^【([^】]{1,8})】/u.exec(first)
  if (matched === null) return undefined
  return MARKER_TO_STEP[matched[1]!]
}

/** 用例/守卫用：某个标记是否落在步骤表里（写错标记不会被静默吞掉）。 */
export function markerStepExistsIn(specs: readonly GroupTaskStepSpec[], marker: string): boolean {
  const step = MARKER_TO_STEP[marker.replace(/^【|】$/gu, '').trim()]
  return step !== undefined && specs.some((spec) => stepNameOf(spec) === step)
}

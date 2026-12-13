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
 * 全集只有这 11 个：【初判】【素材单】【三候选】【选观点】【开工卡】【逻辑大纲】【审卡】【正文】【审正文】【标题】【审标题】
 */
import { stepNameOf } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskSteps'
import type { GroupTaskStepSpec } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRuntime'

/** 标记 → 步骤表里的步骤名（`stepNameOf` 取交付说明冒号前那段）。 */
const MARKER_TO_STEP: Readonly<Record<string, string>> = Object.freeze({
  初判: '初判',
  素材单: '素材单',
  三候选: '三候选',
  选观点: '选观点',
  开工卡: '开工卡',
  逻辑大纲: '逻辑大纲',
  // 步骤表里那一步的交付说明开头是「审卡与大纲」，标记简称「审卡」。
  审卡: '审卡与大纲',
  正文: '正文',
  审正文: '审正文',
  标题: '标题',
  审标题: '审标题'
})

/** 标记 → 步骤名（`submit_delivery` 的 `step` 入参也是这 11 个标记，工具按这里换名）。 */
export function stepNameOfMarker(marker: string): string | undefined {
  return MARKER_TO_STEP[marker.replace(/^【|】$/gu, '').trim()]
}

/** 全集（公告与技能要求只写这一份，别处不再抄）。 */
export const POSTGEN_STEP_MARKERS = Object.freeze(Object.keys(MARKER_TO_STEP).map((key) => `【${key}】`))

/** 取首行标记：只认交付首行的 `【…】`，其余行与散文里出现都不算（不猜）。 */
export function markerStepOf(data: string): string | undefined {
  const first = data.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? ''
  const matched = /^【([^】]{1,8})】/u.exec(first)
  if (matched === null) return undefined
  return MARKER_TO_STEP[matched[1]!]
}

/** 用例/守卫用：某个标记是否落在步骤表里（写错标记不会被静默吞掉）。 */
export function markerStepExistsIn(specs: readonly GroupTaskStepSpec[], marker: string): boolean {
  const step = MARKER_TO_STEP[marker]
  return step !== undefined && specs.some((spec) => stepNameOf(spec) === step)
}

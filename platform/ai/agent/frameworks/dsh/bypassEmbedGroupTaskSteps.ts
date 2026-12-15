/**
 * 「按步排队」的纯函数（2026-12-13 用户拍板：任务卡是一串有序步骤，**同一个人可以出现多步**）。
 *
 * 为什么单独放：运行时主文件已贴 500 行门禁，而这里全是纯函数（可单独用例测）。
 * 规则只写在这里，别处不许再写一遍（「判据只能一处」）：
 *
 * 1. 步骤顺序由 `steps` 列表决定，**不由谁先说话决定**；
 * 2. 一条真消息只归**当前那一步的 actor**；当前步已交时，同一个人再说一句算对那一步的补充（覆盖）；
 *    交齐之后，成员再发言回填到**它自己最后那一步**（审 → 打回 → 改 → 再审就靠这条）；
 * 3. 每步「算不算交了」只看 `minChars`（缺省 0＝说了就算交）；内容怎么算够由业务给，运行时不懂内容。
 *
 * 旧式输入（每人一棒，`each`）不删，由 `stepSpecsOf` 按成员表顺序**转成步骤**——运行时内部只有一条路径。
 */
import type { GroupTaskMember, GroupTaskRun, GroupTaskStep, GroupTaskStepSpec, GroupTaskWorkflow } from './bypassEmbedGroupTaskRuntime.ts'

/**
 * 这一步交什么：步骤名取「交付说明」冒号前那段（初判 / 三候选 / 正文 / 审稿），
 * 由业务给的原话派生，运行时不按成员硬编码。取不到就是空串（页面不画）。
 */
export const stepNameOf = (spec: GroupTaskStepSpec): string => (spec.deliverable.split('：')[0] ?? '').trim()

/** 业务给的「这一棒交的是什么」：没给 steps 的旧式输入按成员表顺序转成每人一步。 */
export const stepSpecsOf = (
  workflow: GroupTaskWorkflow,
  members: readonly GroupTaskMember[]
): readonly GroupTaskStepSpec[] => {
  if (workflow.steps !== undefined && workflow.steps.length > 0) return workflow.steps
  return members.map((member) => ({ actor: member, deliverable: workflow.each?.[member.name] ?? '' }))
}

/** 这一步算不算交了：`data` 是成员原文，`minChars` 缺省 0（说了就算交）。 */
export const stepEnough = (spec: GroupTaskStepSpec, data: string): boolean =>
  data.trim().length >= (spec.minChars ?? 0)

/**
 * 这条消息归哪一步：
 * - 当前步的 actor → 归当前步（内容够就推进）；
 * - 刚交完那一步的 actor 又说一句 → 覆盖那一步（「收到，我这就写」之后交真稿就靠这条）；
 * - 全部交齐 → 归它**最后**那一步（审稿打回后改稿、复审都靠这条）。
 * 其余情况（别人插话、认不出的人）→ -1，不算任何一棒。
 */
export const stepIndexFor = (
  specs: readonly GroupTaskStepSpec[],
  cursor: number,
  speaker: string,
  /** 最近一条消息里被 @ 的那个人（临时指派）。只有它能把非成员的那一棒接走。 */
  assigned = ''
): number => {
  if (cursor < specs.length) {
    if (specs[cursor]!.actor.name === speaker) return cursor
    if (cursor > 0 && specs[cursor - 1]!.actor.name === speaker) return cursor - 1
    // 现场临时指派：被 @ 的人交的活算当前这一棒（00:12 真机：点的写手不在成员表上）；
    // 旁人插话仍然不算。
    if (assigned !== '' && speaker === assigned) return cursor
    return -1
  }
  for (let index = specs.length - 1; index >= 0; index -= 1) {
    if (specs[index]!.actor.name === speaker) return index
  }
  return -1
}

/** 从 `cursor` 往后推：本步有内容且够长才前进，遇到没交或不够的就停在那里。 */
export const advanceOf = (
  specs: readonly GroupTaskStepSpec[],
  cursor: number,
  slots: readonly (GroupTaskStep | undefined)[]
): number => {
  let next = cursor
  while (next < specs.length) {
    const step = slots[next]
    if (step === undefined || !stepEnough(specs[next]!, step.data)) break
    next += 1
  }
  return next
}

/** 一条宿主行 → 某一步的条目（时刻取宿主给的，没有就用现场观察时刻，不编）。 */
export const stepOfRow = (
  specs: readonly GroupTaskStepSpec[],
  index: number,
  actor: string,
  data: string,
  at: number,
  ms: number
): GroupTaskStep => Object.freeze({
  at: new Date(at).toISOString(),
  actor,
  name: stepNameOf(specs[index]!),
  data,
  ms: Math.max(0, ms),
  index
})

/**
 * 回读重放：把群里真消息按时间排好，用**同一套步骤规则**重放一遍，重建每一步的最后一条。
 * 和现场轮询共用 `stepIndexFor` / `advanceOf`——判据只有一处，回读不会算出第二个答案。
 */
export const replaySlotsOf = (
  specs: readonly GroupTaskStepSpec[],
  entries: readonly Readonly<{ actor: string; data: string; at: number }>[],
  started: number
): readonly (GroupTaskStep | undefined)[] => {
  const out: (GroupTaskStep | undefined)[] = new Array<GroupTaskStep | undefined>(specs.length).fill(undefined)
  let replayed = 0
  let prevAt = started
  for (const entry of entries) {
    const target = stepIndexFor(specs, replayed, entry.actor)
    if (target < 0) continue
    out[target] = stepOfRow(specs, target, entry.actor, entry.data, entry.at, entry.at - prevAt)
    prevAt = entry.at
    replayed = advanceOf(specs, replayed, out)
  }
  return out
}

/**
 * 占位 actor（如「本单写手」）的解析队列（2026-12-13 用户 C 方案）：
 * 步骤表里写占位、真名由业务钩子 `workflow.resolveActor` 按当前进度给出。
 *
 * 三条规矩：
 * 1. **解析一条冻结一条**：同一单全程同一个人，不许中途换人（业务钩子只读第 0 步）；
 * 2. 还没解析出来的步骤保持占位——占位不匹配任何人，所以旁听者说话不算这一棒、不推进 cursor；
 * 3. 解析只换名字，不动顺序与 `minChars`（认人与够不够是两个判据，别混）。
 */
export type GroupTaskActorQueue = Readonly<{
  /** 当前步骤表：已解析的换真名，没解析的仍是占位。 */
  specs: readonly GroupTaskStepSpec[]
  /** 用当前进度解析还没解析的步骤；返回这次解析出几条（0＝还没到能解析的时候）。 */
  resolve(run: GroupTaskRun): number
}>

export function actorQueueOf(
  workflow: GroupTaskWorkflow,
  specs: readonly GroupTaskStepSpec[],
  memberNames: readonly string[],
  log?: (event: string, fields?: Record<string, unknown>) => void
): GroupTaskActorQueue {
  const live = [...specs]
  const frozen = new Set<number>()
  // 步骤表里写的就是真人（在成员表里）的那些步不劳钩子；只有占位才解析。
  specs.forEach((spec, index) => { if (memberNames.includes(spec.actor.name)) frozen.add(index) })
  return {
    specs: live,
    resolve(run) {
      const hook = workflow.resolveActor
      if (hook === undefined) return 0
      let resolved = 0
      live.forEach((spec, index) => {
        if (frozen.has(index)) return
        const actor = hook(spec, run)
        if (actor === undefined) return
        frozen.add(index)
        live[index] = { ...spec, actor }
        log?.('group-task-actor-resolved', { step: index, from: spec.actor.name, to: actor.name })
        resolved += 1
      })
      return resolved
    }
  }
}

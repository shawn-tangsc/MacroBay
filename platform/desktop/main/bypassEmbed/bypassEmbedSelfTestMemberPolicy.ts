/**
 * 「测试群能力」成员选择位的注册处（2026-12-13）。
 *
 * 为什么在平台侧只留一个注册位：成员名单来自宿主 state（平台读），但**能不能当成员**要看产品数据——
 * `enabled: true` 与「最近没有 running 行」都在 `mi_work_log` 那一侧。平台不读产品库，
 * 由产品在启动时把选择位注册进来；没注册就报「挑不到」，不猜、不退回硬编码名字。
 */
import type { SelfTestMemberSelector } from './bypassEmbedSelfTestMembers'

let selector: SelfTestMemberSelector | undefined

/** 产品启动时调一次；重复注册以后一次为准（幂等）。 */
export function setSelfTestMemberSelector(next: SelfTestMemberSelector | undefined): void {
  selector = next
}

/** 现在生效的选择位；没注册是 `undefined`（调用方据此报「挑不到」，不许兜底）。 */
export function selfTestMemberSelector(): SelfTestMemberSelector | undefined {
  return selector
}

/** 用例用：清空注册。 */
export function forgetSelfTestMemberSelectorForTest(): void {
  selector = undefined
}

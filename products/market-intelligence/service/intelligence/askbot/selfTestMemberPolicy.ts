/**
 * 「测试群能力」的**成员选择口径**（产品侧，2026-12-13）。
 *
 * 为什么在产品侧：`enabled` 与「最近有没有在跑」都是产品数据（`workLogActors` / `mi_work_log`），
 * 平台不读产品库。平台只把宿主 state 里的可用成员交过来，这里按下面两条筛：
 *
 * 1. **必须是启用的生肖**：`enabled: false`（午马/亥猪）在记录契约里没有写点，
 *    点它们跑出来的两行写不进 `mi_work_log`——自测成员用它等于自测永远缺两行；
 * 2. **最近没有 running 行**：`statusSummary()` 的 `running > 0` 那只正在干活，不借来跑测试。
 *
 * 名字映射不到生肖（写手、助手这些非生肖 bot）一律不选：写点只收生肖的 actorKey。
 */
import type { SelfTestMemberSelector } from '@platform/desktop/main/bypassEmbed/bypassEmbedSelfTestMembers'

import { workLogActorOf } from '../../../contracts/workLogActors'
import { actorKeyOfBotName } from './askBotWorkLogSink'
import type { WorkLogStore } from '../store/workLogStore'

export function selfTestMemberSelectorOf(
  workLog: Pick<WorkLogStore, 'statusSummary'>
): SelfTestMemberSelector {
  return (usable) => {
    // 一次聚合查询拿到每只在干几条（读口按 work_key 折叠，不会把链上多行算成多件）。
    const busy = new Set(
      workLog.statusSummary()
        .filter((row) => row.running > 0)
        .map((row) => row.actorKey)
    )
    return usable.filter((member) => {
      const actorKey = actorKeyOfBotName(member.name)
      if (actorKey === undefined) return false
      if (!workLogActorOf(actorKey).enabled) return false
      return !busy.has(actorKey)
    })
  }
}

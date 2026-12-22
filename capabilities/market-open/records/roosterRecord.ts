import type { WorkLogActorDeclaration } from '@platform/agent-hall/contracts/workLog'

/**
 * 酉鸡 · 定时盘口 的记录结构（从 `workLogActors.ts` 抽出来：那份文件到 500 行门禁，
 * 与卯兔同一个理由）。
 *
 * 三格只说「这一场开盘发生了什么」，不复述模型原文：正文在分析文档里，殿行只引 `run` / `snapshot`。
 * 2026-12-15（Chief 拍口子）：库里的两格是**时区无关的事实** `session` + `queuedAt`；
 * `lateCatchUp` 不落库，由殿读口按当前读者时区与时间轴同一判据现算——存下来换一次时区就会打架。
 * `focusRef` 仍没有来源，保留缺口——登记了却没人写，比删掉更能看出「这一格还没接」。
 */
const valueKey = (slot: 'asia' | 'europe' | 'us'): string =>
  `pages.intelligence.portal.dashboard.workLog.field.rooster.value.${slot}`

export const roosterActorDeclaration: WorkLogActorDeclaration = {
  actorKey: 'zodiac-rooster',
  enabled: true,
  payloadSchemaVersion: 2,
  payload: {
    fields: [
      {
        name: 'session',
        records: '这是哪个开盘场次（亚洲 / 欧洲 / 美洲），闭集三选一；读不到就不写行',
        whenMissing: 'not-applicable',
        visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.rooster.session'],
        // 库里存 `asia`/`europe`/`us`；不映射的话抽屉会把内部码原样印给读者。
        valueKeys: { asia: valueKey('asia'), europe: valueKey('europe'), us: valueKey('us') }
      },
      {
        name: 'lateCatchUp',
        records: '是不是迟到补跑（读口现算，库里不存）；补跑必须显式标出，否则「准时看了一次」与「晚了补的」分不开',
        whenMissing: 'not-applicable',
        visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.rooster.lateCatchUp'],
      },
      {
        name: 'focusRef',
        records: '当日关注点的引用（关注点本身在别的读口，不复制正文）',
        whenMissing: 'empty',
        visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.rooster.focusRef'],
      }
    ]
  },
  writePoints: ['W2', 'W3'],
  eventKinds: ['work'],
  titleKeys: ['pages.intelligence.portal.dashboard.workLog.title.rooster.aiAction'],
  detailRef: ['run', 'snapshot'],
  explicitlyExcluded: '不复述模型原文（行标题只存键与参数）；不追涨跌、不给买卖方向。'
}

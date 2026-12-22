/**
 * 「官方日历腿现在是什么处境」——一处算、一处读（经济日历页的两/三态拆分用）。
 *
 * 日历页要把整页空框拆成「来源全关」与「本月确实没有」，而「官方腿有没有启用」是注册表 + 读者配置
 * 的事，属于本侧；页面不该自己遍历 `providerRegistry` 再判一次（两边各算一次迟早漂）。
 *
 * 三态而不是布尔，因为「停用」与「取不到」不是一回事：
 * - `disabled`：官方腿**全部未启用**——读者把它关了，去启用就能恢复；
 * - `enabled`：至少有一条**可用且已启用**的官方腿——有没有内容交给月投影回答；
 * - `unavailable`：没有可用且启用的腿，但存在**已判定不可用**的腿（今天只有 BLS，官方站 403、
 *   自动同步已停）。这一支不许落进 `disabled`（那不是读者关的），也不许算成「本月没有」。
 *
 * 判据只读注册表的 `unavailable` 与读者的 `enabled`，不碰健康记录、不碰采集状态。
 */
import type { CalendarOfficialFeedsProjectionPort } from '@capabilities/data-sources'
/**
 * 官方日历腿的 `sourceId` 集合：**从调用方传入的源声明派生，不在这里抄第二份**。
 *
 * 判据就是源定义的那两个字段（`kind: 'official-calendar'` 且挂在这张面板上）；源表归产品/能力包，
 * data-sources 不读全局注册表。
 */
export function officialCalendarSourceIds(
  sources: readonly Readonly<{ sourceId: string; kind: string; panels: readonly string[] }>[]
): readonly string[] {
  return Object.freeze(
    sources
      .filter((source) => source.kind === 'official-calendar' && source.panels.includes('economic-calendar'))
      .map((source) => source.sourceId)
  )
}

export type CalendarOfficialFeedsAvailability =
  | Readonly<{ state: 'disabled' }>
  | Readonly<{ state: 'enabled' }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

export type OfficialCalendarFeedView = Readonly<{
  sourceId: string
  enabled: boolean
  unavailable?: Readonly<{ reasonCode: string }>
}>

export function officialCalendarFeedsAvailability(
  sources: readonly OfficialCalendarFeedView[],
  officialSourceIds: readonly string[]
): CalendarOfficialFeedsAvailability {
  const official = sources.filter((source) =>
    officialSourceIds.includes(source.sourceId))
  /*
   * 顺序写死，别换：
   * 1. **一条都没启用** → `disabled`。这是「读者关的」，动作是去启用；全新安装就落这一档，
   *    不能因为 BLS 有那份"取不到"声明就说成不可用（那会让读者以为启用也没用）。
   * 2. 有**可用且启用**的腿（启用 **且** 没有不可用声明）→ `enabled`。
   * 3. 否则：读者确实启用了腿，但没有一条能用（今天就是只剩 BLS）→ `unavailable`。
   */
  if (!official.some((source) => source.enabled)) return Object.freeze({ state: 'disabled' })
  if (official.some((source) => source.enabled && source.unavailable === undefined)) return Object.freeze({ state: 'enabled' })
  const broken = official.find((source) => source.enabled && source.unavailable !== undefined)
  return Object.freeze({ state: 'unavailable', reasonCode: broken?.unavailable?.reasonCode ?? 'source-unavailable' })
}


/** 把官方腿判读接进 data-sources 投影端口的唯一实现（产品装配直接传它）。 */
export function calendarOfficialFeedsProjectionPort(): CalendarOfficialFeedsProjectionPort {
  return Object.freeze({
    officialSourceIds: (sources) => officialCalendarSourceIds(sources),
    availability: (sources, officialSourceIds) => officialCalendarFeedsAvailability(sources, officialSourceIds)
  })
}

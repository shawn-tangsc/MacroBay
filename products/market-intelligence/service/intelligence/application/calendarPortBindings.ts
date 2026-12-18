/**
 * 产品装配处把旧实现绑定到 event-watch 的日历端口（E3）。
 *
 * E3 到期条件（架构师裁定，写进提交说明）：
 * - `CalendarNotifyPort` / `EventLandedPort`：永久注入（产品绑现有通知运行时）。
 * - `PolicyPathLinkPort`：临时桥，到期 = `macro-research` 建包后改直连 `@capabilities/macro-research` 删除。
 * - `StreamLinePort`：中期等 hall 有通用采集流水实现后换实现，端口签名不变。
 * - `createMarketCalendarDisplayNames` 的 `priorityConcepts`：到期 = `macro-research` 建包后由它导出。
 */
import { getNotificationRuntime } from '@platform/notifications'
import {
  registerCalendarNotifyPort,
  registerEventLandedPort,
  registerStreamLinePort
} from '@capabilities/event-watch'

import { notifyCalendarRefreshFailed } from '../macro-calendar/0xrouter-calendar/marketCalendarRefreshNotifier'
import { notifyMacroEventLandings } from '../signals/macroEventLandedNotifier'
import { beginCalendarCollectionStreamLine } from '../macro-calendar/macroCalendarCollectionStreamLine'

export function installLegacyCalendarPorts(): void {
  registerCalendarNotifyPort({
    refreshFailed: async (notice, occurredAt) => {
      await notifyCalendarRefreshFailed(
        (request) => getNotificationRuntime().submit(request),
        notice,
        occurredAt
      )
    }
  })
  registerEventLandedPort({
    landings: async (landings, announced) => {
      await notifyMacroEventLandings(
        (request) => getNotificationRuntime().submit(request),
        landings,
        announced
      )
    }
  })
  registerStreamLinePort({
    collectionLine: (input) => {
      const stream = beginCalendarCollectionStreamLine(input.sourceId)
      if (input.outcome === 'completed') {
        stream.finish(input.added === undefined ? {} : { counts: { appended: input.added } })
        return
      }
      const outcome = {
        ...(input.reason === undefined ? {} : { reason: input.reason }),
        ...(input.reasonCode === undefined ? {} : { reasonCode: input.reasonCode })
      }
      if (input.outcome === 'skipped') stream.skip(outcome)
      else stream.fail(outcome)
    }
  })
}

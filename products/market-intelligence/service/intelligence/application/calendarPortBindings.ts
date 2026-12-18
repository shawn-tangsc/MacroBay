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
  registerCalendarNotificationAuthorPort,
  registerCalendarNotificationCopyPort,
  registerEventLandedPort,
  registerPolicyPathLinkPort,
  registerStreamLinePort,
  type PolicyPathLinkPort
} from '@capabilities/event-watch/browser'

import { notifyCalendarRefreshFailed } from '../macro-calendar/0xrouter-calendar/marketCalendarRefreshNotifier'
import { notifyMacroEventLandings } from '../signals/macroEventLandedNotifier'
import { beginCalendarCollectionStreamLine } from '../macro-calendar/macroCalendarCollectionStreamLine'
import { notificationAuthorOf } from '../../../contracts/notificationAuthorAgent'
import { calendarNotificationSentence } from '../macro-calendar/calendarNotificationCopy'

export function installLegacyCalendarPorts(): void {
  registerCalendarNotifyPort({
    refreshFailed: (notice, occurredAt) => {
      void notifyCalendarRefreshFailed(
        (request) => getNotificationRuntime().submit(request),
        notice,
        occurredAt
      )
    }
  })
  registerEventLandedPort({
    landed: ({ landings, announced }) => {
      void notifyMacroEventLandings(
        (request) => getNotificationRuntime().submit(request),
        landings,
        announced as unknown as Map<string, number>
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
  // E4：通知文案仍留在产品文案表（过渡期不迁），署名仍读产品角色表直到 C3；两个端口永久注入。
  registerCalendarNotificationCopyPort({
    sentence: (language, key) => calendarNotificationSentence(language, key)
  })
  registerCalendarNotificationAuthorPort({
    author: () => notificationAuthorOf('macro-calendar')
  })
}

export function installLegacyPolicyPathLinkPort(port: PolicyPathLinkPort): void {
  registerPolicyPathLinkPort(port)
}

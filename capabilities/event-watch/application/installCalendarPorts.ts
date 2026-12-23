/**
 * 日历能力端口的产品运行时绑定（E3/E4）：把通知运行时、采集流水与通知署名接到本包端口。
 *
 * 依赖平台通知运行时、data-sources 采集流水和本包自己的设置文案/角色声明，不访问产品代码。
 */
import { getNotificationRuntime } from '@platform/notifications'
import { beginSourceCollectionStreamLine as beginBaseSourceCollectionStreamLine } from '@capabilities/data-sources'

import { eventWatchActorDeclaration } from '../contracts/workLogActorDeclaration'
import { beginCalendarCollectionStreamLine } from '../macro-calendar/macroCalendarCollectionStreamLine'
import { calendarNotificationSentence } from '../macro-calendar/calendarNotificationCopy'
import { notifyCalendarRefreshFailed } from '../macro-calendar/0xrouter-calendar/marketCalendarRefreshNotifier'
import { calendarSettingsText } from '../settings/calendarSettingsText'
import { notifyMacroEventLandings } from '../signals/macroEventLandedNotifier'
import {
  registerCalendarNotificationAuthorPort,
  registerCalendarNotificationCopyPort,
  registerCalendarNotifyPort,
  registerEventLandedPort,
  registerStreamLinePort
} from './calendarPorts'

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
      const stream = beginCalendarCollectionStreamLine(input.sourceId, {
        resolveSourceName: (language, key) => calendarSettingsText[language][key] ?? '',
        beginSourceCollectionStreamLine: (streamInput) => beginBaseSourceCollectionStreamLine(streamInput, {
          actorNameOf: (sourceId, language) => sourceId.startsWith('macro-calendar-')
            ? (language === 'en-US' ? 'Ox' : '丑牛')
            : undefined,
          actorKeyOf: (sourceId) => sourceId.startsWith('macro-calendar-') ? 'zodiac-ox' : undefined,
          sourceNameOf: (sourceId) => sourceId
        })
      })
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
  registerCalendarNotificationCopyPort({
    sentence: (language, key) => calendarNotificationSentence(language, key)
  })
  registerCalendarNotificationAuthorPort({
    author: () => eventWatchActorDeclaration.actorKey
  })
}

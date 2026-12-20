/**
 * 仅供 event-watch 能力测试使用：登记日历采集流水端口的最小实现。
 *
 * 生产环境由产品 `calendarPortBindings` 注入（通知运行时、产品文案表、采集流水装配）；
 * 能力测试不能 import 产品，这里用本包自己的设置文案表 + data-sources 的采集流水装配出
 * 同形的流水行（丑牛 · 定时采集 · 源名 · 完成/失败/已跳过），供调度类用例断言。
 */
import { beginSourceCollectionStreamLine } from '@capabilities/data-sources'
import { beginCalendarCollectionStreamLine } from '../macro-calendar/macroCalendarCollectionStreamLine'
import { calendarSettingsText } from '../settings/calendarSettingsText'
import { registerStreamLinePort } from './calendarPorts'

export function installCapabilityCalendarPorts(): void {
  registerStreamLinePort({
    collectionLine: (input) => {
      const stream = beginCalendarCollectionStreamLine(input.sourceId, {
        resolveSourceName: (language, key) => calendarSettingsText[language][key] ?? '',
        beginSourceCollectionStreamLine: (streamInput) => beginSourceCollectionStreamLine(streamInput, {
          actorNameOf: (sourceId, language) => sourceId.startsWith('macro-calendar-')
            ? (language === 'en-US' ? 'Ox' : '丑牛')
            : undefined,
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
}

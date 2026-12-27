/**
 * 酉鸡 · 工作记录真实五步时间线读模型（产品 §23.10 / §23.11 W1–W9）。
 *
 * 只从当前版本的冻结记录取真实时刻：数据三步共用本版 `dataCutoff`（状态「随快照」），定调用
 * 产生本版的运行 `timeline.startedAt`（「运行开始」，不写完成），发布留档用 `timeline.publishedAt`
 * （「已发布」）。旧版无 `timeline` 保持空态；时间线形状读不了给 unavailable + 原因；不补造设计稿时刻。
 */
import type { ConditionSentenceLanguage, RecordRevision } from '@capabilities/market-open'
import type { RoosterMeetingStepView, RoosterMeetingView } from '../shared/rooster/roosterAnalysis'
import { reasonTextOf, textOf } from './roosterReadModelLabels'

function validInstant(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? value : null
}

export function mapMeeting(revision: RecordRevision, language: ConditionSentenceLanguage): RoosterMeetingView {
  const rawTimeline: unknown = revision.timeline
  if (rawTimeline === undefined) return { state: 'empty' }
  if (rawTimeline === null || typeof rawTimeline !== 'object') {
    return { state: 'unavailable', reasonCode: 'timeline-unavailable', reasonText: reasonTextOf('timeline-unavailable', language) }
  }
  const timeline = rawTimeline as Readonly<{ schemaVersion?: unknown; startedAt?: unknown; publishedAt?: unknown }>
  if (timeline.schemaVersion !== 1) {
    return { state: 'unavailable', reasonCode: 'timeline-unavailable', reasonText: reasonTextOf('timeline-unavailable', language) }
  }
  const dataCutoff = validInstant(revision.dataCutoff)
  const startedAt = validInstant(timeline.startedAt)
  const publishedAt = validInstant(timeline.publishedAt)
  const label = (note: 1 | 2 | 3 | 4 | 5): string => textOf(language, `pages.roosterAnalysis.meeting.step${note}`, '')
  const detail = (key: 'snapshot' | 'runStart' | 'published' | 'notRecorded'): string =>
    textOf(language, `pages.roosterAnalysis.meeting.detail.${key}`, '')
  const snapshotStep = (note: 1 | 2 | 3): RoosterMeetingStepView => ({
    at: dataCutoff,
    label: label(note),
    detail: dataCutoff === null ? detail('notRecorded') : detail('snapshot'),
    status: dataCutoff === null ? 'notRecorded' : 'snapshot'
  })
  return {
    state: 'available',
    steps: [
      snapshotStep(1),
      snapshotStep(2),
      snapshotStep(3),
      {
        at: startedAt,
        label: label(4),
        detail: startedAt === null ? detail('notRecorded') : detail('runStart'),
        status: startedAt === null ? 'notRecorded' : 'runStart'
      },
      {
        at: publishedAt,
        label: label(5),
        detail: publishedAt === null ? detail('notRecorded') : detail('published'),
        status: publishedAt === null ? 'notRecorded' : 'published'
      }
    ]
  }
}

import { expect, it } from 'vitest'

import type { ZodiacActorKey } from '../../../../contracts/workLog'
import type { WorkLogDetail, WorkLogListItem } from '../../../../service/intelligence/store/workLogReader'
import { resolveProductTextKey } from '../../../shared/i18n/productTextKey'
import { visibleFieldPairs } from './zodiacHallDetailDefaults'

const at = '2026-12-15T00:05:00.000Z'

const zh = (key: string): string => resolveProductTextKey('zh-CN', key)
const en = (key: string): string => resolveProductTextKey('en-US', key)

/** 殿的一单：只填这条用例关心的那几格，其余给能过类型的默认值。 */
function detailOf(item: Readonly<{
  actorKey: ZodiacActorKey
  payload?: Readonly<Record<string, unknown>>
  /** 读口现算的格子（不进库）：殿只认这里，存储里的同名旧值不作数。 */
  computedFields?: Readonly<Record<string, unknown>>
  detailRef?: Readonly<Record<string, unknown>>
}>): WorkLogDetail {
  const row: WorkLogListItem = {
    seq: 1, workKey: 'run:mi-ar-1', revision: 1, actorKey: item.actorKey,
    moduleId: 'market-intelligence', eventKind: 'ai-action', status: 'succeeded',
    titleKey: 'pages.intelligence.portal.dashboard.workLog.title.rooster.aiAction',
    titleParams: {}, occurredAt: at, recordedAt: at, bodyState: 'ok',
    detailRef: item.detailRef ?? {},
    ...(item.payload === undefined ? {} : { payload: item.payload }),
    ...(item.computedFields === undefined ? {} : { computedFields: item.computedFields })
  }
  return { workKey: row.workKey, items: [row], bodyState: 'ok' }
}

it('可见字段按 payload 取（契约是 payload.fields），标签与值都走两语文案', () => {
  const detail = detailOf({
    actorKey: 'zodiac-rooster',
    payload: { session: 'asia', queuedAt: '2026-12-15T00:05:00.000Z' },
    computedFields: { lateCatchUp: true }
  })
  expect(visibleFieldPairs(detail, zh)).toEqual([
    { label: '场次', value: '亚洲' },
    { label: '迟到补跑', value: '是' }
  ])
  expect(visibleFieldPairs(detail, en)).toEqual([
    { label: 'Session', value: 'Asia' },
    { label: 'Late catch-up', value: 'Yes' }
  ])
})

it('布尔值不许原样印 true / false', () => {
  const pairs = visibleFieldPairs(detailOf({ actorKey: 'zodiac-rooster', computedFields: { lateCatchUp: false } }), zh)
  expect(pairs).toEqual([{ label: '迟到补跑', value: '否' }])
  expect(pairs.map((pair) => pair.value)).not.toContain('false')
})

it('迟到补跑只认读口现算：没有现算值就不画这一格（旧行的布尔已被读口摘掉）', () => {
  // 读口把存量布尔摘掉、缺 queuedAt 时不给 computedFields（见 workLogLateCatchUp.test.ts）：
  // 殿拿到的就是这份投影，没这一格就不画，不拿旧口径顶。
  const legacy = detailOf({ actorKey: 'zodiac-rooster', payload: { session: 'asia' } })
  expect(visibleFieldPairs(legacy, zh)).toEqual([{ label: '场次', value: '亚洲' }])
})

it('现算值优先于 payload 里的同名值：同一格只有一个真相', () => {
  const conflict = detailOf({
    actorKey: 'zodiac-rooster',
    payload: { session: 'asia', lateCatchUp: true },
    computedFields: { lateCatchUp: false }
  })
  expect(visibleFieldPairs(conflict, zh)).toEqual([
    { label: '场次', value: '亚洲' },
    { label: '迟到补跑', value: '否' }
  ])
})

it('detailRef 里的同名值不再当字段读：只有指针，没有 payload 就不画', () => {
  const fromDetailRef = detailOf({ actorKey: 'zodiac-rooster', detailRef: { session: 'europe', lateCatchUp: true } })
  expect(visibleFieldPairs(fromDetailRef, zh)).toEqual([])
})

it('payload 里缺的字段不画；结构化值不许印成 [object Object]', () => {
  const partial = visibleFieldPairs(detailOf({ actorKey: 'zodiac-rooster', payload: { session: 'us' } }), zh)
  expect(partial).toEqual([{ label: '场次', value: '美洲' }])
  // 戌狗的缺口是结构（逐条对象），默认块表达不了：宁可不画，也不印一个看不懂的串。
  const structured = visibleFieldPairs(detailOf({ actorKey: 'zodiac-dog', payload: { gaps: [{ leg: 'oi', reason: 'lag' }] } }), zh)
  expect(structured).toEqual([])
  expect(JSON.stringify(structured)).not.toContain('[object Object]')
})

it('没声明映射的拉丁码不印；日期与中文值照旧显示（不动别的角色的写法）', () => {
  // 酉鸡场次声明了映射；没声明的码（内部词）宁可不画，也不原样上屏。
  const unmapped = visibleFieldPairs(detailOf({ actorKey: 'zodiac-ox', payload: { deliveryState: 'done' } }), zh)
  expect(unmapped).toEqual([])
  const dated = visibleFieldPairs(detailOf({ actorKey: 'zodiac-tiger', payload: { dataDay: '2026-12-14' } }), zh)
  expect(dated).toEqual([{ label: '数据日', value: '2026-12-14' }])
})

import { describe, expect, it } from 'vitest'

import type { WorkLogDetail, WorkLogListItem } from '@platform/agent-hall/read/workLogShapes'

import { visibleFieldPairs } from './detailFields'
import type { HallDeclarations } from './roster'

/**
 * 默认详情的可见字段口径（B2b-2b，随通用默认块从产品迁进壳）：
 * 只认声明里 `visible` + `labelKeys` 的格子；值从 `payload` 取、`computedFields` 优先；
 * 布尔走统一词、闭集码走 `valueKeys`、没声明映射的拉丁码不印、结构化值不印 [object Object]。
 */
const at = '2026-12-15T00:05:00.000Z'

const declarations: HallDeclarations = [
  {
    actorKey: 'rooster',
    enabled: true,
    payloadSchemaVersion: 1,
    eventKinds: ['work'],
    titleKeys: [],
    detailRef: [],
    payload: {
      fields: [
        { name: 'session', visible: true, labelKeys: ['lbl.session'], valueKeys: { asia: 'val.asia', us: 'val.us', europe: 'val.europe' } },
        { name: 'lateCatchUp', visible: true, labelKeys: ['lbl.late'] }
      ]
    }
  },
  {
    actorKey: 'ox',
    enabled: true,
    payloadSchemaVersion: 1,
    eventKinds: ['work'],
    titleKeys: [],
    detailRef: [],
    payload: { fields: [{ name: 'deliveryState', visible: true, labelKeys: ['lbl.delivery'] }] }
  },
  {
    actorKey: 'tiger',
    enabled: true,
    payloadSchemaVersion: 1,
    eventKinds: ['work'],
    titleKeys: [],
    detailRef: [],
    payload: { fields: [{ name: 'dataDay', visible: true, labelKeys: ['lbl.day'] }] }
  },
  {
    actorKey: 'dog',
    enabled: true,
    payloadSchemaVersion: 1,
    eventKinds: ['work'],
    titleKeys: [],
    detailRef: [],
    payload: { fields: [{ name: 'gaps', visible: true, labelKeys: ['lbl.gaps'] }] }
  },
  {
    actorKey: 'hidden',
    enabled: true,
    payloadSchemaVersion: 1,
    eventKinds: ['work'],
    titleKeys: [],
    detailRef: [],
    payload: { fields: [{ name: 'secret', labelKeys: ['lbl.secret'] }] }
  }
]

const zhText: Readonly<Record<string, string>> = {
  'lbl.session': '场次',
  'lbl.late': '迟到补跑',
  'lbl.delivery': '交付结果',
  'lbl.day': '数据日',
  'lbl.gaps': '缺口',
  'lbl.secret': '隐藏',
  'val.asia': '亚洲',
  'val.us': '美洲',
  'val.europe': '欧洲'
}
const enText: Readonly<Record<string, string>> = {
  'lbl.session': 'Session',
  'lbl.late': 'Late catch-up',
  'lbl.delivery': 'Delivery',
  'lbl.day': 'Data day',
  'lbl.gaps': 'Gaps',
  'lbl.secret': 'Hidden',
  'val.asia': 'Asia',
  'val.us': 'US',
  'val.europe': 'Europe'
}
const resolveWith = (table: Readonly<Record<string, string>>) => (key: string): string => table[key] ?? key
const zh = resolveWith(zhText)
const en = resolveWith(enText)
const zhWords = { yes: '是', no: '否' }
const enWords = { yes: 'Yes', no: 'No' }

function detailOf(item: Readonly<{
  actorKey: string
  payload?: Readonly<Record<string, unknown>>
  computedFields?: Readonly<Record<string, unknown>>
  detailRef?: Readonly<Record<string, unknown>>
}>): WorkLogDetail {
  const row: WorkLogListItem = {
    seq: 1, workKey: 'run:1', revision: 1, actorKey: item.actorKey,
    moduleId: null, eventKind: 'work', status: 'succeeded',
    titleKey: 'title.key', titleParams: {}, occurredAt: at, recordedAt: at, bodyState: 'ok',
    detailRef: item.detailRef ?? {},
    ...(item.payload === undefined ? {} : { payload: item.payload }),
    ...(item.computedFields === undefined ? {} : { computedFields: item.computedFields })
  }
  return { workKey: row.workKey, items: [row], bodyState: 'ok' }
}

describe('默认详情的可见字段', () => {
  it('可见字段按 payload 取（契约是 payload.fields），标签与值都走文案解析', () => {
    const detail = detailOf({
      actorKey: 'rooster',
      payload: { session: 'asia', queuedAt: '2026-12-15T00:05:00.000Z' },
      computedFields: { lateCatchUp: true }
    })
    expect(visibleFieldPairs(detail, declarations, zh, zhWords)).toEqual([
      { label: '场次', value: '亚洲' },
      { label: '迟到补跑', value: '是' }
    ])
    expect(visibleFieldPairs(detail, declarations, en, enWords)).toEqual([
      { label: 'Session', value: 'Asia' },
      { label: 'Late catch-up', value: 'Yes' }
    ])
  })

  it('布尔值不许原样印 true / false', () => {
    const pairs = visibleFieldPairs(detailOf({ actorKey: 'rooster', computedFields: { lateCatchUp: false } }), declarations, zh, zhWords)
    expect(pairs).toEqual([{ label: '迟到补跑', value: '否' }])
    expect(pairs.map((pair) => pair.value)).not.toContain('false')
  })

  it('迟到补跑只认读口现算：没有现算值就不画这一格', () => {
    const legacy = detailOf({ actorKey: 'rooster', payload: { session: 'asia' } })
    expect(visibleFieldPairs(legacy, declarations, zh, zhWords)).toEqual([{ label: '场次', value: '亚洲' }])
  })

  it('现算值优先于 payload 里的同名值：同一格只有一个真相', () => {
    const conflict = detailOf({
      actorKey: 'rooster',
      payload: { session: 'asia', lateCatchUp: true },
      computedFields: { lateCatchUp: false }
    })
    expect(visibleFieldPairs(conflict, declarations, zh, zhWords)).toEqual([
      { label: '场次', value: '亚洲' },
      { label: '迟到补跑', value: '否' }
    ])
  })

  it('detailRef 里的同名值不再当字段读：只有指针，没有 payload 就不画', () => {
    const fromDetailRef = detailOf({ actorKey: 'rooster', detailRef: { session: 'europe', lateCatchUp: true } })
    expect(visibleFieldPairs(fromDetailRef, declarations, zh, zhWords)).toEqual([])
  })

  it('payload 里缺的字段不画；结构化值不许印成 [object Object]', () => {
    const partial = visibleFieldPairs(detailOf({ actorKey: 'rooster', payload: { session: 'us' } }), declarations, zh, zhWords)
    expect(partial).toEqual([{ label: '场次', value: '美洲' }])
    const structured = visibleFieldPairs(detailOf({ actorKey: 'dog', payload: { gaps: [{ leg: 'oi', reason: 'lag' }] } }), declarations, zh, zhWords)
    expect(structured).toEqual([])
    expect(JSON.stringify(structured)).not.toContain('[object Object]')
  })

  it('没声明映射的拉丁码不印；日期与中文值照旧显示', () => {
    const unmapped = visibleFieldPairs(detailOf({ actorKey: 'ox', payload: { deliveryState: 'done' } }), declarations, zh, zhWords)
    expect(unmapped).toEqual([])
    const dated = visibleFieldPairs(detailOf({ actorKey: 'tiger', payload: { dataDay: '2026-12-14' } }), declarations, zh, zhWords)
    expect(dated).toEqual([{ label: '数据日', value: '2026-12-14' }])
  })

  it('未声明 visible 的字段不画；解析不出的标签不印键名', () => {
    const hidden = visibleFieldPairs(detailOf({ actorKey: 'hidden', payload: { secret: 'x' } }), declarations, zh, zhWords)
    expect(hidden).toEqual([])
    const unresolved = visibleFieldPairs(
      detailOf({ actorKey: 'rooster', payload: { session: 'asia' } }),
      declarations,
      (key) => key,
      zhWords
    )
    expect(unresolved).toEqual([])
  })
})

// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'

import {
  hallDetailLayerOf,
  registerHallDetailDefault,
  resetHallDetailContentsForTest,
  resolveHallDetailContent
} from '@platform/agent-hall/desktop/detailRegistry'
import type { HallDetailView } from '@platform/agent-hall/desktop/detailRegistry'
import { registerOxHallDetail } from './registerOxHallDetail'

afterEach(() => { resetHallDetailContentsForTest() })

describe('registerOxHallDetail', () => {
  it('把 zodiac-ox 注册成业务 override，并画出播报详情', () => {
    registerHallDetailDefault('zodiac-ox', () => null)
    registerOxHallDetail()
    expect(hallDetailLayerOf('zodiac-ox')).toBe('override')
    const renderer = resolveHallDetailContent('zodiac-ox')
    expect(renderer).toBeDefined()
    const detail: HallDetailView = {
      workKey: 'broadcast:b1',
      bodyState: 'ok',
      items: [{
        seq: 1, workKey: 'broadcast:b1', revision: 1, actorKey: 'zodiac-ox', moduleId: null,
        eventKind: 'work', status: 'succeeded', titleKey: '', titleParams: { period: '2026-12 期' },
        occurredAt: '2026-12-24T13:00:00.000Z', recordedAt: '2026-12-24T13:00:00.000Z', bodyState: 'ok',
        detailRef: { broadcast: 'b1' }, payload: { summary: '1 条 · 还有 57 分钟' }
      }]
    }
    const html = renderToStaticMarkup(renderer!(detail, (key) => key.split('.').at(-1) ?? key))
    expect(html).toContain('data-ox-detail="broadcast"')
    expect(html).toContain('1 条 · 还有 57 分钟')
    expect(html).toContain('oxDetailPeriod')
    expect(html).toContain('2026-12 期')
  })

  it('没有可展示内容时退回殿默认块', () => {
    const fallback = () => null
    registerHallDetailDefault('zodiac-ox', fallback)
    registerOxHallDetail()
    const renderer = resolveHallDetailContent('zodiac-ox')
    expect(renderer?.({
      workKey: 'unknown:1', bodyState: 'ok',
      items: [{
        seq: 1, workKey: 'unknown:1', revision: 1, actorKey: 'zodiac-ox', moduleId: null,
        eventKind: 'work', status: 'succeeded', titleKey: '', titleParams: {},
        occurredAt: '2026-12-24T13:00:00.000Z', recordedAt: '2026-12-24T13:00:00.000Z', bodyState: 'ok', detailRef: {}
      }]
    }, (key) => key)).toBeNull()
  })
})

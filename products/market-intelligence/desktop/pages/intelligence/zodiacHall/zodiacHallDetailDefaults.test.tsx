import { beforeEach, describe, expect, it } from 'vitest'

import type { WorkLogDetail } from '@platform/agent-hall/read/workLogShapes'
import {
  registerHallDetailDefault,
  resetHallDetailContentsForTest,
  resolveHallDetailContent
} from '@platform/agent-hall/desktop/detailRegistry'

import { registerMarketStateHallDetail, registerNewsAnalysisHallDetail } from './zodiacHallDetailDefaults'

/**
 * 产品业务详情注册（B2b-2b）：通用默认格子已进壳（容器按名册注册 `registerHallDetailDefault`），
 * 产品只登记子鼠市场状态 / 申猴新闻分析两条业务内容——overrides 永远优先、与注册顺序无关；
 * 申猴没有新闻分析投影时退回壳的默认块（不画半页空标题）。
 */
const at = '2026-12-12T08:00:00.000Z'

function detailOf(actorKey: string): WorkLogDetail {
  return {
    workKey: 'run:1',
    items: [
      {
        seq: 1, workKey: 'run:1', revision: 1, actorKey, moduleId: null, eventKind: 'work',
        status: 'succeeded', titleKey: 'title.key', titleParams: { object: '对象A' },
        occurredAt: at, recordedAt: at, bodyState: 'ok', detailRef: {}
      }
    ],
    bodyState: 'ok'
  }
}

const resolveText = (key: string): string => key

beforeEach(() => {
  resetHallDetailContentsForTest()
  registerMarketStateHallDetail()
  registerNewsAnalysisHallDetail()
})

describe('产品业务详情注册', () => {
  it('子鼠与申猴都登记成 overrides：先注册壳默认再注册业务，解析仍是业务那份', () => {
    // 业务注册先发生（import 本模块时），再模拟壳容器注册通用默认：overrides 仍优先。
    const shellDefault = () => null
    registerHallDetailDefault('zodiac-rat', shellDefault)
    registerHallDetailDefault('zodiac-monkey', shellDefault)
    expect(resolveHallDetailContent('zodiac-rat')).not.toBe(shellDefault)
    expect(resolveHallDetailContent('zodiac-monkey')).not.toBe(shellDefault)
  })

  it('申猴：没有新闻分析投影时退回壳的默认块，不自己造半页空标题', () => {
    const fallback = () => null
    registerHallDetailDefault('zodiac-monkey', fallback)
    const renderer = resolveHallDetailContent('zodiac-monkey')
    expect(renderer).toBeDefined()
    expect(renderer!(detailOf('zodiac-monkey'), resolveText)).toBeNull()
  })

  it('子鼠：专用块数据整单缺席时退回壳的默认块，不留空槽', () => {
    const fallback = () => null
    registerHallDetailDefault('zodiac-rat', fallback)
    const renderer = resolveHallDetailContent('zodiac-rat')!
    const bare: WorkLogDetail = {
      workKey: 'run:bare',
      items: [{ ...detailOf('zodiac-rat').items[0]!, titleParams: {} }],
      bodyState: 'ok'
    }
    // 默认块用标记函数换掉，确认走的是默认那一层（不是 null）。
    const marker = () => 'default-block' as never
    registerHallDetailDefault('zodiac-rat', marker)
    expect(renderer(bare, resolveText)).toBe('default-block')
  })
})

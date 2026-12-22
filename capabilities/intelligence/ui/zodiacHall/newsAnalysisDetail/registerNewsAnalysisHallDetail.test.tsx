import { beforeEach, describe, expect, it } from 'vitest'

import type { WorkLogDetail } from '@platform/agent-hall/read/workLogShapes'
import {
  registerHallDetailDefault,
  resetHallDetailContentsForTest,
  resolveHallDetailContent
} from '@platform/agent-hall/desktop/detailRegistry'

import { registerNewsAnalysisHallDetail } from './registerNewsAnalysisHallDetail'

const at = '2026-12-12T08:00:00.000Z'
const detailOf = (actorKey: string): WorkLogDetail => ({
  workKey: 'run:1',
  items: [{
    seq: 1, workKey: 'run:1', revision: 1, actorKey, moduleId: null, eventKind: 'work',
    status: 'succeeded', titleKey: 'title.key', titleParams: { object: '对象A' },
    occurredAt: at, recordedAt: at, bodyState: 'ok', detailRef: {}
  }],
  bodyState: 'ok'
})

beforeEach(() => {
  resetHallDetailContentsForTest()
  registerNewsAnalysisHallDetail()
})

describe('intelligence 殿详情注册', () => {
  it('申猴登记成 overrides：盖过壳默认块', () => {
    const shellDefault = () => null
    registerHallDetailDefault('zodiac-monkey', shellDefault)
    expect(resolveHallDetailContent('zodiac-monkey')).not.toBe(shellDefault)
  })

  it('没有新闻分析投影时退回壳的默认块，不自己造半页空标题', () => {
    const fallback = () => null
    registerHallDetailDefault('zodiac-monkey', fallback)
    const renderer = resolveHallDetailContent('zodiac-monkey')
    expect(renderer).toBeDefined()
    expect(renderer!(detailOf('zodiac-monkey'), key => key)).toBeNull()
  })
})

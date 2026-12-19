import { describe, expect, it } from 'vitest'

import { crossAssetStatusHint, crossAssetStatusHintKeys } from '@capabilities/market-watch/ui'
import { crossAssetStatusLightTone, type CrossAssetStatusLightInput } from '@capabilities/market-watch/ui'

/**
 * 卡头灯那句说明（Chief 2026-12-12）：三件事各说各的，**实时报价流不进灯、也不进这句**。
 *
 * 平台那句 warn 提示（`ui.cardStatus.hint.warn`）把「实时报价没连」「读数偏旧」「降级读取」折成
 * 一句「可能不是最新的，或已降级读取」，读者分不清该做什么。这里按源状态各出各的句子。
 */
const keys = Object.freeze({
  allUnreachable: 'UI.allUnreachable',
  allNotConnected: 'UI.allNotConnected',
  partialUnreadable: 'UI.partialUnreadable',
  partialNotConnected: 'UI.partialNotConnected',
  partialStale: 'UI.partialStale {time}'
})
const resolveText = (key: string) => key

describe('卡头灯说明：按源状态各说各的', () => {
  it('偏旧：带截止时刻，不改写成一个模糊词', () => {
    const sentence = crossAssetStatusHint({ tone: 'warn', states: ['reading', 'reading', 'stale'], staleAt: '14:31:07', keys, resolveText })
    expect(sentence).toBe('UI.partialStale 14:31:07')
    expect(crossAssetStatusHint({ tone: 'warn', states: ['stale'], staleAt: '14:31:07', keys, resolveText: key => key.replace('{time}', '14:31:07') }))
      .toBe('UI.partialStale 14:31:07')
  })

  it('不通 / 没接：各一句，不和「偏旧」混', () => {
    expect(crossAssetStatusHint({ tone: 'warn', states: ['unreachable', 'reading'], keys, resolveText })).toBe('UI.partialUnreadable')
    expect(crossAssetStatusHint({ tone: 'warn', states: ['not-connected', 'reading'], keys, resolveText })).toBe('UI.partialNotConnected')
    expect(crossAssetStatusHint({ tone: 'bad', states: ['unreachable', 'unreachable'], keys, resolveText })).toBe('UI.allUnreachable')
    // 灰＝读者自己没接或全关掉：行内已经写着「未接入」，卡头不再替他判断。
    expect(crossAssetStatusHint({ tone: 'muted', states: ['not-connected', 'not-connected'], keys, resolveText })).toBeUndefined()
  })

  it('灯是绿的或灰的：不给话（绿＝都通且新，灰＝还没有可判断的源）', () => {
    expect(crossAssetStatusHint({ tone: 'ok', states: ['reading', 'reading'], keys, resolveText })).toBeUndefined()
    expect(crossAssetStatusHint({ tone: 'muted', states: ['loading'], keys, resolveText })).toBeUndefined()
  })

  it('灯的计算里没有报价流：五条源都读到、只是实时报价没连，灯仍是绿', () => {
    // 类型上就没有 quotes 这个入口——报价流断开只影响「最新」那一格，不该让整卡的灯变黄。
    const input: CrossAssetStatusLightInput = {
      rows: [{ id: 'index', state: 'connected' }, { id: 'btc', state: 'connected' }, { id: 'eth', state: 'connected' }, { id: 'dxy', state: 'connected' }, { id: 'gold', state: 'connected' }],
      rowStateOf: () => undefined,
      snapshot: 'reading',
      indexUnavailable: false,
      quotesStale: false,
      macroUnreachable: false,
      macroReadings: []
    }
    expect(crossAssetStatusLightTone(input)).toBe('ok')
  })
})

import { describe, expect, it } from 'vitest'

import { newsWorkLogContentOf } from '../../../contracts/newsWorkLogContent'
import type { NewsSentimentRecord } from '@capabilities/intelligence'
import { createNewsSentimentJudgementReader } from '@capabilities/intelligence'
import { createNewsSentimentSqliteStore } from '@capabilities/intelligence'

/**
 * 殿行读口（Chief 2026-12-11）：写点不拼 SQL，只吃 `{object, summary}` 的输入。
 *
 * 夹具用**真库里那条真记录**（`item-binance-square-news:397762332201691`，申猴核过的那条），
 * `reason_text` 自带「中性：」前缀，正好把「方向写两遍」这个坑留在这一层。
 */
const ITEM_ID = 'item-binance-square-news:397762332201691'

const REAL: NewsSentimentRecord = {
  itemId: ITEM_ID,
  sourceId: 'binance-square-news',
  publishedAt: '2026-12-11T14:59:04.000Z',
  scoredAt: '2026-12-11T15:28:27.420Z',
  polarity: 'neutral',
  strength: 3,
  symbols: [],
  reasonCode: 'news.general.v1',
  caveats: [],
  engine: 'model',
  modelRef: 'ollama:default_model',
  promptVersion: 'news-field-v1',
  title: 'Senate Set to Take Up Funding Bill Hours Before Shutdown Deadline',
  titleZh: '参议院即将在停摆期限前数小时审议资金法案',
  reasonText: '中性：政府资金延续至3月19日但未通过全面拨款法案'
}

function storeWith(records: readonly NewsSentimentRecord[]) {
  const store = createNewsSentimentSqliteStore(':memory:')
  for (const record of records) store.upsertSentiment(record)
  return store
}

describe('殿行判定读口', () => {
  it('读得到：返回标题两版与判定三字段', () => {
    const reader = createNewsSentimentJudgementReader({ openStore: () => storeWith([REAL]) })
    expect(reader(ITEM_ID)).toEqual({
      itemId: ITEM_ID,
      title: REAL.title,
      titleZh: REAL.titleZh,
      polarity: 'neutral',
      strength: 3,
      reasonText: '中性：政府资金延续至3月19日但未通过全面拨款法案'
    })
  })

  it('读不到：没有这条 / 条目 id 空 → undefined，且不抛', () => {
    const reader = createNewsSentimentJudgementReader({ openStore: () => storeWith([REAL]) })
    expect(reader('item-not-scored')).toBeUndefined()
    expect(reader(undefined)).toBeUndefined()
    expect(reader('   ')).toBeUndefined()
  })

  it('库打不开 → undefined、不抛，失败交给调用方记；下一轮还会再试', () => {
    const failures: Array<{ itemId: string; error: unknown }> = []
    let opens = 0
    const reader = createNewsSentimentJudgementReader({
      openStore: () => {
        opens += 1
        throw new Error('news-sentiment-storage-unavailable')
      },
      onReadFailure: (itemId, error) => failures.push({ itemId, error })
    })
    expect(() => reader(ITEM_ID)).not.toThrow()
    expect(reader(ITEM_ID)).toBeUndefined()
    expect(failures).toHaveLength(2)
    expect((failures[0]!.error as Error).message).toBe('news-sentiment-storage-unavailable')
    // 打开失败不缓存：库恢复后同一个读口能读到内容。
    expect(opens).toBe(2)
  })

  it('取最新一条模型判定：规则兜底行不许盖掉模型判定', () => {
    const store = storeWith([
      REAL,
      // 2026-12-07 事故形状：同一条又落了一行引擎为 rules 的判定，时间更晚。
      { ...REAL, engine: 'rules', scoredAt: '2026-12-11T16:00:00.000Z', polarity: 'bullish', strength: 5 }
    ])
    const reader = createNewsSentimentJudgementReader({ openStore: () => store })
    expect(reader(ITEM_ID)).toMatchObject({ polarity: 'neutral', strength: 3 })
  })

  it('串上纯函数：object 是中文标题；判定里没有市场/受众，摘要就不写（不拿方向强度凑）', () => {
    const reader = createNewsSentimentJudgementReader({ openStore: () => storeWith([REAL]) })
    const judgement = reader(ITEM_ID)
    const content = newsWorkLogContentOf(ITEM_ID, judgement)
    // 摘要口径 2026-12-12 改成「影响哪些市场 · 谁最关心」：这条判定没有这两样，
    // 就不写 summary —— 不回头拿「中性 · 强度 3/5」顶上，那是内部标签。
    expect(content).toEqual({ object: '参议院即将在停摆期限前数小时审议资金法案' })
  })

  it('受众标签也带走：audience_tag 有值就出现，缺席则不出现', () => {
    const withAudience = createNewsSentimentJudgementReader({ openStore: () => storeWith([{ ...REAL, audienceTag: '矿企' }]) })
    expect(withAudience(ITEM_ID)?.audience).toBe('矿企')
    // 旧行没有这一列：键不出现，不写空串。
    const without = createNewsSentimentJudgementReader({ openStore: () => storeWith([REAL]) })
    expect(without(ITEM_ID)?.audience).toBeUndefined()
  })

  it('详情拆解块的三样也带走：事件类原键、实体名数组、引句数组（多值不拼串）', () => {
    const reader = createNewsSentimentJudgementReader({
      openStore: () => storeWith([{
        ...REAL,
        eventKind: 'exploit',
        entities: [{ name: 'Hylo', kind: 'org' }, { name: 'Accretion', kind: 'org' }],
        factQuotes: ['Our assessment was wrong', 'Losses are estimated at $9.86 million.']
      }])
    })
    expect(reader(ITEM_ID)).toMatchObject({
      eventKind: 'exploit',
      entities: ['Hylo', 'Accretion'],
      quotes: ['Our assessment was wrong', 'Losses are estimated at $9.86 million.']
    })
  })

  it('三样都没有（旧行）：键不出现，也不写空数组冒充「有这一块」', () => {
    const reader = createNewsSentimentJudgementReader({ openStore: () => storeWith([REAL]) })
    const judgement = reader(ITEM_ID)
    expect(judgement?.eventKind).toBeUndefined()
    expect(judgement?.entities).toBeUndefined()
    expect(judgement?.quotes).toBeUndefined()
  })

})

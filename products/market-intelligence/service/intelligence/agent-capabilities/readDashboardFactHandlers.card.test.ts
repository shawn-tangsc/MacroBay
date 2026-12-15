import { describe, expect, it, vi } from 'vitest'

/**
 * 情绪期权合并卡的时区口径（2026-12-05）：**只有一个来源**。
 *
 * 这里把「观潮自己的时区设置」mock 成 Europe/Lisbon——和本机进程时区（Asia/Shanghai）不同，
 * 所以「缺省取了进程时区」会被第一条用例抓住。这是那条红证的要点。
 */
vi.mock('../intelligenceModule', () => ({
  currentReaderTimeZone: () => 'Europe/Lisbon'
}))

const { handleGetSentimentOptionsCard } = await import('./readDashboardFactHandlers')

const AS_OF = '2026-12-05T00:30:00.000Z'

function depsWith(captured: Array<Record<string, unknown>>) {
  return {
    intelligenceModule: {
      publicQueryService: {
        querySentimentOptionsCard: async (input: Record<string, unknown>) => {
          captured.push(input)
          return { asOf: AS_OF, fearGreed: { state: 'available', score: 9 }, optionSkew: { state: 'unavailable' } }
        }
      }
    }
  } as never
}

describe('合并卡：timeZone 只有一个口径', () => {
  it('不传 timeZone → 用设置的时区（不是进程时区），并在返回里回显', async () => {
    const captured: Array<Record<string, unknown>> = []
    const result = (await handleGetSentimentOptionsCard({ asOf: AS_OF }, depsWith(captured)) as Record<string, unknown>)
    expect(captured[0]?.timeZone).toBe('Europe/Lisbon')
    expect(result.timeZoneUsed).toBe('Europe/Lisbon')
  })

  it('不传 与 传设置里那个时区，结果逐位相同', async () => {
    const a: Array<Record<string, unknown>> = []
    const b: Array<Record<string, unknown>> = []
    const omitted = await handleGetSentimentOptionsCard({ asOf: AS_OF }, depsWith(a))
    const explicit = await handleGetSentimentOptionsCard({ asOf: AS_OF, timeZone: 'Europe/Lisbon' }, depsWith(b))
    expect(omitted).toEqual(explicit)
    expect(a[0]?.timeZone).toBe(b[0]?.timeZone)
  })

  it('传一个不同的合法时区 → 按传入的算，并回显（不静默忽略）', async () => {
    const captured: Array<Record<string, unknown>> = []
    const result = (await handleGetSentimentOptionsCard(
      { asOf: AS_OF, timeZone: 'America/New_York' },
      depsWith(captured)
    ) as Record<string, unknown>)
    expect(captured[0]?.timeZone).toBe('America/New_York')
    expect(result.timeZoneUsed).toBe('America/New_York')
  })

  it('非法时区 → invalid-input，不猜', async () => {
    const captured: Array<Record<string, unknown>> = []
    await expect(
      handleGetSentimentOptionsCard({ asOf: AS_OF, timeZone: 'Mars/Olympus' }, depsWith(captured))
    ).rejects.toMatchObject({ code: 'invalid-input' })
    expect(captured).toHaveLength(0)
  })

  it('缺少 asOf → invalid-input', async () => {
    const captured: Array<Record<string, unknown>> = []
    await expect(handleGetSentimentOptionsCard({}, depsWith(captured))).rejects.toMatchObject({ code: 'invalid-input' })
  })
})

/**
 * 舆情卡片/抽屉的读者可见文案（`mi.newsSentiment.*`），归 intelligence 新闻域。
 *
 * 产品文案表不再复制这一组；原 `resolveProductOrSentimentTextKey` 在产品表查不到时回退到这里。
 */
export const newsSentimentCopy = {
  'zh-CN': {
    mi: {
      newsSentiment: {
        unavailable: '舆情暂时不可用。',
        // 2026-11-18：有新闻、但没判出来。三句分别对应「原因不明 / 模型没开 / 模型不可用」——
        // 都不许退回「这段时间没有相关消息」，那是一句假话。
        unjudged: '有新条目，但都还没有判定。',
        unjudgedModelOff: '有新条目，但都还没有判定——判断新闻方向用的模型没有开启，在舆情设置里开启后就会判出来。',
        unjudgedModelUnavailable: '有新条目，但都还没有判定——判断新闻方向用的模型暂时不可用，恢复后会判出来。',
        'sources-disabled': '数据源未开启',
        'collection-failed': '采集失败',
        'never-ran': '还没跑过',
        stale: '数据已过期 · 最后更新 {time}',
        quiet: '这段时间没有相关消息'
      }
    }
  },
  'en-US': {
    mi: {
      newsSentiment: {
        unavailable: 'News sentiment is unavailable.',
        unjudged: 'New stories arrived, but none has been judged yet.',
        unjudgedModelOff: 'New stories arrived, but none has been judged yet — the model that judges news direction is off; turn it on in Sentiment settings and they will be judged.',
        unjudgedModelUnavailable: 'New stories arrived, but none has been judged yet — the model that judges news direction is unavailable right now; they will be judged once it is back.',
        'sources-disabled': 'Data sources are off',
        'collection-failed': 'Collection failed',
        'never-ran': "Hasn't run yet",
        stale: 'Data is out of date · last updated {time}',
        quiet: 'No related news in this period'
      }
    }
  }
} as const

type CopyLanguage = keyof typeof newsSentimentCopy

function textAt(value: unknown, path: readonly string[]): string | undefined {
  let current: unknown = value
  for (const part of path) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return typeof current === 'string' ? current : undefined
}

export function resolveNewsSentimentText(
  language: CopyLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  if (!key.startsWith('mi.newsSentiment.')) return ''
  const template = textAt(newsSentimentCopy[language], key.split('.')) ?? ''
  if (template === '') return ''
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, name: string) =>
    params[name] === undefined ? match : String(params[name]))
}

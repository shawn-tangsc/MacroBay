/**
 * 「哪类 AI 调用进殿」的**源码级**守卫（设计 §9.7.1）。
 *
 * 判据挂在真实存在的两个入口上，不靠形容词：
 *  - **系统级单发**（标题翻译 / 新闻封闭字段分类 / 日历事件解读 / 数值补全推送）：一问一答，
 *    不是「agent 在做一件任务」——这几个文件**不许**出现 `recordWork` / `runAgentTask` / agent-hall 引用；
 *  - **agent 任务**（申猴的舆情打分）：走 agent 会话轮次，由转发层/发帖 sink 自动留痕——
 *    `newsSentimentScoringService` 里 `translationOnly: true` 表示本地只做翻译，评分在申猴那边；
 *    那条链必须经过 `writeAskBotWorkLog`（它现在是版本算法写口）。
 *
 * 这条守卫挡的是「顺手给系统级单发也加一行」——那会让殿上长出一堆「问了模型一次」的行。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const SERVICE = join(import.meta.dirname, '../..')

function read(relativePath: string): string {
  return readFileSync(join(SERVICE, relativePath), 'utf8')
}

/** 系统级单发：四个真实调用点（行号见设计 §9.7.1）。 */
const SINGLE_SHOT_FILES = [
  '../../../capabilities/data-sources/application/intelligenceTranslationService.ts',
  'intelligence/intelligenceModuleNewsSentiment.ts',
  'bootstrap.ts'
]

const FORBIDDEN = ['recordWork', 'runAgentTask', '@platform/agent-hall']

describe('系统级单发不写殿', () => {
  it('四个调用点所在文件不 import 留痕入口（标题翻译 / 封闭字段分类 / 事件解读 / 数值补全）', () => {
    const offenders: string[] = []
    for (const file of SINGLE_SHOT_FILES) {
      const text = read(file)
      for (const token of FORBIDDEN) {
        if (text.includes(token)) offenders.push(`${file} :: ${token}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('舆情打分不是系统级单发：本地只翻译，评分走申猴 agent 任务', () => {
    const services = read('../../../capabilities/intelligence/news-sentiment/newsSentimentServices.ts')
    expect(services).toContain('translationOnly: true')
    const scoring = read('../../../capabilities/intelligence/news-sentiment/newsSentimentScoringService.ts')
    expect(scoring).toContain('translationOnly')
  })

  it('agent 任务那条链经过发帖 sink 留痕（sink 现在是版本算法写口）', () => {
    const wire = read('../../../capabilities/we-media/entry/wirePostBoard.ts')
    expect(wire).toContain('writeAskBotWorkLog')
    const sink = read('../../../capabilities/we-media/records/askBotWorkLogSink.ts')
    // C8：产品薄壳 `workLogAppendNext` 删掉后，sink 直接走平台版本算法写口。
    expect(sink).toContain('@platform/agent-hall/runtime/versionedAppend')
    expect(sink).toContain('appendVersioned')
  })
})

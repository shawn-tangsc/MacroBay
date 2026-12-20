import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { newsInterpretationTemplateText } from '@capabilities/intelligence/browser'
import { productText } from '../desktop/shared/i18n/productText'

/**
 * 「刚刚收到消息 / Just received」与五段标题**只许有一处字面量**（Chief 2026-12-07）。
 *
 * 为什么要有这条：手机推送在服务侧、读不到桌面文案表；两边各写一份字面量，改一处另一处不动，
 * 读者就会看到两套说法。现在唯一定义在 `contracts/newsInterpretationTemplateText.ts`，
 * 模板与 `productText` 都引用同一个值。这条守卫做两件事：
 * 1. 全仓生产代码里这两个串的**字面量**命中数 = 1（就是 contracts 那份）；
 * 2. 文案表取到的值与 contracts **是同一个值**（引用同一个常量，不是抄了一份）。
 *
 * 排除 `*.test.ts`：用例里出现这些字是断言内容，不是第二份定义。
 */
/** 扫描 `products/` 与 `capabilities/`（模板文本已随能力包走；仓库根会扫进 node_modules）。 */
const ROOT = new URL('../../../', import.meta.url).pathname
const SCANNED_ROOTS = ['products', 'capabilities'] as const

function productionFiles(directory: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(directory)) {
    if (name === 'node_modules') continue
    const path = join(directory, name)
    const stat = statSync(path)
    if (stat.isDirectory()) {
      out.push(...productionFiles(path))
      continue
    }
    if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue
    out.push(path)
  }
  return out
}

/** 只算**字符串字面量**：注释里提一嘴这个句子（说明为什么要固定它）不算第二份定义。 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function countOccurrences(needle: string): readonly string[] {
  const quoted = new RegExp(`['"\`]${needle}['"\`]`)
  return SCANNED_ROOTS
    .flatMap(root => productionFiles(join(ROOT, root)))
    .filter(path => quoted.test(stripComments(readFileSync(path, 'utf8'))))
    .map(path => path.slice(ROOT.length).replace(/^\//, ''))
    .sort()
}

describe('舆情解读文案：字面量只许一处', () => {
  it('keeps the fixed first lines as a single definition', () => {
    expect(newsInterpretationTemplateText.receivedLine['zh-CN']).toBe('刚刚收到消息')
    const contractsCopy = 'capabilities/intelligence/contracts/newsInterpretationTemplateText.ts'
    for (const sentence of ['刚刚收到消息', 'Just received']) {
      expect(countOccurrences(sentence), sentence).toEqual([contractsCopy])
    }
  })

  it('has the copy table reference the same value, not a copy of it', () => {
    const zh = productText['zh-CN'].pages.intelligence.portal.dashboard.newsInterpretationTemplate
    const en = productText['en-US'].pages.intelligence.portal.dashboard.newsInterpretationTemplate
    // 同一个对象/值：改了 contracts 一处，文案表跟着变。
    expect(zh.receivedLine).toBe(newsInterpretationTemplateText.receivedLine['zh-CN'])
    expect(en.receivedLine).toBe(newsInterpretationTemplateText.receivedLine['en-US'])
    expect(zh.sectionTitles).toBe(newsInterpretationTemplateText.sectionTitles['zh-CN'])
    expect(en.sectionTitles).toBe(newsInterpretationTemplateText.sectionTitles['en-US'])
  })
})

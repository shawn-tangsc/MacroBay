import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

/**
 * 日历「时间占位词」守卫（2026-12-02 事故）：
 *
 * 一个 `timePending`（「待定」/「TBD」）同时兜住了三种完全不同的情况——有时刻、有日期没时刻、
 * 读失败。读者读到「待定」以为是「以后会补上」，而实际上那几行是规则算出来的整日事件，
 * 日期早就是确定的。同一个状态词压住两种事实，就是「缺少」与「拿不到」写反的那一类。
 *
 * 这条守卫管两件事，都刻意做成**只减不增**的棘轮：
 *  1. **回落点只许消失，不许新增**：任何渲染代码里再出现「没时刻就回落到占位词」的写法即红。
 *     `KNOWN_FALLBACK_SITES` 是今天还欠的三处；改完一处就要从名单里删一处，不删即红（过期条目）。
 *  2. **占位词不许散落在代码里**：`待定` / `时间待定` / `Time TBD` / `TBD` 只许作为文案表的值出现，
 *     代码里写死这几个字等于绕开文案表另开一份，且下次改口径时只改一边。
 *
 * 判据不是「禁止显示占位词」——「有时刻这个概念、来源没给」那一档仍然合法。它禁的是
 * **拿一个词去兜住不止一种情况**，以及**代码里再长出第二份说法**。
 *
 * 复算：`pnpm exec vitest run scripts/calendarTimePlaceholder.test.mts`
 */

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const SCAN_ROOTS = [
  'products/market-intelligence/desktop',
  'products/market-intelligence/desktop/pages',
  'capabilities/event-watch/ui'
]
const COPY_TABLE = 'products/market-intelligence/desktop/shared/i18n/productText.ts'

/**
 * 这两份文件按定义就是「词的清单」，不是「词出现在界面上」：
 * - 文案表：占位词的**唯一**合法落点（值定义在这里）；
 * - 慎用词表：它列的是**不许给读者看的词**，`口径待定` 出现在里面是被禁止的证据，不是被使用。
 */
const WORD_LIST_FILES: readonly string[] = [
  COPY_TABLE,
  'products/market-intelligence/desktop/shared/i18n/bannedTerms.ts'
]
const PLACEHOLDER = /待定|Time TBD|TBD/u

/**
 * 今天还欠着的回落点（相对仓库根、`/` 分隔）。
 *
 * 只许删、不许加：删到空集，这条欠账才算收完。加一条要在这个文件的 diff 里说明理由，
 * 并在提交说明里点名——名单是「还没改的地方」，不是「允许这么写的地方」。
 */
export const KNOWN_FALLBACK_SITES: readonly string[] = [
  'products/market-intelligence/desktop/features/macro/economic-calendar/UnmappedCalendarEventRow.tsx',
  'products/market-intelligence/desktop/features/macro/economic-calendar/CalendarEventRow.tsx',
  'capabilities/event-watch/ui/calendar/MarketCalendarCard.tsx'
]

export type SourceFile = Readonly<{ file: string; text: string }>

/**
 * 这一行是不是「拿占位词填空」的用法。
 *
 * 判据刻意宽：**只要用了 `timePending` 就算**（除了纯类型声明）。因为这个词存在的唯一目的
 * 就是「没时刻时顶上去」，任何一处真实使用都是那一档回落；把它窄成「必须有 `??` 才算」，
 * 会漏掉 `return text.timePending` 这种直接返回的写法——那同样会把「待定」印到读者眼前。
 */
export function isTimePlaceholderFallback(line: string): boolean {
  if (!/timePending/u.test(line)) return false
  // 纯类型声明（`timePending: string`）不是用法：它只是把文案表里的键接进 props 类型。
  if (/^\s*[A-Za-z_$][\w$]*\??:\s*string\s*;?\s*$/u.test(line)) return false
  return true
}

/** 扫描结果：回落点所在文件（去重、排序）+ 代码里出现的占位词字面量（文件:行）。 */
export function inspectTimePlaceholders(sources: readonly SourceFile[]): Readonly<{
  fallbackFiles: readonly string[]
  literals: readonly string[]
}> {
  const fallback = new Set<string>()
  const literals: string[] = []
  for (const source of sources) {
    if (WORD_LIST_FILES.includes(source.file)) continue
    source.text.split('\n').forEach((line, index) => {
      if (isTimePlaceholderFallback(line)) {
        fallback.add(source.file)
        return
      }
      // 注释里提到这个词不算用法：注释描述的正是要被改掉的旧行为，代码删了注释还留着是另一条规矩管。
      if (/^\s*(?:\/\/|\*|\/\*)/u.test(line)) return
      if (PLACEHOLDER.test(line)) literals.push(`${source.file}:${index + 1}`)
    })
  }
  return { fallbackFiles: [...fallback].sort(), literals: literals.sort() }
}

function walk(directory: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(directory)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue
    const full = join(directory, entry)
    if (statSync(full).isDirectory()) {
      files.push(...walk(full))
      continue
    }
    if (!/\.tsx?$/u.test(entry)) continue
    if (entry.includes('.test.') || entry.includes('.spec.')) continue
    files.push(full)
  }
  return files
}

function repositorySources(): SourceFile[] {
  const seen = new Set<string>()
  const sources: SourceFile[] = []
  for (const root of SCAN_ROOTS) {
    for (const absolute of walk(join(ROOT, root))) {
      const file = relative(ROOT, absolute).split(sep).join('/')
      if (seen.has(file)) continue
      seen.add(file)
      sources.push({ file, text: readFileSync(absolute, 'utf8') })
    }
  }
  return sources
}

describe('calendar time placeholder', () => {
  it('keeps the fallback sites inside the recorded debt, and reports which ones were fixed', () => {
    const { fallbackFiles } = inspectTimePlaceholders(repositorySources())
    const added = fallbackFiles.filter((file) => !KNOWN_FALLBACK_SITES.includes(file))
    const fixed = KNOWN_FALLBACK_SITES.filter((file) => !fallbackFiles.includes(file))
    // 新增一处回落 = 又用同一个词兜住两种事实，直接红。
    expect(added, `新的「没时刻就回落成占位词」写法：${added.join(', ')}`).toEqual([])
    // 已经改好的要从名单里删掉，否则名单会越来越像「允许这么写」的白名单。
    expect(fixed, `这几处已经不再回落，请从 KNOWN_FALLBACK_SITES 里删掉：${fixed.join(', ')}`).toEqual([])
  })

  it('keeps the placeholder words out of code, so the copy table stays the only place', () => {
    const { literals } = inspectTimePlaceholders(repositorySources())
    expect(literals, `代码里写死了占位词：${literals.join(', ')}`).toEqual([])
  })

  it('is a real guard: a fourth fallback and a hard-coded word both go red', () => {
    const injected = inspectTimePlaceholders([
      {
        file: 'products/x/NewRow.tsx',
        text: [
          "const time = item.time ?? text.unifiedDay.timePending",
          "const label = entry.at ? entry.at : '待定'"
        ].join('\n')
      }
    ])
    expect(injected.fallbackFiles).toEqual(['products/x/NewRow.tsx'])
    expect(injected.literals).toEqual(['products/x/NewRow.tsx:2'])
  })

  it('does not mistake a type declaration or a comment for a fallback', () => {
    const clean = inspectTimePlaceholders([
      {
        file: 'products/x/CleanRow.tsx',
        text: [
          '  timePending: string',
          '// 以前的写法是「没有时刻就写待定」，这条注释本身不是回落点',
          '  const time = item.time ?? item.dayTiming'
        ].join('\n')
      }
    ])
    expect(clean).toEqual({ fallbackFiles: [], literals: [] })
  })
})

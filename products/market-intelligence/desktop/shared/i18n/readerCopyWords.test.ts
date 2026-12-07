import { describe, expect, it } from 'vitest'
import { marketIntelligenceNotificationCopy } from './text/notifications'
import { productText } from './productText'

/**
 * 会上屏的文案里不许出现「这一拍 / 上一拍 / 本拍」。
 *
 * 用户 2026-12-08 抓到正文写「这一拍岔开了」，同一批文案里我们自己的两处也带着这个词：芯片原因
 * 「这一拍没读到数据，所以还判不了」、腿状态通知「{leg}这一拍没有交易」。读者不知道「拍」是什么，
 * 一句话里出现两次就看不懂了。
 *
 * 题面那边另有一条守卫（内部词不许进配置文本）；这一条守的是**读者能看见的那两套表**：
 * `productText`（页面与牌子）与通知文案。两处都是纯数据，所以直接走对象不出文件系统。
 *
 * 只查用户点名否掉的三个词，不查「触发 / 快照 / 切片」：那几个词在读者文案里有正当用法
 * （「规则触发，已开始分析」），一律禁掉会把好句子也判死。
 */
const REJECTED_WORDS = ['这一拍', '上一拍', '本拍'] as const

type CopyEntry = Readonly<{ path: string; text: string }>

function stringLeaves(node: unknown, path: string, out: CopyEntry[]): void {
  if (typeof node === 'string') {
    out.push({ path, text: node })
    return
  }
  if (node === null || typeof node !== 'object') return
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    stringLeaves(value, path === '' ? key : `${path}.${key}`, out)
  }
}

function offendersOf(table: unknown): readonly string[] {
  const leaves: CopyEntry[] = []
  stringLeaves(table, '', leaves)
  return leaves
    .filter(entry => REJECTED_WORDS.some(word => entry.text.includes(word)))
    .map(entry => `${entry.path} = ${entry.text}`)
}

describe('读者可见文案里的内部话', () => {
  it('productText：没有「这一拍 / 上一拍 / 本拍」', () => {
    expect(offendersOf(productText)).toEqual([])
  })

  it('通知文案：没有「这一拍 / 上一拍 / 本拍」', () => {
    expect(offendersOf(marketIntelligenceNotificationCopy)).toEqual([])
  })
})

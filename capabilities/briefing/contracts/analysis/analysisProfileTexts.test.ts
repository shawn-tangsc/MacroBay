/**
 * 生成的导读常量必须与 `.md` 逐字一致，且每一份被路由表引用的 profile 都有正文。
 *
 * 两条判据各挡一类错：
 * 1. 改了 `.md` 没重新生成 → 常量还是旧的，产物里念的是上一版导读（这条红）。
 * 2. 路由表指向一个不存在的文件 → 运行时缺档（fail-closed 会把分析整条打死），这里先红。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { analysisProfileTexts } from '@capabilities/briefing/browser'
import { analysisProfilesByCategory, analysisProfilesByModuleId } from '@capabilities/briefing/browser'

const root = join(__dirname, '../../../..')
const profileDirs = [
  'capabilities/market-watch/analysis/profiles', 'capabilities/macro-research/analysis/profiles',
  'capabilities/sentiment/analysis/profiles', 'capabilities/funds-ledger/analysis/profiles',
  'capabilities/derivatives/analysis/profiles', 'capabilities/intelligence/analysis/profiles',
  'capabilities/event-watch/analysis/profiles', 'capabilities/market-open/analysis/profiles',
  'platform/ai/analysis-run/profiles'
].map((dir) => join(root, dir))
const profilePathOf = (name: string): string => {
  for (const dir of profileDirs) { try { readFileSync(join(dir, name)); return join(dir, name) } catch { /* next */ } }
  throw new Error(`profile markdown not found: ${name}`)
}

describe('generated analysis profile texts', () => {
  it('matches every profile markdown verbatim', () => {
    for (const [file, text] of Object.entries(analysisProfileTexts)) {
      const onDisk = readFileSync(profilePathOf(file), 'utf8')
      expect(text, `${file} 与磁盘上的 markdown 不一致：改了 .md 要重新生成常量`).toBe(onDisk)
    }
  })

  /**
   * 首句长度这条约束（2026-12-01 用户「怎么还有...？？？」的根因）。
   *
   * 推送正文取到第一个句号为止，所以**模型把整段用「；」串成一句**时，手机上必然被兜底截断、
   * 尾巴挂「…」。抬高上限只是把问题往后推（40→90→120→300 已经抬了三次），根因在写法上：
   * 首句必须短、必须是一句完整的话。这条守卫钉两处——约束在文本里、正例自己守规矩。
   */
  it('tells every profile to keep the first sentence short, and its own example obeys', () => {
    for (const [file, text] of Object.entries(analysisProfileTexts)) {
      // 02（辰龙短判断）自己的首句上限是 50 字，其余档沿用「第一句要短」/≤60 字。
      const shortRule = file === '02-ust-rates-policy-path.md'
        ? { instruction: '不超过 50 字', max: 50 }
        : { instruction: '第一句要短', max: 60 }
      expect(text, `${file} 缺首句长度约束（${shortRule.instruction}）`).toContain(shortRule.instruction)
      const example = text.split('## 正例')[1]
      expect(example, `${file} 没有正例`).toBeTypeOf('string')
      const firstLine = example!.split('\n').find(line => line.startsWith('>')) ?? ''
      // 正例的第一**句**（到第一个句号为止）：模型照着正例学，正例首句长它就会写长。
      const firstSentence = firstLine.replace(/^>\s*/u, '').split('。')[0] + '。'
      expect(firstSentence.length, `${file} 的正例首句 ${firstSentence.length} 字，超过 ${shortRule.max}`).toBeLessThanOrEqual(shortRule.max)
    }
  })

  it('covers every profile the routing tables point at', () => {
    const referenced = new Set<string>([
      ...Object.values(analysisProfilesByCategory).map(profile => profile.file),
      ...Object.values(analysisProfilesByModuleId).map(profile => profile.file)
    ])
    for (const file of referenced) {
      expect(analysisProfileTexts[file as keyof typeof analysisProfileTexts], `${file} 没有生成正文`).toBeTypeOf('string')
    }
    expect(referenced.size).toBe(Object.keys(analysisProfileTexts).length)
  })
})

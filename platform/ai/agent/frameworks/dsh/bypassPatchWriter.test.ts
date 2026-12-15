import { describe, expect, it } from 'vitest'

import {
  PATCH_SECTIONS,
  assemblePatch,
  hasEntryRow,
  presentSections
} from './bypassPatchWriter.ts'

/**
 * 覆盖层只有一个写者：这些用例守的是「两个写者各写一次，两段都得在」，以及
 * 「摘某一段不许碰别处」——2026-12-05 就是在这里丢过 `welcomeNoticeVersion`。
 */

const presetBlock = [
  PATCH_SECTIONS.presets[0],
  '- insert:',
  '    - id: preset-chief',
  PATCH_SECTIONS.presets[1]
].join('\n')

const noticeBlock = [
  PATCH_SECTIONS.notice[0],
  '- id: ui-settings-general',
  '  config:',
  '    welcomeNoticeVersion: "2026-09-28.1"',
  PATCH_SECTIONS.notice[1]
].join('\n')

const mcpBlock = [
  PATCH_SECTIONS.mcp[0],
  '- insert:',
  '    - id: mcp-macrobay-platform',
  PATCH_SECTIONS.mcp[1]
].join('\n')

const ws = (dir: string): string[] => [
  '- id: workspace-controller',
  '  config:',
  `    documentsDirectory: "${dir}"`
]

describe('覆盖层单一写者：两段都不许丢', () => {
  it('A→B：先写预置、再写首启说明，两段都在', () => {
    let text = ''
    text = assemblePatch(text, { presets: presetBlock })
    text = assemblePatch(text, { notice: noticeBlock })
    expect(text).toContain('preset-chief')
    expect(text).toContain('welcomeNoticeVersion')
  })

  it('B→A：顺序反过来也一样', () => {
    let text = ''
    text = assemblePatch(text, { notice: noticeBlock })
    text = assemblePatch(text, { presets: presetBlock })
    expect(text).toContain('preset-chief')
    expect(text).toContain('welcomeNoticeVersion')
  })

  it('A→A：同一段写两次，别处仍然在', () => {
    let text = assemblePatch('', { presets: presetBlock, notice: noticeBlock })
    text = assemblePatch(text, { presets: presetBlock })
    expect(text.split(PATCH_SECTIONS.presets[0])).toHaveLength(2)
    expect(text).toContain('welcomeNoticeVersion')
  })

  it('三段一起写：每一段都在，且互不吞并', () => {
    const text = assemblePatch('', { presets: presetBlock, notice: noticeBlock, mcp: mcpBlock })
    expect(presentSections(text)).toEqual(['presets', 'notice', 'mcp'])
  })
})

describe('覆盖层单一写者：只碰自己的段', () => {
  it('别人的覆盖行与手写内容逐字保留', () => {
    const foreign = ['- id: agent-default-model', '  config:', '    model: deepseek-v4.1-flash', ''].join('\n')
    const text = assemblePatch(foreign, { notice: noticeBlock })
    expect(text).toContain('agent-default-model')
    expect(text).toContain('welcomeNoticeVersion')
  })

  it('remove：摘掉 ds-bot 段时，别处不动', () => {
    const dsbot = [
      PATCH_SECTIONS.dsbot[0],
      '- id: bot',
      '  config:',
      '    updateCheck: false',
      PATCH_SECTIONS.dsbot[1]
    ].join('\n')
    const withBoth = assemblePatch('', { notice: noticeBlock, dsbot })
    const after = assemblePatch(withBoth, { remove: ['dsbot'] })
    expect(after).not.toContain('updateCheck')
    expect(after).toContain('welcomeNoticeVersion')
  })

  it('工作区行重复时收成一行（2026-12-05 见过的形状）', () => {
    const dup = [...ws('/a'), '', ...ws('/b'), ''].join('\n')
    const text = assemblePatch(dup, { workspaceDirectory: '/c' })
    expect((text.match(/^- id: workspace-controller$/gm) ?? [])).toHaveLength(1)
    expect(text).toContain('documentsDirectory: "/c"')
  })
})

describe('覆盖层单一写者：别人的同名条目改过时不覆盖', () => {
  it('文件里已有 ui-settings-general 的覆盖行 → 认得出来（调用方据此不写自己那段）', () => {
    expect(hasEntryRow('- id: ui-settings-general\n  config: {}\n', 'ui-settings-general')).toBe(true)
    expect(hasEntryRow(`- id: "ui-settings-general"\n`, 'ui-settings-general')).toBe(true)
    expect(hasEntryRow('- id: ui-settings-other\n', 'ui-settings-general')).toBe(false)
  })
})

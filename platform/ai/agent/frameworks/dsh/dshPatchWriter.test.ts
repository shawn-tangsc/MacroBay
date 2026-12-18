import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  PATCH_SECTIONS,
  presentSections,
  readPatchText
} from './dshPatchWriter.ts'

/**
 * 各段写者各自原地替换标记段；这里守的是共用标记段的识别与读取助手——
 * 启动准备靠 `presentSections` 记出「本该有哪几段」。
 */

describe('覆盖层段落识别', () => {
  it('两段都在时按固定顺序列出', () => {
    const text = [
      PATCH_SECTIONS.presets[0],
      '- insert: []',
      PATCH_SECTIONS.presets[1],
      PATCH_SECTIONS.notice[0],
      '- id: ui-settings-general',
      PATCH_SECTIONS.notice[1],
      ''
    ].join('\n')
    expect(presentSections(text)).toEqual(['presets', 'notice'])
  })

  it('只有头没有尾的标记段不算存在', () => {
    expect(presentSections(PATCH_SECTIONS.mcp[0])).toEqual([])
    expect(presentSections('')).toEqual([])
  })
})

describe('覆盖层文本读取', () => {
  it('文件不存在时返回空串，存在时返回原文', () => {
    const home = mkdtempSync(join(tmpdir(), 'mb-patch-text-'))
    try {
      expect(readPatchText(home)).toBe('')
      const dir = join(home, 'profiles', 'web')
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'cordis.patch.yml'), '- id: demo\n', 'utf8')
      expect(readPatchText(home)).toBe('- id: demo\n')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

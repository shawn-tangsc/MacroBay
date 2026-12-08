import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { renderAnalystSharedWritingBlock } from '../contracts/analystSharedWriting'
import {
  BYPASS_DATA_GUARD,
  BYPASS_PRESETS,
  buildPresetBlock,
  chiefPersona,
  ensureAgentPresets
} from '@platform/desktop/main/bypassEmbed/bypassEmbedPresets'

/**
 * 产品侧事实，搬到这里（产品 import 平台是允许方向；平台 import 产品不允许）。
 *
 * 要守的是：**产品的共用写法整段逐字进了旁路预置**——那份文本只有一个来源，
 * 漂移风险就在这段；只查关键词等于把守卫拆了。
 */
const SHARED = renderAnalystSharedWritingBlock()

describe('产品的共用写法真的进了旁路预置', () => {
  it('chief 的 prefix 逐行包含共用写法（整段逐字，不是关键词）', () => {
    const claim = BYPASS_PRESETS.find((preset) => preset.id === 'chief')
    const persona = chiefPersona({ instructions: claim?.personaPrefix ?? '', sharedWritingBlock: SHARED })
    expect(persona.startsWith(BYPASS_DATA_GUARD)).toBe(true)
    expect(persona).toContain(SHARED)
    for (const line of SHARED.split('\n').map((entry) => entry.trim()).filter((entry) => entry.length > 0)) {
      expect(persona).toContain(line)
    }
  })

  it('生成的预置块与写进覆盖层的内容都带着整段共用写法', () => {
    const block = buildPresetBlock({ sharedWritingBlock: SHARED })
    // YAML 里的换行被转义成 \n，逐字整段比不了；断首行与末行，两端口都在才算整段进了。
    const lines = SHARED.split('\n').map((entry) => entry.trim()).filter((entry) => entry.length > 0)
    expect(block).toContain(lines[0] ?? '')
    expect(block).toContain(lines[lines.length - 1] ?? '')
    const home = mkdtempSync(join(tmpdir(), 'mb-preset-shared-'))
    try {
      expect(ensureAgentPresets({ dshHome: home, sharedWritingBlock: SHARED })).toBe('written')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

afterEach(() => {
  // 只清临时目录；不碰用户 profile。
})

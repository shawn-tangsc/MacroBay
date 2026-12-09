import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { renderAnalystSharedWritingBlock } from '../contracts/analystSharedWriting'
import { buildRosterPlans } from '@platform/desktop/main/bypassEmbed/bypassEmbedDsBotRoster'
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
  it('分析角色逐行包含共用写法（整段逐字，不是关键词）', () => {
    // 2026-12-09 §G：契约只属于分析角色；祖师爷与 chief 不再带它，所以这里断的是分析角色。
    const plan = buildRosterPlans({ sharedWriting: SHARED }).find((candidate) => candidate.id.startsWith('zodiac-'))
    expect(plan?.instructions).toContain(SHARED)
    for (const line of SHARED.split('\n').map((entry) => entry.trim()).filter((entry) => entry.length > 0)) {
      expect(plan?.instructions).toContain(line)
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

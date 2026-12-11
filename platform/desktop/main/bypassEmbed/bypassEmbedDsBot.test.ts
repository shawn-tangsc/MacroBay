import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  BYPASS_DS_BOT_MODEL,
  BYPASS_DS_BOT_ROSTER,
  DS_BOT_POLICY_BLOCK_BEGIN,
  DS_BOT_PRESET_ENV,
  buildBotsPreset,
  buildPolicyBlock,
  dsBotPresetEnabled,
  ensureDsBotBundleEntry,
  ensureDsBotPresets
} from './bypassEmbedDsBot'

const roots: string[] = []
function tempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mb-dsbot-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const patchPath = (dshHome: string): string => join(dshHome, 'profiles', 'web', 'cordis.patch.yml')
const statePath = (dshHome: string): string => join(dshHome, 'bot', 'state.json')

/** 造一个「真的存在」的会话目录：bot id 就是会话 id。 */
function realSession(dshHome: string, id: string): void {
  mkdirSync(join(dshHome, 'sessions', '--workspace--', id), { recursive: true })
}

function writeBots(dshHome: string, bots: Record<string, Record<string, unknown>>, mainBotIds: string[]): void {
  mkdirSync(join(dshHome, 'bot'), { recursive: true })
  writeFileSync(statePath(dshHome), JSON.stringify({ version: 1, mainBotIds, bots }), 'utf8')
}

describe('ds-bot 出厂策略：「整块替换」的坑（谁只写一个键就红）', () => {
  it('策略行必须把 updateCheck / telemetry / codeMode 三个键写全', () => {
    const block = buildPolicyBlock()
    expect(block).toContain('updateCheck: false')
    expect(block).toContain('telemetry: false')
    expect(block).toContain('codeMode:')
    expect(block).toContain('      enabled: false')
    expect(block).toMatch(/- id: bot\n {2}config:/)
  })

  it('分段的检查线由我们定：checkRatio 0.5（ds-bot 默认 0.8 太靠后）', () => {
    // 2026-12-12 真机：338 条未分段 → 请求体 616KB 被上游切在 \u 转义中间 → JSON 坏。
    // ds-bot 的换段检查线 = 可用窗口 × checkRatio（parts.js / steward.js），默认 0.8。
    const block = buildPolicyBlock()
    expect(block).toContain('checkRatio: 0.5')
  })
})

describe('ds-bot 出厂策略：开关解析与默认打开', () => {
  it('默认打开；只有显式 off 才关（逃生口，不是产品设置项）', () => {
    expect(dsBotPresetEnabled({})).toBe(true)
    expect(dsBotPresetEnabled({ [DS_BOT_PRESET_ENV]: 'on' })).toBe(true)
    expect(dsBotPresetEnabled({ [DS_BOT_PRESET_ENV]: 'off' })).toBe(false)
  })

  it('关着时什么都不写：不建文件、不碰已有内容', () => {
    const dshHome = tempHome()
    expect(ensureDsBotPresets({ dshHome, enabled: false })).toBe('skipped: disabled')
    expect(existsSync(patchPath(dshHome))).toBe(false)
    expect(existsSync(statePath(dshHome))).toBe(false)
  })

  it('关着时只撤我们自己那一块，别的条目原样保留', () => {
    const dshHome = tempHome()
    mkdirSync(join(dshHome, 'profiles', 'web'), { recursive: true })
    const base = ['- id: workspace-controller', '  config:', '    documentsDirectory: /tmp/ws', ''].join('\n')
    writeFileSync(patchPath(dshHome), base, 'utf8')

    expect(ensureDsBotPresets({ dshHome, enabled: true })).toBe('written')
    expect(readFileSync(patchPath(dshHome), 'utf8')).toContain(DS_BOT_POLICY_BLOCK_BEGIN)

    expect(ensureDsBotPresets({ dshHome, enabled: false })).toBe('written')
    const after = readFileSync(patchPath(dshHome), 'utf8')
    expect(after).not.toContain(DS_BOT_POLICY_BLOCK_BEGIN)
    expect(after).toContain('documentsDirectory: /tmp/ws')
  })
})

describe('ds-bot Bot 存档：只修复、不伪造', () => {
  it('打开时写策略块，但**不新建 Bot**（伪造 id 会导致会话打不开）', () => {
    const dshHome = tempHome()
    expect(ensureDsBotPresets({ dshHome, enabled: true })).toBe('written')
    expect(readFileSync(patchPath(dshHome), 'utf8')).toContain('updateCheck: false')
    expect(existsSync(statePath(dshHome))).toBe(false)
  })

  it('没有会话目录的 Bot → 清掉（我们当初伪造的那些）', () => {
    const dshHome = tempHome()
    writeBots(dshHome, {
      'session-fake1': { name: 'Chief', role: '市场解读主理人', color: 'deepseek', model: null },
      'session-fake2': { name: '舆情分析师', role: '舆情', color: 'orange' }
    }, ['session-fake1', 'session-fake2'])

    expect(ensureDsBotPresets({ dshHome, enabled: true })).toBe('written')
    const after = JSON.parse(readFileSync(statePath(dshHome), 'utf8')) as { bots: Record<string, unknown>; mainBotIds: string[] }
    expect(Object.keys(after.bots)).toEqual([])
    expect(after.mainBotIds).toEqual([])
  })

  it('有会话的 Bot → 补 model / agentPreset，用户选过的模型与其它字段不动', () => {
    const dshHome = tempHome()
    realSession(dshHome, 'session-real1')
    realSession(dshHome, 'session-real2')
    writeBots(dshHome, {
      'session-real1': { name: 'Chief', role: '市场解读主理人', color: 'deepseek', model: null, instructions: '我自己写的' },
      'session-real2': { name: '宏观事件分析师', role: '宏观事件', color: 'violet', model: 'deepseek-official/deepseek-pro' }
    }, ['session-real1'])

    expect(ensureDsBotPresets({ dshHome, enabled: true })).toBe('written')
    const after = JSON.parse(readFileSync(statePath(dshHome), 'utf8')) as { bots: Record<string, Record<string, unknown>> }
    expect(after.bots['session-real1']!.model).toBe(BYPASS_DS_BOT_MODEL)
    expect(after.bots['session-real1']!.agentPreset).toBe('chief')
    expect(after.bots['session-real1']!.instructions).toBe('我自己写的')
    expect(after.bots['session-real2']!.model).toBe('deepseek-official/deepseek-pro')
    expect(after.bots['session-real2']!.agentPreset).toBe('macro-event-analyst')

    const again = readFileSync(statePath(dshHome), 'utf8')
    expect(ensureDsBotPresets({ dshHome, enabled: true })).toBe('already')
    expect(readFileSync(statePath(dshHome), 'utf8')).toBe(again)
  })

  it('写不进去要具名（页面不为它起不来）', () => {
    const dshHome = tempHome()
    mkdirSync(dshHome, { recursive: true })
    writeFileSync(join(dshHome, 'profiles'), 'not a directory')
    const result = ensureDsBotPresets({ dshHome, enabled: true })
    expect(result.startsWith('failed: ')).toBe(true)
  })
})

describe('ds-bot 花名册构建（将来走它自己的创建路径时用）', () => {
  let seq = 0
  const preset = buildBotsPreset({ now: () => 1, newId: () => `session-fixed-${seq++}` })

  it('每个 Bot 都带 model 与 agentPreset（会话要模型才开得起来）', () => {
    const bots = Object.values(preset.bots)
    expect(bots).toHaveLength(BYPASS_DS_BOT_ROSTER.length)
    for (const bot of bots) {
      expect(bot.model).toBe(BYPASS_DS_BOT_MODEL)
      expect(typeof bot.agentPreset).toBe('string')
    }
    expect(preset.mainBotIds).toEqual(['session-fixed-0'])
  })

  it('传入图片头像时写 image（data URL），不写 shape', () => {
    const image = 'data:image/png;base64,AAAA'
    const single = buildBotsPreset({
      roster: [{ name: 'Chief', role: '主理人', color: 'deepseek', image, main: true, agentPreset: 'chief' }],
      newId: () => 'x'
    })
    expect(single.bots.x!.avatar).toEqual({ image })
  })
})

describe('ds-bot 出厂策略：bundle 声明只在包真的在时加', () => {
  const manifest = (bundles: string[], deps: Record<string, string>) =>
    JSON.stringify({ name: 'p', private: true, dsh: { profile: { bundles } }, dependencies: deps }, null, 2)

  it('包不在 → 不加（声明装不上的 bundle 会让旁路起不来）', () => {
    const dir = tempHome()
    const before = manifest(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'], {})
    writeFileSync(join(dir, 'package.json'), before, 'utf8')
    expect(ensureDsBotBundleEntry({ profileDir: dir, enabled: true, packagePresent: false }))
      .toBe('skipped: package-missing')
    expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(before)
  })

  it('包在 → 写进 bundles 与 dependencies；关掉时再撤掉', () => {
    const dir = tempHome()
    writeFileSync(join(dir, 'package.json'), manifest(['@deepseek-ai/dsh-base'], {}), 'utf8')
    expect(ensureDsBotBundleEntry({ profileDir: dir, enabled: true, packagePresent: true, version: '0.4.9' })).toBe('written')
    const on = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dsh: { profile: { bundles: string[] } }; dependencies: Record<string, string>
    }
    expect(on.dsh.profile.bundles).toContain('ds-bot')
    expect(on.dependencies['ds-bot']).toBe('0.4.9')

    expect(ensureDsBotBundleEntry({ profileDir: dir, enabled: false, packagePresent: true })).toBe('written')
    const off = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dsh: { profile: { bundles: string[] } }; dependencies: Record<string, string>
    }
    expect(off.dsh.profile.bundles).not.toContain('ds-bot')
    expect(off.dependencies['ds-bot']).toBeUndefined()
  })
})

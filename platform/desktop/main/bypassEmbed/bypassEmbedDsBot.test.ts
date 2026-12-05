import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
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

describe('ds-bot 出厂策略：「整块替换」的坑（谁只写一个键就红）', () => {
  it('策略行必须把 updateCheck / telemetry / codeMode 三个键写全', () => {
    const block = buildPolicyBlock()
    // 这一条是本文件的核心理由：覆盖层一行是整块替换，漏写 codeMode 会把它从关变成开。
    expect(block).toContain('updateCheck: false')
    expect(block).toContain('telemetry: false')
    expect(block).toContain('codeMode:')
    expect(block).toContain('      enabled: false')
    expect(block).toMatch(/- id: bot\n {2}config:/)
  })

  it('三个键缺一不可（逐个删掉都必须让这条断言红）', () => {
    const lines = buildPolicyBlock().split('\n')
    const required = ['updateCheck: false', 'telemetry: false', 'codeMode:', 'enabled: false']
    for (const key of required) {
      expect(lines.some((line) => line.trim() === key)).toBe(true)
    }
  })
})

describe('ds-bot 出厂策略：开关解析与默认关闭', () => {
  it('默认打开；只有显式 off 才关（逃生口，不是产品设置项）', () => {
    expect(dsBotPresetEnabled({})).toBe(true)
    expect(dsBotPresetEnabled({ [DS_BOT_PRESET_ENV]: 'on' })).toBe(true)
    expect(dsBotPresetEnabled({ [DS_BOT_PRESET_ENV]: '1' })).toBe(true)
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

describe('ds-bot 出厂策略：打开时写哪些', () => {
  it('写策略块 + 四个 Bot（一个主 Bot、头像按图形预置）', () => {
    const dshHome = tempHome()
    expect(ensureDsBotPresets({ dshHome, enabled: true })).toBe('written')

    const patch = readFileSync(patchPath(dshHome), 'utf8')
    expect(patch).toContain('updateCheck: false')
    expect(patch).toContain('codeMode:')

    const state = JSON.parse(readFileSync(statePath(dshHome), 'utf8')) as {
      mainBotIds: string[]
      bots: Record<string, { name: string; avatar: { shape?: string } }>
    }
    const bots = Object.values(state.bots)
    expect(bots).toHaveLength(BYPASS_DS_BOT_ROSTER.length)
    expect(state.mainBotIds).toHaveLength(1)
    expect(state.bots[state.mainBotIds[0]!]!.avatar.shape).toBe('whale')
    expect(bots.map((bot) => bot.name)).toEqual(BYPASS_DS_BOT_ROSTER.map((member) => member.name))
  })

  it('传入图片头像时写 image（data URL），不写 shape', () => {
    const dshHome = tempHome()
    const image = 'data:image/png;base64,AAAA'
    ensureDsBotPresets({
      dshHome,
      enabled: true,
      roster: [{ name: 'Chief', role: '主理人', color: 'deepseek', image, main: true }]
    })
    const state = JSON.parse(readFileSync(statePath(dshHome), 'utf8')) as {
      bots: Record<string, { avatar: Record<string, unknown> }>
    }
    const bot = Object.values(state.bots)[0]!
    expect(bot.avatar).toEqual({ image })
  })

  it('幂等：再调一次不重写（策略块与花名册都已是目标状态）', () => {
    const dshHome = tempHome()
    ensureDsBotPresets({ dshHome, enabled: true })
    const patch = readFileSync(patchPath(dshHome), 'utf8')
    const state = readFileSync(statePath(dshHome), 'utf8')
    expect(ensureDsBotPresets({ dshHome, enabled: true })).toBe('already')
    expect(readFileSync(patchPath(dshHome), 'utf8')).toBe(patch)
    expect(readFileSync(statePath(dshHome), 'utf8')).toBe(state)
  })

  it('它已经有 bot 存档（用户自己的）→ 一个字节不动', () => {
    const dshHome = tempHome()
    mkdirSync(join(dshHome, 'bot'), { recursive: true })
    const owned = JSON.stringify({ version: 1, mainBotIds: ['session-x'], bots: { 'session-x': { name: '我自己的' } } })
    writeFileSync(statePath(dshHome), owned, 'utf8')
    // 策略块是这次新写的，所以整体是 written；关键是**花名册**一个字节没动。
    expect(ensureDsBotPresets({ dshHome, enabled: true })).toBe('written')
    expect(readFileSync(statePath(dshHome), 'utf8')).toBe(owned)
    expect(ensureDsBotPresets({ dshHome, enabled: true })).toBe('already')
    expect(readFileSync(statePath(dshHome), 'utf8')).toBe(owned)
  })

  it('写不进去要具名（页面不为它起不来）', () => {
    const dshHome = tempHome()
    mkdirSync(dshHome, { recursive: true })
    writeFileSync(join(dshHome, 'profiles'), 'not a directory')
    const result = ensureDsBotPresets({ dshHome, enabled: true })
    expect(result.startsWith('failed: ')).toBe(true)
  })
})

describe('ds-bot 出厂策略：花名册结构', () => {
  it('生成的 bot 形状照它的存档（有 id/name/role/color/avatar/instructions 等）', () => {
    const preset = buildBotsPreset({ now: () => 1, newId: () => 'session-fixed' })
    const bot = preset.bots['session-fixed']!
    expect(Object.keys(bot).sort()).toEqual([
      'avatar', 'capabilities', 'color', 'createdAt', 'createdBy', 'id',
      'instructions', 'model', 'name', 'permission', 'role', 'segments', 'workDir'
    ])
    expect(preset.mainBotIds).toEqual(['session-fixed'])
  })
})

describe('ds-bot 出厂策略：全新 profile 里连清单都还没有', () => {
  it('打开开关 + 包在 → 按它启动时生成的形状补一份清单（否则首启声明没处写）', () => {
    const dir = tempHome()
    expect(ensureDsBotBundleEntry({ profileDir: dir, enabled: true, packagePresent: true, version: '0.4.3' }))
      .toBe('written')
    const created = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      name: string; dependencies: Record<string, string>; dsh: { profile: { bundles: string[] } }
    }
    expect(created.name).toBe('dsh-profile-web')
    expect(created.dsh.profile.bundles).toEqual(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'ds-bot'])
    expect(created.dependencies['ds-bot']).toBe('0.4.3')
  })

  it('关着开关 → 不生成清单（与今天逐字相同）', () => {
    const dir = tempHome()
    expect(ensureDsBotBundleEntry({ profileDir: dir, enabled: false, packagePresent: true }))
      .toBe('skipped: disabled')
    expect(existsSync(join(dir, 'package.json'))).toBe(false)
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
    expect(ensureDsBotBundleEntry({ profileDir: dir, enabled: true, packagePresent: true })).toBe('written')
    const on = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dsh: { profile: { bundles: string[] } }; dependencies: Record<string, string>
    }
    expect(on.dsh.profile.bundles).toContain('ds-bot')
    expect(on.dependencies['ds-bot']).toBe('0.4.3')

    expect(ensureDsBotBundleEntry({ profileDir: dir, enabled: false, packagePresent: true })).toBe('written')
    const off = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dsh: { profile: { bundles: string[] } }; dependencies: Record<string, string>
    }
    expect(off.dsh.profile.bundles).not.toContain('ds-bot')
    expect(off.dependencies['ds-bot']).toBeUndefined()
  })
})

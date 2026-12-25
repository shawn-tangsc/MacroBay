import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { DSH_PRESETS } from './dshPresets.ts'
import { buildRosterInstructions } from './dshDsBotRoster.ts'
import {
  TOOL_SCOPE_BUILTIN_UNIVERSE,
  TOOL_SCOPE_MCP_NAMES
} from './dshToolScopeCatalog.ts'
import { computeToolScopePolicy } from './dshToolScopePolicy.ts'
import { TOOL_SCOPE_FALLBACK_USAGE } from './dshToolScopeUsageSnapshot.ts'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..')
const MCP = new Set(TOOL_SCOPE_MCP_NAMES)
const BUILTIN = new Set(TOOL_SCOPE_BUILTIN_UNIVERSE)
const POSTGEN = join(REPO, 'capabilities/we-media/skills/postgen')
const WRITER_STEPS = [
  'postgen-writer-core.md', '2-topics/SKILL.md', '4-prep/SKILL.md', '4-prep/01-part.md', '4-prep/02-part.md',
  '5-outline/SKILL.md', '5-outline/01-part.md', '5-outline/02-part.md', '6-body/SKILL.md', '6-body/01-part.md',
  '6-body/02-part.md', '6-body/03-part.md', '6-body/04-part.md', '6-body/05-part.md', '6-body/06-part.md',
  '6-body/07-part.md', '7-title/SKILL.md'
]
const EDITOR_STEPS = ['postgen-editor-core.md', '0-initial/SKILL.md', '3-select/SKILL.md', '8-final-review/SKILL.md']
const MATERIAL_STEPS = ['1-material/SKILL.md']

/** 写手文本里唯一明确禁调的 MCP 工具（「写手/模型不调 publish_channel_post」）。 */
const FORBIDDEN_BY_ROLE: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'publish-writer-bailin': ['publish_channel_post'],
  'publish-writer-qinglin': ['publish_channel_post'],
  'publish-writer-molin': ['publish_channel_post'],
  'publish-writer-jinlin': ['publish_channel_post'],
  'publish-writer-yinlin': ['publish_channel_post']
})

function markdownFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) out.push(...markdownFiles(full))
    else if (/\.(md|txt)$/.test(entry)) out.push(full)
  }
  return out
}

function skillDirsOf(name: string): string[] {
  const roots: string[] = []
  for (const base of ['capabilities', 'products']) {
    const baseDir = join(REPO, base)
    if (!existsSync(baseDir)) continue
    for (const owner of readdirSync(baseDir)) {
      for (const sub of ['skills', 'agents/skills']) {
        const dir = join(baseDir, owner, sub, name)
        if (existsSync(dir) && statSync(dir).isDirectory()) roots.push(dir)
      }
    }
  }
  const shared = join(REPO, 'capabilities/shared-skills', name)
  if (existsSync(shared) && statSync(shared).isDirectory()) roots.push(shared)
  return roots
}

/** 反引号里出现的工具名：`name`、`name({...})`、`mcp__macrobay__name`。 */
function toolNamesInText(text: string): Set<string> {
  const found = new Set<string>()
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    const token = match[1].trim()
    const qualified = /^mcp__macrobay__([a-z0-9_]+)/.exec(token)
    if (qualified !== null) {
      if (MCP.has(qualified[1]!)) found.add(qualified[1]!)
      continue
    }
    const bare = /^([a-z][a-z0-9_]*)/.exec(token)
    if (bare === null) continue
    const name = bare[1]!
    if (MCP.has(name)) found.add(name)
    else if (BUILTIN.has(name)) found.add(name)
  }
  return found
}

function postgenFilesOf(roleId: string): string[] {
  if (roleId === 'zodiac-snake') return EDITOR_STEPS.map((step) => join(POSTGEN, step))
  if (roleId === 'publish-material-canglin') return MATERIAL_STEPS.map((step) => join(POSTGEN, step))
  if (roleId.startsWith('publish-writer-')) return WRITER_STEPS.map((step) => join(POSTGEN, step))
  return []
}

describe('剪固定前缀 G2：文本点名守卫', () => {
  const generated = DSH_PRESETS.filter((preset) => preset.id !== 'chief')
  const policy = computeToolScopePolicy({
    roles: generated.map((preset) => ({
      id: preset.id,
      ...(preset.tools === undefined ? {} : { tools: preset.tools }),
      ...(preset.builtinTools === undefined ? {} : { builtinTools: preset.builtinTools })
    })),
    usage: TOOL_SCOPE_FALLBACK_USAGE
  })

  it('每角色附着的 SKILL.md / instructions / 对应 postgen 规则点名的 MCP/内置工具都在 allow 或明确禁调例外里', () => {
    for (const preset of generated) {
      const role = policy.roles[preset.id]
      if (role === undefined) throw new Error(`missing role policy ${preset.id}`)
      const allow = new Set([
        ...role.mcp.map((name) => name),
        ...role.builtin
      ])
      const named = new Set<string>()
      const texts: string[] = []
      for (const dir of preset.skillDirs ?? (preset.skillDir === undefined ? [] : [preset.skillDir])) {
        for (const root of skillDirsOf(dir)) {
          for (const file of markdownFiles(root)) texts.push(readFileSync(file, 'utf8'))
        }
      }
      const instructions = buildRosterInstructions({
        persona: preset.personaPrefix,
        sharedWriting: '',
        ...(preset.tools === undefined ? {} : { tools: preset.tools }),
        ...(preset.builtinTools === undefined ? {} : { builtinTools: preset.builtinTools })
      })
      texts.push(instructions)
      for (const file of postgenFilesOf(preset.id)) {
        if (existsSync(file)) texts.push(readFileSync(file, 'utf8'))
      }
      for (const text of texts) for (const name of toolNamesInText(text)) named.add(name)
      const missing = [...named].filter((name) => !allow.has(name)).sort()
      const exceptions = FORBIDDEN_BY_ROLE[preset.id] ?? []
      expect(missing.filter((name) => !exceptions.includes(name)), `${preset.id} 点名的工具不在白名单`).toEqual([])
      // 例外必须真的出现在“禁调”语境里，不能靠一张静默免死金牌。
      for (const name of exceptions) {
        expect(named.has(name), `${preset.id} 例外 ${name} 没有在文本里出现`).toBe(true)
        expect(texts.some((text) => text.includes(`不调 \`${name}\``) || text.includes(`不调 ${name}`)), `${preset.id} ${name} 不在禁调语境`).toBe(true)
      }
    }
  })

  it('固定角色：chief / 祖师爷的 instructions 来源点名工具都在 allow', () => {
    const chief = policy.roles['chief']!
    const channelBot = policy.roles['channel-bot']!
    const chiefAllow = new Set([...chief.mcp, ...chief.builtin])
    const channelAllow = new Set([...channelBot.mcp, ...channelBot.builtin])
    const chiefFiles = [join(REPO, 'platform/ai/agent/roles/chiefRole.ts')]
    const channelFiles = [
      join(REPO, 'platform/ai/agent/frameworks/dsh/dshDsBotChannelBotInstructions.ts'),
      join(REPO, 'platform/ai/agent/frameworks/dsh/dshDsBotChannelBot.ts')
    ]
    const namesOf = (files: readonly string[]): string[] => {
      const found = new Set<string>()
      for (const file of files) {
        if (!existsSync(file)) continue
        for (const name of toolNamesInText(readFileSync(file, 'utf8'))) found.add(name)
      }
      return [...found].sort()
    }
    const chiefMissing = namesOf(chiefFiles).filter((name) => !chiefAllow.has(name))
    const channelMissing = namesOf(channelFiles).filter((name) => !channelAllow.has(name))
    expect(chiefMissing).toEqual([])
    expect(channelMissing).toEqual([])
  })
})

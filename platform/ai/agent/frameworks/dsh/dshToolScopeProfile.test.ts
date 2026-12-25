import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'

import { afterEach, describe, expect, it } from 'vitest'

import { TOOL_SCOPE_BLOCK_BEGIN, TOOL_SCOPE_BLOCK_END } from './dshPatchWriter.ts'
import { ensureToolScopeProfile, planToolScopeProfile, toolScopeProfilePaths } from './dshToolScopeProfile.ts'
import { runtimeKnownSkillNames } from './dshToolScopeKnownSkills.ts'
import { TOOL_SCOPE_BUILTIN_SKILL_NAMES, TOOL_SCOPE_KEPT_GLOBAL_SKILLS } from './dshToolScopeSkills.ts'

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const presets = [
  { id: 'chief' },
  { id: 'zodiac-snake', tools: ['get_post_record'], skillDirs: ['publish-write', 'plain-speech'] },
  { id: 'zodiac-dog', tools: ['get_daily_pulse'] },
  { id: 'publish-writer-molin', tools: ['get_cross_asset_snapshot'], builtinTools: ['web_fetch', 'web_search'], skillDirs: ['publish-write', 'plain-speech'] },
  { id: 'zodiac-rabbit', tools: ['get_evidence_excerpt'], skillDirs: ['daily-briefing'] }
]

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'mb-tool-scope-profile-'))
  tempDirs.push(dir)
  const dshHome = join(dir, 'dsh-home')
  const profileDir = join(dshHome, 'profiles', 'web')
  mkdirSync(profileDir, { recursive: true })
  mkdirSync(join(dshHome, 'bot'), { recursive: true })
  writeFileSync(join(dir, 'dsbot-roster.json'), JSON.stringify({
    version: 1,
    bots: {
      'zodiac-snake': 'bot-snake',
      'zodiac-dog': 'bot-dog',
      'publish-writer-molin': 'bot-molin',
      'zodiac-rabbit': 'bot-rabbit'
    }
  }))
  writeFileSync(join(dshHome, 'bot', 'state.json'), JSON.stringify({
    mainBotIds: ['bot-chief'],
    bots: {
      'bot-chief': { id: 'bot-chief', name: '小道童一卦', sessionId: 's-chief', capabilities: [], instructions: '派活用 delegate_work' },
      'bot-snake': { id: 'bot-snake', name: '巳蛇 · 新闻编辑部', sessionId: 's-snake', capabilities: ['publish-write', 'plain-speech'], instructions: '先 read 再动笔' },
      'bot-dog': { id: 'bot-dog', name: '戌狗 · 合约赌坊', sessionId: 's-dog', capabilities: ['plain-speech'], instructions: '' },
      'bot-molin': { id: 'bot-molin', name: '墨鳞 · 观点评论', sessionId: 's-molin', capabilities: ['publish-write', 'plain-speech'], instructions: '' },
      'bot-rabbit': { id: 'bot-rabbit', name: '卯兔 · 日报社', sessionId: 's-rabbit', capabilities: ['daily-briefing', 'plain-speech'], instructions: '用 daily-briefing' },
      'bot-channel': { id: 'bot-channel', name: '祖师爷', sessionId: 's-channel', capabilities: ['plain-speech'], instructions: '' }
    },
    rooms: {},
    capabilities: {
      items: {
        'publish-write': { kind: 'skill', name: 'publish-write', description: '写', content: '用 publish-write 写' },
        'plain-speech': { kind: 'skill', name: 'plain-speech', description: '说', content: '说人话' },
        'daily-briefing': { kind: 'skill', name: 'daily-briefing', description: '日报', content: '按 daily-briefing 写' },
        'ask-bot': { kind: 'mcp', name: 'ask-bot' }
      }
    }
  }))
  const patchFile = join(profileDir, 'cordis.patch.yml')
  writeFileSync(patchFile, [
    '# 别人写的一段，必须原样保留',
    '- id: workspace-controller',
    '  config:',
    '    root: /somewhere',
    ''
  ].join('\n'))
  return { dir, dshHome, patchFile }
}

const baseInput = (f: ReturnType<typeof fixture>) => ({
  dshHome: f.dshHome,
  root: f.dir,
  presets,
  knownSkills: [...TOOL_SCOPE_KEPT_GLOBAL_SKILLS, ...TOOL_SCOPE_BUILTIN_SKILL_NAMES],
  usage: {
    'zodiac-dog': ['bash', 'web_search', 'grep'],
    'zodiac-snake': ['bash', 'mcp__macrobay__get_news_material']
  } as const,
  appLogFile: join(f.dir, 'logs', 'app.log')
})

describe('剪固定前缀：profile 写盘（policy / 插件 / scope preset 块）', () => {
  it('写 policy、插件与 26 个 scope preset；只替换自己的标记块，别段一字不动；二次调用幂等', () => {
    const f = fixture()
    const result = ensureToolScopeProfile(baseInput(f))
    expect(result.status).toBe('written')
    const paths = toolScopeProfilePaths(f.dshHome)
    const patch = readFileSync(f.patchFile, 'utf8')
    expect(patch).toContain('# 别人写的一段，必须原样保留')
    expect(patch).toContain('- id: workspace-controller')
    expect(patch).toContain(TOOL_SCOPE_BLOCK_BEGIN)
    expect(patch).toContain(TOOL_SCOPE_BLOCK_END)
    expect(patch).toContain("name: './macrobay-tool-scope.mjs'")
    expect(patch).toContain('macrobay-scope-zodiac-snake')
    expect(patch).toContain('macrobay-scope-chief')
    expect(patch).toContain('macrobay-scope-channel-bot')
    expect(patch).toContain('excludedSkills:')
    expect(patch).toContain('tool-skill')
    expect(patch).toContain('tool-fs')
    expect(patch).toContain('tool-web')
    expect(patch).toContain('tool-fs-search')
    expect(patch).toContain('tool-bash')
    expect(patch).toContain('tool-pwsh')
    expect(patch).toContain('compaction-basic')
    expect(existsSync(paths.pluginFile)).toBe(true)
    expect(readFileSync(paths.pluginFile, 'utf8')).toContain("export function apply")
    const policy = JSON.parse(readFileSync(paths.policyFile, 'utf8')) as {
      roles: Record<string, { keep: string[]; deny: string[] }>
    }
    expect(policy.roles['zodiac-snake']?.keep).toContain('read')
    expect(policy.roles['zodiac-snake']?.keep).toContain('mcp__macrobay__get_news_material')
    expect(policy.roles['zodiac-dog']?.keep).toContain('bash')
    expect(policy.roles['chief']?.keep).toContain('create_group')
    expect(policy.roles['group-relay']?.keep).toEqual(['group_relay'])
    expect(policy.roles['zodiac-snake']?.deny).not.toContain('run_code')
    const second = ensureToolScopeProfile(baseInput(f))
    expect(second.status).toBe('unchanged')
  })

  it('skill excludedSkills：只收内置 + 用户技能；能力库技能 / 角色 skillDirs 不进 excluded（运行期新挂仍可见）', () => {
    const f = fixture()
    ensureToolScopeProfile(baseInput(f))
    const patch = readFileSync(f.patchFile, 'utf8')
    const snakeBlock = patch.slice(
      patch.indexOf('id: preset-macrobay-scope-zodiac-snake'),
      patch.indexOf('id: preset-macrobay-scope-zodiac-dog')
    )
    const excludedMatch = /excludedSkills: (\[[^\n]+\])/.exec(snakeBlock)
    const excluded = JSON.parse(excludedMatch?.[1] ?? '[]') as string[]
    for (const name of TOOL_SCOPE_KEPT_GLOBAL_SKILLS) expect(excluded).not.toContain(name)
    for (const name of TOOL_SCOPE_BUILTIN_SKILL_NAMES) expect(excluded).toContain(name)
    for (const name of ['publish-write', 'plain-speech', 'daily-briefing', 'capability-map']) {
      expect(excluded).not.toContain(name)
    }
    // 所有角色（含 chief/祖师爷）的 excludedSkills 都不含能力库技能名。
    const allExcluded = [...patch.matchAll(/excludedSkills: (\[[^\n]+\])/g)]
      .flatMap((match) => JSON.parse(match[1]!) as string[])
    for (const name of ['publish-write', 'plain-speech', 'daily-briefing', 'capability-map']) {
      expect(allExcluded).not.toContain(name)
    }
    const rabbitIndex = patch.indexOf('id: preset-macrobay-scope-zodiac-rabbit')
    const rabbitBlock = patch.slice(rabbitIndex, patch.indexOf('id: preset-macrobay-scope-chief'))
    const rabbitExcluded = JSON.parse(/excludedSkills: (\[[^\n]+\])/.exec(rabbitBlock)?.[1] ?? '[]') as string[]
    expect(rabbitExcluded).not.toContain('daily-briefing')
  })

  it('env MACROBAY_TOOL_SCOPE=off 时撤掉标记块并保留别段', () => {
    const f = fixture()
    ensureToolScopeProfile(baseInput(f))
    const removed = ensureToolScopeProfile({ ...baseInput(f), env: { MACROBAY_TOOL_SCOPE: 'off' } })
    expect(removed.status).toBe('removed')
    const patch = readFileSync(f.patchFile, 'utf8')
    expect(patch).not.toContain(TOOL_SCOPE_BLOCK_BEGIN)
    expect(patch).toContain('- id: workspace-controller')
    const paths = toolScopeProfilePaths(f.dshHome)
    expect(existsSync(paths.policyFile)).toBe(false)
    expect(existsSync(paths.pluginFile)).toBe(false)
    expect(ensureToolScopeProfile({ ...baseInput(f), env: { MACROBAY_TOOL_SCOPE: 'off' } }).status).toBe('disabled')
  })

  it('state 读不到就不写（拿不到挂载技能会误剪），返回 skipped 具名原因', () => {
    const f = fixture()
    rmSync(join(f.dshHome, 'bot', 'state.json'))
    const before = readFileSync(f.patchFile, 'utf8')
    const result = ensureToolScopeProfile(baseInput(f))
    expect(result.status).toBe('skipped')
    expect(result.reason).toBe('state-unavailable')
    expect(readFileSync(f.patchFile, 'utf8')).toBe(before)
  })

  it('运行期新挂能力库技能不会进 excluded：known 只含内置 + 用户技能根，不含能力库/角色 skillDirs', () => {
    const f = fixture()
    const known = runtimeKnownSkillNames({
      dshHome: f.dshHome,
      env: { DSH_AGENTS_HOME: join(f.dir, 'no-such-home') }
    })
    for (const name of ['publish-write', 'plain-speech', 'daily-briefing']) expect(known).not.toContain(name)
    // 只差内置 12 本（fixture 的 dshHome/skills 为空、测试用户技能根为空）。
    expect(known.sort()).toEqual([...TOOL_SCOPE_BUILTIN_SKILL_NAMES].sort())
    const existingPolicy = ensureToolScopeProfile(baseInput(f))
    expect(existingPolicy.status).toBe('written')
    const patch = readFileSync(f.patchFile, 'utf8')
    expect(patch).not.toContain('excludedSkills: ["publish-write"')
    expect(patch).not.toContain('plain-speech"')
  })

  it('~/.agents/skills 下的软链接技能目录也算已知（真机 48 本多为软链）', () => {
    const f = fixture()
    const agentsHome = join(f.dir, 'agents')
    mkdirSync(join(agentsHome, 'skills'), { recursive: true })
    mkdirSync(join(f.dir, 'real-skill'))
    symlinkSync(join(f.dir, 'real-skill'), join(agentsHome, 'skills', 'linked-skill'))
    const known = runtimeKnownSkillNames({ dshHome: f.dshHome, env: { DSH_AGENTS_HOME: agentsHome } })
    expect(known).toContain('linked-skill')
  })

  it('启动只用缓存或冻结快照，不扫会话：有会话文件也不影响（阻断 2 修订）', () => {
    const f = fixture()
    const sessionDir = join(f.dshHome, 'sessions', 'ws', 's-snake')
    mkdirSync(sessionDir, { recursive: true })
    writeFileSync(
      join(sessionDir, 'session.v4.jsonl.zstd'),
      zstdCompressSync(Buffer.from(JSON.stringify({ type: 'tool/call', data: { name: 'schedule_create' } }) + '\n'))
    )
    const input = {
      dshHome: f.dshHome,
      root: f.dir,
      presets,
      knownSkills: [...TOOL_SCOPE_KEPT_GLOBAL_SKILLS, ...TOOL_SCOPE_BUILTIN_SKILL_NAMES]
    }
    const fallback = planToolScopeProfile({ ...input, usageCacheFile: join(f.dir, 'no-cache.json') })
    expect(fallback?.usageSource).toBe('fallback')
    expect(fallback?.policy.roles['zodiac-snake']?.keep).not.toContain('schedule_create')
    const cacheFile = join(f.dir, 'usage-cache.json')
    writeFileSync(cacheFile, JSON.stringify({ scannedAt: 1, usage: { 'zodiac-snake': ['schedule_create'] } }))
    const cached = planToolScopeProfile({ ...input, usageCacheFile: cacheFile })
    expect(cached?.usageSource).toBe('cache')
    expect(cached?.policy.roles['zodiac-snake']?.keep).toContain('schedule_create')
  })
})

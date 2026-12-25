import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { TOOL_SCOPE_BLOCK_BEGIN, TOOL_SCOPE_BLOCK_END } from './dshPatchWriter.ts'
import { ensureToolScopeProfile, toolScopeProfilePaths } from './dshToolScopeProfile.ts'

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
  knownSkills: ['ai-output-no-gating', 'plain-speech', 'publish-write', 'daily-briefing', 'office', 'dsh-doc', 'capability-map'],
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

  it('skill excludedSkills：角色挂载 / skillDirs / 6 本保留不进；内置 office/dsh-doc 与没挂的进', () => {
    const f = fixture()
    ensureToolScopeProfile(baseInput(f))
    const patch = readFileSync(f.patchFile, 'utf8')
    const snakeBlock = patch.slice(
      patch.indexOf('id: preset-macrobay-scope-zodiac-snake'),
      patch.indexOf('id: preset-macrobay-scope-zodiac-dog')
    )
    const excludedMatch = /excludedSkills: (\[[^\n]+\])/.exec(snakeBlock)
    const excluded = JSON.parse(excludedMatch?.[1] ?? '[]') as string[]
    for (const name of ['publish-write', 'plain-speech', 'ai-output-no-gating']) expect(excluded).not.toContain(name)
    for (const name of ['office', 'dsh-doc', 'capability-map']) expect(excluded).toContain(name)
    // 巳蛇没挂 daily-briefing → 进排除；卯兔挂了 → 不排除。
    expect(excluded).toContain('daily-briefing')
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
})

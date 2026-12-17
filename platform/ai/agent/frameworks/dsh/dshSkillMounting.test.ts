/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 技能挂载的判据：只补缺、内容变了才重写、已挂不重挂、读不到文件不写空技能。
 * 2026-12-12 真机：花名册 Bot 不用 preset，技能文件从没进过会话（青鳞原话「技能不在」）。
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { mountSkills, planSkillMounting, readSkillFile, skillsRootUsable } from './dshSkillMounting.ts'

function rootWith(skills: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'mb-skills-'))
  for (const [dir, text] of Object.entries(skills)) {
    mkdirSync(join(root, dir), { recursive: true })
    writeFileSync(join(root, dir, 'SKILL.md'), text, 'utf8')
  }
  return root
}

describe('readSkillFile', () => {
  it('没有 frontmatter：正文整份，简介取第一句引用', () => {
    const root = rootWith({ 'publish-write': '# 写文章\n\n> 把观点写成正文。\n\n正文规则\n' })
    const file = readSkillFile(join(root, 'publish-write', 'SKILL.md'))
    expect(file?.content).toContain('正文规则')
    expect(file?.description).toBe('把观点写成正文。')
  })

  it('有 frontmatter：正文不含它，简介取 description', () => {
    const root = rootWith({ s: '---\nname: s\ndescription: "读一条消息，判值不值得写"\n---\n\n# 技能\n正文\n' })
    const file = readSkillFile(join(root, 's', 'SKILL.md'))
    expect(file?.content).toBe('# 技能\n正文')
    expect(file?.description).toBe('读一条消息，判值不值得写')
  })
})

describe('planSkillMounting', () => {
  const skills = [
    { id: 'poster', name: '巳蛇', skillDirs: ['publish-write', 'publish-review'] },
    { id: 'w1', name: '白鳞', skillDirs: ['publish-write'] },
    { id: 'w2', name: '青鳞', skillDirs: ['publish-write'] }
  ]
  const bots = [
    { id: 'b-poster', name: '巳蛇', capabilities: [] as string[] },
    { id: 'b-w1', name: '白鳞', capabilities: ['publish-write'] },
    { id: 'b-w2', name: '青鳞', capabilities: [] as string[] }
  ]

  it('内容没变不重写；已挂的不重挂；缺的挂上（同名技能只写一次）', () => {
    const root = rootWith({ 'publish-write': '写写写', 'publish-review': '审审审' })
    const { work } = planSkillMounting({
      skills,
      bots,
      skillsRoot: root,
      library: { 'publish-write': { kind: 'skill', content: '写写写' } }
    })
    // publish-write 已是最新 → 只保存 publish-review；四个角色共用 publish-write 也不重复保存。
    expect(work.save.map((item) => item.name)).toEqual(['publish-review'])
    // 只给「已存在且没挂」的 bot 挂：白鳞已挂 publish-write → 不再挂。
    expect(work.attach).toEqual(expect.arrayContaining([
      { botId: 'b-poster', name: 'publish-write' },
      { botId: 'b-poster', name: 'publish-review' },
      { botId: 'b-w2', name: 'publish-write' }
    ]))
    expect(work.attach.some((item) => item.botId === 'b-w1' && item.name === 'publish-write')).toBe(false)
  })

  it('产品技能根里没有的目录回退到平台技能根查找并在能力库里保存', () => {
    const product = rootWith({ 'publish-write': '写写写' })
    const platform = rootWith({ liuyao: '起卦流程', meihua: '梅花流程' })
    const { work, missing } = planSkillMounting({
      skills: [{ id: 'channel-bot', name: '祖师爷', skillDirs: ['liuyao', 'meihua'] }],
      bots: [{ id: 'b-founder', name: '祖师爷', capabilities: [] }],
      skillsRoot: product,
      platformSkillsRoot: platform,
      library: {}
    })
    expect(missing).toEqual([])
    expect(work.save.map((item) => item.name)).toEqual(['liuyao', 'meihua'])
    expect(work.attach).toEqual([
      { botId: 'b-founder', name: 'liuyao' },
      { botId: 'b-founder', name: 'meihua' }
    ])
  })

  it('文件读不到：进 missing，不写空技能', () => {
    const root = rootWith({ 'publish-write': '写写写' })
    const { work, missing } = planSkillMounting({ skills, bots, skillsRoot: root, library: {} })
    expect(missing.map((item) => item.name)).toEqual(['publish-review'])
    expect(work.save.map((item) => item.name)).toEqual(['publish-write'])
  })

  it('bot 还没建出来（映射表没有、名字也对不上）：只保存技能，不挂', () => {
    const root = rootWith({ 'publish-write': '写写写' })
    const { work } = planSkillMounting({
      skills: [{ id: 'nobody', name: '新角色', skillDirs: ['publish-write'] }],
      bots,
      skillsRoot: root,
      library: {}
    })
    expect(work.save.map((item) => item.name)).toEqual(['publish-write'])
    expect(work.attach).toEqual([])
  })
})

describe('mountSkills', () => {
  const work = {
    save: [{ name: 'publish-write', content: '写写写', description: '写作' }],
    attach: [{ botId: 'b-w1', name: 'publish-write' }]
  }

  it('先写能力、再挂 Bot；两条都成功', async () => {
    const calls: Array<{ endpoint: string; payload: Record<string, unknown> }> = []
    const post = async (endpoint: string, payload: Record<string, unknown>): Promise<Response> => {
      calls.push({ endpoint, payload })
      return new Response(JSON.stringify({ ok: true, value: true }), { status: 200 })
    }
    const result = await mountSkills({ work, post })
    expect(result.failure).toBeUndefined()
    expect(result.saved).toEqual(['publish-write'])
    expect(result.attached).toEqual([{ botId: 'b-w1', name: 'publish-write' }])
    expect(calls.map((call) => call.endpoint)).toEqual(['capability-save', 'bot-capability'])
    expect(calls[0]?.payload).toMatchObject({ name: 'publish-write', kind: 'skill', content: '写写写' })
    expect(calls[1]?.payload).toMatchObject({ botId: 'b-w1', name: 'publish-write', attached: true })
  })

  it('写能力被拒：具名失败，且不再往下挂', async () => {
    const endpoints: string[] = []
    const post = async (endpoint: string): Promise<Response> => {
      endpoints.push(endpoint)
      return new Response(JSON.stringify({ ok: false, error: { message: 'refused' } }), { status: 200 })
    }
    const result = await mountSkills({ work, post })
    expect(result.failure).toEqual({ kind: 'capability-save-refused', detail: 'publish-write: refused' })
    expect(endpoints).toEqual(['capability-save'])
  })

  it('挂 Bot 401：归成鉴权失败（不冒充路由问题）', async () => {
    const post = async (endpoint: string): Promise<Response> => new Response(
      endpoint === 'bot-capability' ? '{}' : JSON.stringify({ ok: true, value: true }),
      { status: endpoint === 'bot-capability' ? 401 : 200 }
    )
    const result = await mountSkills({ work, post })
    expect(result.saved).toEqual(['publish-write'])
    expect(result.failure?.kind).toBe('auth-rejected')
  })
})

describe('skillsRootUsable', () => {
  it('不存在或空串都不可用（不写指向不存在目录的挂载）', () => {
    expect(skillsRootUsable(undefined)).toBe(false)
    expect(skillsRootUsable('')).toBe(false)
    expect(skillsRootUsable(join(tmpdir(), 'definitely-not-here-mb'))).toBe(false)
    expect(skillsRootUsable(rootWith({ s: 'x' }))).toBe(true)
  })
})

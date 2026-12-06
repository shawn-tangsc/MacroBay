import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { agentRoleOf } from '../../contracts/agentRoles'
import { intelligenceAgentCapabilities } from '../../service/intelligence/agent-capabilities/capabilityCatalog'

/**
 * 辰龙（宏观发布）的 skill v2（用户 2026-12-06 20:5x：「辰龙 agent 要是一个合格的宏观分析师」）。
 *
 * v2 是**合成**出来的：单场事件的六块内容（关键变量表带阈值、传导带时滞、情景带触发条件）
 * 塞进我们自己的六块标题里，判断骨架补了增长×通胀四象限与政策反应函数，
 * 同时**不许把素材里我们取不到的数据要求搬进来**。
 *
 * 下面每条都是可判的：改坏一处就红。
 */
const SKILL = readFileSync(join(import.meta.dirname, '..', 'skills', 'macro-event-analysis', 'SKILL.md'), 'utf8')

/** 我们自己的六块，顺序就是上屏顺序（共用写规则里那一份，这里只核它没被素材的标题替换掉）。 */
const SIX_BLOCKS = ['判断前提', '因果链', '证据与推导', '数据缺口', '本次变化', '情景与后续关注'] as const

describe('辰龙 skill v2 的结构', () => {
  it('keeps our six blocks, in order, and does not replace them with the source material headings', () => {
    const positions = SIX_BLOCKS.map((name, index) => {
      const at = SKILL.indexOf(`### ${index + 1}. ${name}`)
      expect(at, `缺第 ${index + 1} 块：${name}`).toBeGreaterThanOrEqual(0)
      return at
    })
    for (let index = 1; index < positions.length; index += 1) {
      expect(positions[index], `${SIX_BLOCKS[index]} 不在 ${SIX_BLOCKS[index - 1]} 之后`).toBeGreaterThan(positions[index - 1]!)
    }
    // 素材里的块名不许顶替我们的结构（它们只能是内容，不是标题）。
    for (const foreign of ['## 关键变量表', '## 传导路径', '## 历史类似案例', '## 情景推演', '## 交易表达', '## 失效条件']) {
      expect(SKILL, `素材标题被当成我们的结构：${foreign}`).not.toContain(foreign)
    }
  })

  it('makes every key variable carry both a current reading and a threshold', () => {
    expect(SKILL).toContain('关键变量表')
    expect(SKILL).toContain('当前读数')
    expect(SKILL).toContain('关键阈值')
    // 「没有阈值就编一条整数」是这类 skill 最容易犯的错，明写禁止。
    expect(SKILL).toContain('不许自己编一条整数当阈值')
  })

  it('marks every transmission path with a lag bucket and a strength', () => {
    for (const lag of ['即时', '1–3 天', '1–4 周', '1–3 月']) expect(SKILL, lag).toContain(lag)
    expect(SKILL).toContain('放大')
    expect(SKILL).toContain('衰减')
  })

  it('sends the historical comparison to the gap list instead of letting the model recall it', () => {
    expect(SKILL).toContain('这次没有历次同类发布的资产表现读数')
    // 印象句是这条线最典型的编造：skill 里只允许以「不许写」的身份出现一次，不许进正面写法。
    expect(SKILL).toContain('不许写「历史上通常')
    expect(SKILL.match(/历史上通常/gu)).toHaveLength(1)
  })

  it('keeps every hard rule that was already there', () => {
    expect(SKILL).toContain('不许编预期')
    expect(SKILL).toContain('机构预期未取到')
    expect(SKILL).toContain('预期来源只三种')
    expect(SKILL).toContain('+24 小时只能叫「净变化」')
    expect(SKILL).toContain('反应未走完')
    expect(SKILL).toContain('不写目标价')
  })
})

describe('辰龙 skill v2 的取数与边界', () => {
  const READ_TOOL_IDS: ReadonlySet<string> = new Set(
    intelligenceAgentCapabilities.filter(capability => capability.kind === 'read').map(capability => capability.id)
  )

  it('only names tools that exist, and only the six this agent really has', () => {
    const named = [...SKILL.matchAll(/`((?:get|query|explain)_[a-z_]+)`/gu)].map(match => match[1]!)
    expect(named.length).toBeGreaterThan(0)
    for (const name of new Set(named)) {
      expect(READ_TOOL_IDS.has(name), `skill 里点了不存在的工具：${name}`).toBe(true)
    }
    const role = agentRoleOf('zodiac-dragon')
    expect([...new Set(named)].sort()).toEqual([...role.toolIds].sort())
  })

  /**
   * 素材里有一堆我们**根本没有**的数据（点阵图、日本国债与收益率曲线控制、信用脉冲、
   * 机构预期数据库、中性利率）。写进要求就是让模型写一屏「拿不到」。
   */
  it('never asks for data this platform does not have', () => {
    for (const unsupported of ['点阵图', 'JGB', 'YCC', '信用脉冲', '机构预期数据库', 'SEP', '中性利率读数']) {
      // 「没有中性利率读数」这句是**缺口说明**，允许出现；其余一律不许出现在要求里。
      if (unsupported === '中性利率读数') continue
      expect(SKILL, `搬进了平台没有的数据：${unsupported}`).not.toContain(unsupported)
    }
    // 中性利率只能以「没有这个读数」的身份出现，不许被当成可算的输入。
    expect(SKILL).toContain('没有中性利率读数')
    expect(SKILL).toContain('所以不许把它折算成')
  })
})

/**
 * 取数顺序与联网边界（用户 2026-12-06 22:5x）：先本机库，其次官方发布页，最后二手来源；
 * 联网拿到的数字**不进正文**（正文只认本次快照里有出处的数），抓不到写缺口。
 */
describe('辰龙 skill v2 的取数顺序', () => {
  it('states the three tiers in order', () => {
    const local = SKILL.indexOf('本机库')
    const official = SKILL.indexOf('官方发布页')
    const secondhand = SKILL.indexOf('二手来源')
    expect(local).toBeGreaterThanOrEqual(0)
    expect(official).toBeGreaterThan(local)
    expect(secondhand).toBeGreaterThan(official)
  })

  it('names the two web tools it actually has, and says there is no browser control', () => {
    expect(SKILL).toContain('`web_search`')
    expect(SKILL).toContain('`web_fetch`')
    // 没有浏览器驱动这件事要写清楚：写不清就会有人以为能「开 chrome 抓」。
    expect(SKILL).toContain('没有浏览器驱动')
  })

  it('keeps web-sourced numbers out of the body, and sends them to the gap list instead', () => {
    expect(SKILL).toContain('正文里的数字只能来自这里')
    expect(SKILL).toContain('联网拿到的数字没有 `evidenceRef`')
    expect(SKILL).toContain('这次本机库没有这项读数，联网取到的数字不入正文')
    // 二手来源的要价：来源名 + 时刻 + 链接，缺一不采信。
    expect(SKILL).toContain('必须写清来源名与时刻')
    expect(SKILL).toContain('不给链接的不采信')
  })

  it('names every web failure so a gap is never silent', () => {
    for (const code of ['web-unreachable', 'web-page-blocked', 'web-timeout', 'web-no-official-page']) {
      expect(SKILL, code).toContain(code)
    }
  })
})

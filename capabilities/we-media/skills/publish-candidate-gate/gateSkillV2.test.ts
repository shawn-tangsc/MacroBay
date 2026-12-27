import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const gate = readFileSync(resolve(here, './SKILL.md'), 'utf8')
const initial = readFileSync(resolve(here, '../three-step/0-initial.md'), 'utf8')
const body = readFileSync(resolve(here, '../three-step/1-body.md'), 'utf8')

describe('选材 v2：publish-candidate-gate 与初判技能口径守卫', () => {
  it('硬门槛三条同时写在 gate 与初判', () => {
    for (const text of [gate, initial]) {
      expect(text).toContain('有话题人物/主体')
      expect(text).toContain('今天有动作或戏')
      expect(text).toContain('正在发生')
    }
  })

  it('gate 用 v2 六维键名、满档与公式，不再出现旧六维评分对象', () => {
    for (const key of ['`money`', '`figure`', '`drama`', '`timing`', '`evidence`', '`audience`']) {
      expect(gate).toContain(key)
    }
    expect(gate).toContain('25×money/3 + 20×figure/3 + 20×drama/3 + 15×timing/3 + 10×evidence/3 + 10×audience/5')
    expect(gate).not.toContain('{ audience, hook, wallet, timing, source, writable }')
    expect(gate).not.toContain('20×受众/5')
  })

  it('分档线：≥70 收、≥85 推手机、<70 不收；代码不设门槛', () => {
    expect(gate).toContain('≥70 能写入池；≥85 推手机；<70 不收')
    expect(gate).toContain('代码不设门槛')
    expect(gate).toContain('不设分数门槛')
  })

  it('时效与硬判据仍在：3h、7天、12h、酉鸡1h、未来预期、热点掉榜不复活', () => {
    expect(gate).toContain('3 小时')
    expect(gate).toContain('7 天')
    expect(gate).toContain('12 小时')
    expect(gate).toContain('酉鸡')
    expect(gate).toContain('未来预期')
    expect(gate).toContain('回榜不复活')
    expect(gate).toContain('同一话题终身一条')
  })

  it('特殊来源与震荡口径：博主帖先贴类型、链上先问归因、只拒无方向无区间的观望', () => {
    expect(gate).toContain('直说（事实）')
    expect(gate).toContain('追观点（判断）')
    expect(gate).toContain('链上数据先问归因')
    expect(gate).toContain('只有观望，没有动作')
  })

  it('一种写法一个小弟：初判定写法，三张写法卡存在，正文骨架指向写法卡', () => {
    expect(initial).toContain('一种写法一个小弟')
    expect(initial).toContain('快讯 → 青鳞')
    expect(initial).toContain('盘口 → 金鳞')
    expect(initial).toContain('观点评论 → 墨鳞')
    for (const file of ['style-qinglin.md', 'style-jinlin.md', 'style-molin.md']) {
      expect(existsSync(resolve(here, '../three-step', file)), file).toBe(true)
      expect(body).toContain(file)
    }
  })
})

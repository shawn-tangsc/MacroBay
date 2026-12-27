import { describe, expect, it } from 'vitest'

import { goalOf } from '@capabilities/we-media'

/**
 * §9.38 R2/R3：开场词改为「交完停，下一棒由平台叫醒」；不再让巳蛇 delegate_work 派活/找小道童拉人。
 */
const material = {
  itemId: 'item-binance-square-news:1',
  title: '某条新闻',
  body: '正文。',
  publishedAt: '2026-12-15T00:00:00.000Z',
  url: 'https://example.com/a'
}

const judgement = { state: 'unavailable' as const, source: 'get_news_material' as const, itemId: '', message: '没有 item id', text: '' }

const goal = (): string => goalOf(material, { canglin: '苍鳞 · 素材', snake: '巳蛇 · 新闻编辑部', writer: '墨鳞 · 观点评论' }, judgement, undefined, '2026-12-15T00:00:00.000Z')

describe('群开场词：交接必须写进任务卡', () => {
  it('交完停、下一棒由平台叫醒；删掉旧 delegate_work 派下一棒与小道童拉人', () => {
    const text = goal()
    expect(text).toContain('8 棒全部由平台按步骤表叫醒')
    expect(text).toContain('交完停，下一棒由平台叫醒')
    expect(text).toContain('不要自己 `@` 下一位')
    expect(text).toContain('不要用 `delegate_work` 派下一棒')
    for (const old of [
      '派活只由本链的发起者做', '发起者收到回执后再派下一棒',
      '用 delegate_work 通知', '把 苍鳞 · 素材 与 墨鳞 · 观点评论 拉进本群'
    ]) {
      expect(text).not.toContain(old)
    }
  })

  it('建群成员由平台拉齐；小道童不参与 8 棒，只按平台路径出现', () => {
    const text = goal()
    expect(text).toContain('已由平台拉齐')
    expect(text).toContain('小道童一卦不参与本单 8 棒')
    expect(text).toContain('不要通知它拉人、不要找它传话')
  })

  it('8 棒顺序仍完整列出（正文同次交成品标题），交接包/规则读法与并行去重口径在开场里', () => {
    const text = goal()
    for (const name of ['巳蛇 · 新闻编辑部', '苍鳞 · 素材', '墨鳞 · 观点评论']) expect(text).toContain(name)
    expect(text).toContain('初判 → 素材单 → 三候选 → 选观点 → 开工卡＋逻辑大纲 → 正文（同次交成品正文+成品标题）→ 终审')
    expect(text).toContain('最多退回改稿 3 轮')
    expect(text).not.toContain('只退一轮')
    expect(text).not.toContain('不过/失败照旧报 failed')
    expect(text).toContain('下一棒叫醒消息里给本棒规则全文、常驻核心全文与交接包')
    expect(text).toContain('不要 read 规则/核心文件')
    expect(text).not.toContain('先 read')
    expect(text).toContain('不要在本单里用 skill 读 publish-write / publish-playbook / publish-review 全文')
    expect(text).toContain('同一轮把互不依赖的只读调用一次并行发出')
    expect(text).toContain('每棒交付只调一次 submit_delivery')
  })

  it('时效判据要的两个时间都在（事件时间与现在）', () => {
    const text = goal()
    expect(text).toContain('素材发布时间：')
    expect(text).toContain('事件发生时间：')
    expect(text).toContain('现在：2026-12-15T00:00:00.000Z')
  })
})

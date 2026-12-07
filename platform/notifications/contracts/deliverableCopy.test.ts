import { describe, expect, it } from 'vitest'

import { assertDeliverableCopy, copyDefectsOf } from './deliverableCopy'

/**
 * 组装端守卫（Chief 2026-12-07：组装端 fail-fast，投递端零审查）。
 *
 * 这一组是**唯一**判「文案能不能出门」的地方。它的价值在于：文案病在构建器测试里红，
 * 而不是在读者手机上变成「有一条新通知」。
 */
const ok = (patch: Partial<{ title: string; body: string; reason: string }> = {}) => ({
  title: '🐂 丑牛 · 日历播报',
  body: '12/07 13:00 发布 · 还有 56 分钟\n零售销售(年率) · 新加坡 · 经济指标',
  reason: '你打开了日历事件的发布前播报。',
  ...patch
})

describe('可发文案的守卫', () => {
  it('正常成品没有缺陷', () => {
    expect(copyDefectsOf(ok())).toEqual([])
  })

  it('正文带网址与英文品牌名：**不是**缺陷（这次事故的直接反例）', () => {
    const defects = copyDefectsOf(ok({
      body: '12/07 13:00 发布 · 官网 SingStat · https://www.singstat.gov.sg/'
    }))
    expect(defects).toEqual([])
  })

  it('未填占位符：构建器必须红，而不是让投递层安静降级', () => {
    expect(() => assertDeliverableCopy(ok({ title: '任务失败：{taskName}' })))
      .toThrow('notification-copy-undeliverable:title:placeholder')
  })

  it('整串就是一个 i18n 键：构建器必须红', () => {
    expect(() => assertDeliverableCopy(ok({ body: 'notification.event.platform.x.body' })))
      .toThrow('notification-copy-undeliverable:body:key-only')
  })

  it('三段全空：构建器必须红', () => {
    expect(() => assertDeliverableCopy(ok({ title: '', body: ' ', reason: '' })))
      .toThrow('notification-copy-undeliverable:body:empty')
  })

  it('单个字段空不算缺陷（正文承载内容，标题可以在别处补齐）', () => {
    expect(copyDefectsOf(ok({ title: '' }))).toEqual([])
  })

  it('指向本条通知的动作承诺：算缺陷，交给构建器自己决定怎么说', () => {
    expect(() => assertDeliverableCopy(ok({ body: '11/06 这一期已经生成，点开可以看全文。' })))
      .toThrow('notification-copy-undeliverable:body:action-directive')
  })

  it('句子里提到内部键但**不是整串**：不算缺陷', () => {
    expect(copyDefectsOf(ok({ body: '这条通知来自 notification.event.x 这个事件。' }))).toEqual([])
  })

  it('无协议头的域名整串出现时按 key-only 处理（已知例外，由组装端修文案）', () => {
    // 形状上与 i18n 键分不开：整串全小写点号分段。判红可以接受，别当 bug 再查。
    expect(copyDefectsOf(ok({ body: 'www.singstat.gov.sg' }))).toEqual([
      { field: 'body', code: 'key-only', excerpt: 'www.singstat.gov.sg' }
    ])
  })
})

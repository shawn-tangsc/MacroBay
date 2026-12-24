// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  hallDetailLayerOf,
  registerHallDetailDefault,
  resolveHallDetailContent,
  resetHallDetailContentsForTest,
  type HallDetailView
} from '@platform/agent-hall/desktop/detailRegistry'
import { registerDogHallDetail } from './dogHallDetail'

/**
 * 戌狗分析记录殿详情（用户 2026-12-25）：
 * 有结论就显示 analysisBody 原文（新记录一段话 / 旧记录四段都能显示）+ 触发来源；
 * 没有正文（读不到 / 过期 / 没有这一块）退回壳默认块，不画空壳。
 */
function detailOf(analysisBody?: HallDetailView['analysisBody']): HallDetailView {
  return {
    workKey: 'run:mi-ar-dog-test',
    items: [{ actorKey: 'zodiac-dog', titleKey: 'pages.intelligence.portal.dashboard.workLog.title.dog.aiAction', titleParams: { object: 'BTC 永续 · 持仓研判' }, occurredAt: '2026-12-25T00:00:00.000Z' } as never],
    bodyState: 'ok',
    ...(analysisBody === undefined ? {} : { analysisBody })
  }
}

const resolveText = () => ''

let root: Root | undefined
let host: HTMLElement | undefined

function render(element: ReturnType<NonNullable<ReturnType<typeof resolveHallDetailContent>>>): void {
  if (element === null) throw new Error('expected detail content')
  act(() => {
    root!.render(createElement(ShellLanguageProvider, { language: 'zh-CN', children: element }))
  })
}

beforeEach(() => {
  resetHallDetailContentsForTest()
  registerDogHallDetail()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
  resetHallDetailContentsForTest()
})

describe('戌狗分析记录详情注册', () => {
  it('注册后 zodiac-dog 走业务覆盖层，不再落到壳默认', () => {
    expect(hallDetailLayerOf('zodiac-dog')).toBe('override')
    expect(resolveHallDetailContent('zodiac-dog')).toBeDefined()
    // 别的生肖不受影响。
    expect(resolveHallDetailContent('zodiac-rat')).toBeUndefined()
  })

  it('单段结论 + 触发来源：正文原文显示，触发来源跟在正文后面', () => {
    const renderer = resolveHallDetailContent('zodiac-dog')!
    render(renderer(detailOf({
      paragraphs: ['BTC、ETH 的永续都是新多，费率也到了 93 分位，现在追多的性价比很差。'],
      triggerReason: '持仓骤降'
    }), resolveText))
    const paragraphs = [...host!.querySelectorAll('.dog-hall-detail__paragraph')].map((node) => node.textContent ?? '')
    expect(paragraphs).toEqual(['BTC、ETH 的永续都是新多，费率也到了 93 分位，现在追多的性价比很差。'])
    expect(host!.querySelector('.dog-hall-detail__trigger')?.textContent).toBe('触发来源：持仓骤降')
    // 内容区只画内容：壳的标题、状态药丸、关闭键不在这里。
    expect(host!.querySelector('h1')).toBeNull()
    expect(host!.querySelector('button')).toBeNull()
  })

  it('旧四段记录照旧逐段显示，不丢段、不改顺序', () => {
    const renderer = resolveHallDetailContent('zodiac-dog')!
    render(renderer(detailOf({ paragraphs: ['第一段', '第二段', '第三段', '第四段'] }), resolveText))
    const paragraphs = [...host!.querySelectorAll('.dog-hall-detail__paragraph')].map((node) => node.textContent ?? '')
    expect(paragraphs).toEqual(['第一段', '第二段', '第三段', '第四段'])
    expect(host!.querySelector('.dog-hall-detail__trigger')).toBeNull()
  })

  it('空段不占一行，只有触发来源时也不画正文空壳', () => {
    const renderer = resolveHallDetailContent('zodiac-dog')!
    render(renderer(detailOf({ paragraphs: ['', '   ', '有效一段'] }), resolveText))
    expect([...host!.querySelectorAll('.dog-hall-detail__paragraph')].map((node) => node.textContent)).toEqual(['有效一段'])
  })

  it('没有正文（读不到 / 失败 / 没有这一块）退回壳默认块，不是空槽', () => {
    registerHallDetailDefault('zodiac-dog', () => createElement('div', { 'data-probe': 'default-block' }, '默认字段块'))
    const renderer = resolveHallDetailContent('zodiac-dog')!
    for (const detail of [
      detailOf(undefined),
      detailOf({ paragraphs: [] }),
      detailOf({ paragraphs: ['  '], triggerReason: '持仓骤降' }),
      { ...detailOf(undefined), detailUnavailable: true as const },
      {
        ...detailOf(undefined),
        items: [{ actorKey: 'zodiac-dog', status: 'failed', titleKey: 'x', titleParams: {}, occurredAt: '2026-12-25T00:00:00.000Z' } as never]
      }
    ]) {
      render(renderer(detail, resolveText))
      expect(host!.querySelector('[data-probe="default-block"]'), JSON.stringify(detail)).not.toBeNull()
      expect(host!.querySelector('.dog-hall-detail')).toBeNull()
    }
  })

  it('最新一行运行中：走平台 LoadingState，不画伪结论', () => {
    const renderer = resolveHallDetailContent('zodiac-dog')!
    const running = {
      ...detailOf({ paragraphs: ['上一次的旧结论'] }),
      items: [{ actorKey: 'zodiac-dog', status: 'running', titleKey: 'x', titleParams: {}, occurredAt: '2026-12-25T00:00:00.000Z' } as never]
    }
    render(renderer(running, resolveText))
    expect(host!.querySelector('.loading-state')?.textContent).toContain('分析进行中…')
    expect(host!.querySelector('.dog-hall-detail')).toBeNull()
  })

  it('正文已过保留期：平台空态 + 本包标题与原因句（带天数），不给动作', () => {
    const renderer = resolveHallDetailContent('zodiac-dog')!
    render(renderer({ ...detailOf(undefined), bodyState: 'expired', reasonCode: 'body-retention-elapsed', bodyRetentionDays: 7 }, resolveText))
    const text = host!.textContent ?? ''
    expect(text).toContain('正文已过保留期')
    expect(text).toContain('7 天')
    expect(host!.querySelector('button')).toBeNull()
    expect(host!.querySelector('.dog-hall-detail')).toBeNull()
  })

  it('正文在另一份库里：平台空态写明读不到，不写成没有', () => {
    const renderer = resolveHallDetailContent('zodiac-dog')!
    render(renderer({ ...detailOf(undefined), bodyState: 'unknown', reasonCode: 'body-in-other-store' }, resolveText))
    const text = host!.textContent ?? ''
    expect(text).toContain('正文不在这里')
    expect(text).toContain('另一份库')
    expect(host!.querySelector('button')).toBeNull()
  })
})

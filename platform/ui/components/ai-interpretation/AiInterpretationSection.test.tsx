// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { AiInterpretationSection, type AiInterpretationSectionProps } from './AiInterpretationSection'

/**
 * 跨能力共用的「AI 解读」小节。文案由 `copy` 注入（这里用中性夹具，不写任何产品词），
 * 唯一归组件自己的可访问名走组件自带词表。
 */
let root: Root | undefined
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.innerHTML = ''
})

const COPY = {
  title: '解读标题',
  info: '这一节的说明。',
  generating: '正在生成',
  readResult: '查看结果',
  retry: '再试一次',
  meta: '生成于 {time} · {count} 条证据',
  audit: {
    summary: '审计',
    asOf: '时点',
    dataCutoff: '截止',
    factCount: '事实数',
    evidenceRefCount: '证据数',
    domains: '范围',
    runId: '运行',
    snapshotHash: '版本'
  }
} as const

function render(props: Omit<AiInterpretationSectionProps, 'copy'>): HTMLElement {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => { root?.render(<AiInterpretationSection {...props} copy={COPY} />) })
  return host
}

const READY = {
  state: 'ready' as const,
  meta: { generatedAt: '2026-11-16T10:40:00.000Z', evidenceRefCount: 155 },
  audit: {
    asOf: '2026-11-16T10:35:00.000Z',
    dataCutoff: '2026-11-16T10:30:00.000Z',
    domains: ['a', 'b'],
    factCount: 300,
    runId: 'run-1',
    snapshotHash: 'snap-1'
  },
  paragraphs: ['第一段。', '第二段。']
}

const section = (host: HTMLElement): HTMLElement | null =>
  host.querySelector('[data-ai-interpretation]') as HTMLElement | null

describe('AiInterpretationSection', () => {
  it('renders nothing at all when it was never requested', () => {
    const host = render({ state: 'idle' })
    expect(section(host)).toBeNull()
    expect(host.textContent?.trim()).toBe('')
  })

  it('pending shows the title, a spinner, the generating text and the component own info trigger name', () => {
    const host = render({ state: 'pending' })
    expect(section(host)?.textContent).toContain('解读标题')
    expect(section(host)?.querySelector('.loading-state')).not.toBeNull()
    expect(section(host)?.textContent).toContain('正在生成')
    expect(section(host)?.querySelector('details')).toBeNull()
    expect(section(host)?.querySelector('button[aria-label]')?.getAttribute('aria-label')).toBe('这一节说明什么')
  })

  it('failure shows the reason and one retry action, and no body', () => {
    const host = render({ state: 'failed', failure: { sentence: '这次没等到结果。', canRetry: true }, onRetry: () => undefined })
    expect(section(host)?.textContent).toContain('这次没等到结果。')
    expect(section(host)?.querySelector('button.text-action')).not.toBeNull()
    expect(section(host)?.querySelector('.loading-state')).toBeNull()
    expect(section(host)?.querySelector('details')).toBeNull()
  })

  it('failure without a way forward renders no retry button', () => {
    const host = render({ state: 'failed', failure: { sentence: '分析没启用。', canRetry: false } })
    expect(section(host)?.querySelector('button.text-action')).toBeNull()
  })

  it('notice shows the status word and reason, with no retry, loading or audit', () => {
    const host = render({ state: 'notice', status: '已跳过', sentence: '原因句。' })
    const el = section(host)!
    expect(el.getAttribute('data-state')).toBe('notice')
    const notice = el.querySelector('[data-ai-interpretation-notice]')
    expect(notice?.textContent).toContain('已跳过')
    expect(notice?.getAttribute('role')).toBe('status')
    expect(el.querySelector('button.text-action')).toBeNull()
    expect(el.querySelector('.loading-state')).toBeNull()
    expect(el.querySelector('details')).toBeNull()
  })

  it('failure announces itself through role=status as well', () => {
    const host = render({ state: 'failed', failure: { sentence: '这次没等到结果。', canRetry: false } })
    expect(section(host)?.querySelector('.ai-interpretation__failure')?.getAttribute('role')).toBe('status')
  })

  it('ready shows the meta line with evidence count, the body, and the audit folded away', () => {
    const host = render(READY)
    const meta = section(host)?.querySelector('[data-ai-interpretation-meta]') as HTMLElement
    expect(meta.textContent).toContain('155')
    expect(meta.textContent).not.toContain('300')
    expect(section(host)?.querySelectorAll('p').length).toBeGreaterThanOrEqual(3)
    const audit = section(host)?.querySelector('details') as HTMLElement
    expect(audit).not.toBeNull()
    expect(audit.textContent).toContain('300')
    expect(audit.textContent).toContain('a')
    expect(audit.textContent).toContain('b')
  })

  it('only ever shows one of the three states', () => {
    for (const props of [
      { state: 'pending' as const },
      { state: 'failed' as const, failure: { sentence: 'x', canRetry: true }, onRetry: () => undefined },
      READY
    ]) {
      const host = render(props)
      const el = section(host)!
      const marks = [
        el.querySelector('.loading-state') !== null,
        el.querySelector('button.text-action') !== null,
        el.querySelector('details') !== null
      ]
      expect(marks.filter(Boolean)).toHaveLength(1)
      act(() => root?.unmount())
      root = undefined
      document.body.innerHTML = ''
    }
  })
})

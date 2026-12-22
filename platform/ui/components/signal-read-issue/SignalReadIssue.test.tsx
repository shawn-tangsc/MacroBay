// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'

import { SignalReadIssue } from './SignalReadIssue'

/**
 * 读失败标记：组件只认调用方给的键与解析器，自己不带任何键空间。
 */
const resolveText = (key: string): string => {
  if (key === 'test.readIssue.message') return '这次没查到。'
  if (key === 'test.readIssue.aria') return '这条读数有没有问题'
  return ''
}

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

describe('SignalReadIssue', () => {
  it('renders one marker whose accessible name and message come from the caller keys', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root?.render(<SignalReadIssue
        messageKey="test.readIssue.message"
        ariaLabelKey="test.readIssue.aria"
        resolveText={resolveText} />)
    })
    const button = host.querySelector<HTMLButtonElement>('button.signal-read-issue')
    expect(button).not.toBeNull()
    expect(button?.className).toContain('icon-button--md')
    expect(button?.getAttribute('aria-label')).toBe('这条读数有没有问题')

    await act(async () => { button?.focus() })
    for (let attempt = 0; attempt < 40 && document.querySelector('[data-popover-content]') === null; attempt += 1) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
    }
    const bubble = document.querySelector('[data-popover-content]')
    expect(bubble?.textContent).toContain('这次没查到。')
  })

  it('never invents a sentence when the resolver has no entry for the key', () => {
    // 解析不出来就是空串；Popover 在开发期对空文案当场报错，绝不回退成键名或自己编一句。
    expect(() => renderToStaticMarkup(<SignalReadIssue
      messageKey="test.readIssue.missing"
      ariaLabelKey="test.readIssue.missingAria"
      resolveText={resolveText} />)).toThrow('Popover has no copy')
  })
})

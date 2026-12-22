import { describe, expect, it } from 'vitest'

import { SignalDetail, type SignalDetailGroup, type SignalDetailRow } from './SignalDetail'

/**
 * 必填项的**类型判据**（`.ts` 才进主 `tsc`）：`resolveText` 必填——键是调用方自己的键空间，
 * 平台没有兜底解析器，少传一个就等于「标签全是空串」。
 */

const ROWS: readonly SignalDetailRow[] = [{ labelKey: 'a', value: '1' }]
const GROUPS: readonly SignalDetailGroup[] = [{ labelKey: 'g', rows: ROWS }]

// @ts-expect-error resolveText 必填
const NO_RESOLVER: Parameters<typeof SignalDetail>[0] = { id: 'x', titleKey: 't' }

describe('SignalDetail 的必填项', () => {
  it('requires the caller resolver', () => {
    expect(NO_RESOLVER.id).toBe('x')
    expect(GROUPS[0]!.rows).toBe(ROWS)
  })
})

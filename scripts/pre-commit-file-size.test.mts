import { describe, expect, it } from 'vitest'

import { fileSizeCheckVerdict, mergeSizePaths } from './pre-commit-file-size.mts'

/**
 * 钩子的体积检查：**判定**与**跑不跑得起来**必须分开，而「没跑成」不许被当成「没超标」。
 *
 * 2026-12-08 的事故形状：`platform/product-registry/validate.ts` 496 → 536 落库（`f91ec31b4`），
 * 而规则本身是对的——同一份脚本以 `FILE_SIZE_PATHS` 单跑它当场红。所以那次一定走了
 * 「超 2s 跳过」或「跑不起来所以没检查」这两条**只打一行就放行**的路。
 * 下面每一条都在钉同一个问题：**没有结论时不许放行**。
 */
describe('file size check verdict', () => {
  it('passes on exit 0 and keeps the gate\'s own summary line', () => {
    const verdict = fileSizeCheckVerdict({
      status: 0,
      timedOut: false,
      stdout: '文件体积门禁通过：本次 3 个源码文件未增长、未超限。\n'
    })

    expect(verdict.decision).toBe('pass')
    expect(verdict.lines).toEqual(['文件体积门禁通过：本次 3 个源码文件未增长、未超限。'])
  })

  it('blocks on exit 1 and names the files the gate named', () => {
    const verdict = fileSizeCheckVerdict({
      status: 1,
      timedOut: false,
      stderr: '文件体积门禁未通过（本次提交的文件，只减不增）：\n  - platform/x.ts: 496 → 536 行\n'
    })

    expect(verdict.decision).toBe('block')
    expect(verdict.lines.join('\n')).toContain('platform/x.ts: 496 → 536 行')
  })

  /**
   * 这两条是本次修的东西：以前它们各自打一行、然后让提交过去。
   * 「超时」与「没跑起来」都是**没有结论**，不是「没问题」。
   */
  it('blocks on timeout instead of letting the commit through', () => {
    const verdict = fileSizeCheckVerdict({ status: null, timedOut: true })

    expect(verdict.decision).toBe('block')
    expect(verdict.lines.join('\n')).toContain('超时')
    expect(verdict.lines.join('\n')).toContain('SKIP_PRE_COMMIT=1')
  })

  it('blocks when the gate could not run at all (any other exit code)', () => {
    for (const status of [2, 3, 127]) {
      const verdict = fileSizeCheckVerdict({ status, timedOut: false })
      expect(verdict.decision, `exit ${status}`).toBe('block')
      expect(verdict.lines.join('\n')).toContain(String(status))
    }
  })

  it('blocks when the process was killed or could not be spawned', () => {
    expect(fileSizeCheckVerdict({ status: null, timedOut: false }).decision).toBe('block')
    const killed = fileSizeCheckVerdict({ status: null, timedOut: false, spawnError: 'spawn node ENOENT' })
    expect(killed.decision).toBe('block')
    expect(killed.lines.join('\n')).toContain('spawn node ENOENT')
  })
})

describe('size paths', () => {
  it('merges without duplicates and normalises a leading ./', () => {
    expect(mergeSizePaths(['./a.ts', 'b.ts'], ['b.ts', 'c.ts'])).toEqual(['a.ts', 'b.ts', 'c.ts'])
  })
})

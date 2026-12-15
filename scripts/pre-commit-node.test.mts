import { describe, expect, it } from 'vitest'

import { guardRunOutcome, majorOf, pickNode, requiredNodeMajor } from './pre-commit-node.mts'

/**
 * 钩子选 node：**下限只读仓库声明，找不到就阻塞**（2026-12-10 事故）。
 *
 * 事故：`spawnSync('node_modules/.bin/vitest')` 的 shim 是 `#!/usr/bin/env node`，走 PATH 里
 * 那个 v19.6.0；v19 下 vitest 4 `ERR_REQUIRE_ESM` 起不来，输出里一个本笔文件都没有，
 * 归属判据便读成「红在别人那里」，整步静默放行（`0fa87ac24` 就是这么带红进 HEAD 的）。
 */
describe('node version floor', () => {
  it('reads the floor from the repository declaration, not from a constant', () => {
    expect(requiredNodeMajor({ enginesNode: '>=22' })).toBe(22)
    expect(requiredNodeMajor({ enginesNode: '^22.11.0' })).toBe(22)
    expect(requiredNodeMajor({ enginesNode: '>=22 <25' })).toBe(22)
    expect(requiredNodeMajor({ nvmrc: '22\n' })).toBe(22)
    expect(requiredNodeMajor({ nvmrc: 'v24.14.1' })).toBe(24)
  })

  it('prefers engines.node over .nvmrc, and says so by returning undefined when neither declares anything', () => {
    expect(requiredNodeMajor({ enginesNode: '>=23', nvmrc: '22' })).toBe(23)
    expect(requiredNodeMajor({})).toBeUndefined()
  })

  it('parses versions it will actually be handed', () => {
    expect(majorOf('v22.21.1')).toBe(22)
    expect(majorOf('19.6.0')).toBe(19)
    // 读不出来给 undefined——**不许**猜成 0：那会让「坏版本」看起来只是「太旧」。
    expect(majorOf('garbage')).toBeUndefined()
    expect(majorOf(undefined)).toBeUndefined()
  })

  it('keeps the declared order instead of sorting, so the current process wins ties', () => {
    const picked = pickNode(
      [
        { bin: '/usr/local/bin/node', version: 'v19.6.0' },
        { bin: '/Users/x/.nvm/versions/node/v24.14.1/bin/node', version: 'v24.14.1' },
        { bin: '/Users/x/.nvm/versions/node/v22.21.1/bin/node', version: 'v22.21.1' }
      ],
      22
    )

    expect(picked?.bin).toBe('/Users/x/.nvm/versions/node/v24.14.1/bin/node')
  })

  it('returns nothing — never a compromise — when every candidate is below the floor', () => {
    const picked = pickNode(
      [
        { bin: '/usr/local/bin/node', version: 'v19.6.0' },
        { bin: '/usr/bin/node', version: 'v18.12.1' },
        { bin: '/nowhere/node', version: undefined }
      ],
      22
    )

    expect(picked).toBeUndefined()
  })
})

/**
 * 守卫跑没跑起来：判据是 vitest 自己写的 json 报告，不是输出里的字。
 *
 * 我写的第一版拿「输出里出现守卫路径」当判据，实测立刻被骗：守卫路径写错时，vitest 会把
 * 传进去的那个过滤器回显在报错里，「一条都没跑」看起来像「跑过了」。
 */
describe('did the guards actually run', () => {
  it('says not-run when no report was written (the runner died on startup)', () => {
    expect(guardRunOutcome({ reportExists: false, totalTests: undefined })).toBe('not-run')
  })

  it('says ran-nothing when the report exists but nothing was executed', () => {
    expect(guardRunOutcome({ reportExists: true, totalTests: 0 })).toBe('ran-nothing')
    expect(guardRunOutcome({ reportExists: true, totalTests: undefined })).toBe('ran-nothing')
  })

  it('says ran when the report carries executed tests', () => {
    expect(guardRunOutcome({ reportExists: true, totalTests: 3 })).toBe('ran')
  })
})

describe('declared version wins over newest installed', () => {
  const candidates = [
    { bin: '/usr/local/bin/node', version: 'v19.6.0' },
    { bin: '/nvm/v24.14.1/bin/node', version: 'v24.14.1' },
    { bin: '/nvm/v22.21.1/bin/node', version: 'v22.21.1' }
  ]

  it('picks the declared major when it is available', () => {
    expect(pickNode(candidates, 22, 22)?.version).toBe('v22.21.1')
  })

  it('falls back to any satisfying candidate when the declared major is not installed', () => {
    expect(pickNode(candidates, 22, 25)?.version).toBe('v24.14.1')
  })
})


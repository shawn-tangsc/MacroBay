import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import { describe, expect, it } from 'vitest'

import { trackQuietRevision } from './quietRevision'

const ROOT = join(import.meta.dirname, '../../..')
const OWNER = 'platform/ui/async/quietRevision.ts'

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) { walk(full, out); continue }
    if (/\.(?:ts|tsx)$/u.test(entry.name) && !/\.test\./u.test(entry.name)) out.push(full)
  }
  return out
}

describe('trackQuietRevision', () => {
  it('首次 undefined → false 并落值；同值 false；变值 true 并更新 ref', () => {
    const ref: { current: number | undefined } = { current: undefined }
    expect(trackQuietRevision(ref, 3)).toBe(false)
    expect(ref.current).toBe(3)
    expect(trackQuietRevision(ref, 3)).toBe(false)
    expect(ref.current).toBe(3)
    expect(trackQuietRevision(ref, 4)).toBe(true)
    expect(ref.current).toBe(4)
  })

  it('初次 undefined 到具体值不算后台重读（首次挂载要能看见 loading）', () => {
    const ref: { current: number | undefined } = { current: undefined }
    expect(trackQuietRevision(ref, 0)).toBe(false)
    expect(trackQuietRevision(ref, undefined)).toBe(true)
    expect(trackQuietRevision(ref, undefined)).toBe(false)
  })

  it('判据只有平台这一份：apps/ platform/ products/ capabilities/ 里定义只命中一个文件', () => {
    const files = ['apps', 'platform', 'products', 'capabilities']
      .flatMap(dir => walk(join(ROOT, dir)))
    const hits = files
      .filter(file => /(?:^|\s)(?:export\s+)?function\s+trackQuietRevision\b/u.test(readFileSync(file, 'utf8')))
      .map(file => relative(ROOT, file).split(sep).join('/'))
    expect(hits).toEqual([OWNER])
  })
})

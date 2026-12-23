import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { CapabilityManifest } from './types'
import { discoverCapabilityManifests, type DiscoveredCapability } from './scan'
import {
  CapabilityRegistryValidationError, findCapabilityDependencyCycles, validateCapabilityManifests
} from './validate'

const ROOT = process.cwd()

function entry(capabilityId: string, manifest: Partial<CapabilityManifest> = {}): DiscoveredCapability {
  return {
    capabilityId,
    directory: resolve(ROOT, 'capabilities', capabilityId),
    manifestPath: resolve(ROOT, 'capabilities', capabilityId, 'capability.manifest.ts'),
    manifest: {
      id: capabilityId,
      version: 1,
      name: { 'zh-CN': '测试包', 'en-US': 'Test package' },
      agents: [{ id: `${capabilityId}-lead`, role: 'lead' }],
      ...manifest
    }
  }
}

const validate = (entries: readonly DiscoveredCapability[]): void =>
  validateCapabilityManifests(entries, { workspaceRoot: ROOT })

describe('capability manifest 校验规则', () => {
  it('accepts a valid minimal package', () => {
    expect(() => validate([entry('alpha')])).not.toThrow()
  })

  it('accepts every real manifest discovered in the workspace', async () => {
    const discovered = await discoverCapabilityManifests(ROOT)
    const ids = discovered.map((item) => item.capabilityId)
    expect(ids.length).toBeGreaterThanOrEqual(2)
    expect(ids).toEqual(expect.arrayContaining(['event-watch', 'we-media']))
    expect(ids).not.toContain('data-sources')
    expect(ids).not.toContain('settings-hub')
    expect(ids).not.toContain('shared-skills')
    expect(() => validate(discovered)).not.toThrow()
  })

  it('requires id == directory, integer version, and both localized names', () => {
    expect(() => validate([entry('alpha', { id: 'beta' })])).toThrow(/与目录名不一致/u)
    expect(() => validate([entry('alpha', { version: 0 })])).toThrow(/version/u)
    expect(() => validate([entry('alpha', { name: { 'zh-CN': '只有中文' } as never })])).toThrow(/en-US/u)
  })

  it('allows an agentless capability, and requires one lead when agents are declared', () => {
    expect(() => validate([entry('alpha', { agents: [] })])).not.toThrow()
    expect(() => validate([entry('alpha', {
      agents: [{ id: 'a-dep', role: 'deputy', owner: 'a-lead' }]
    })])).toThrow(/恰好有一个 lead/u)
    expect(() => validate([entry('alpha', {
      agents: [{ id: 'a-lead', role: 'lead' }, { id: 'a-lead2', role: 'lead' }]
    })])).toThrow(/恰好有一个 lead/u)
    expect(() => validate([entry('alpha', {
      agents: [
        { id: 'a-lead', role: 'lead' },
        { id: 'a-dep', role: 'deputy', owner: 'other-lead' }
      ]
    })])).toThrow(/owner/u)
    expect(() => validate([entry('alpha', {
      agents: [
        { id: 'a-lead', role: 'lead' },
        { id: 'a-dep', role: 'deputy', owner: 'a-lead' }
      ]
    })])).not.toThrow()
  })

  it('rejects duplicate agent ids across packages', () => {
    expect(() => validate([
      entry('alpha', { agents: [{ id: 'same-agent', role: 'lead' }] }),
      entry('beta', { agents: [{ id: 'same-agent', role: 'lead' }] })
    ])).toThrow(/同时出现在/u)
  })

  it('allows tools across packages when the entrypoint is public, rejects internal/missing', () => {
    const withTools = (target: string): DiscoveredCapability[] => [
      entry('alpha', { agents: [{ id: 'a-lead', role: 'lead', tools: [target] }] }),
      entry('beta', {
        entrypoints: [{ id: 'b-public', access: 'public' }],
        internalTools: [{ id: 'b-internal', access: 'internal' }]
      })
    ]
    expect(() => validate(withTools('b-public'))).not.toThrow()
    expect(() => validate(withTools('b-internal'))).toThrow(/别包的 internal/u)
    expect(() => validate(withTools('missing-tool'))).toThrow(/不存在的入口/u)
  })

  it('rejects duplicate tool ids inside one agent', () => {
    expect(() => validate([entry('alpha', {
      agents: [{ id: 'a-lead', role: 'lead', tools: ['same-tool', 'same-tool'] }],
      entrypoints: [{ id: 'same-tool', access: 'public' }]
    })])).toThrow(/tools 含重复入口 "same-tool"/u)
  })

  it('rejects duplicate entrypoint ids and internal entrypoints marked public', () => {
    expect(() => validate([
      entry('alpha', { entrypoints: [{ id: 'dup', access: 'public' }, { id: 'dup', access: 'public' }] })
    ])).toThrow(/重复/u)
    expect(() => validate([
      entry('alpha', { internalTools: [{ id: 'bad', access: 'public' }] })
    ])).toThrow(/必须是 internal/u)
  })

  it('validates dependency targets and G7 cycles with the full path', () => {
    expect(() => validate([entry('alpha', { dependsOn: ['macro-research'] })])).not.toThrow()
    expect(() => validate([entry('alpha', { dependsOn: ['data-sources'] })])).toThrow(/被排除目录/u)
    expect(() => validate([entry('alpha', { dependsOn: ['no-such-capability'] })])).toThrow(/不存在的依赖/u)
    expect(() => validate([entry('alpha', { dependsOn: ['alpha'] })])).toThrow(/不能依赖自己/u)
    expect(() => validate([
      entry('alpha', { dependsOn: ['beta'] }),
      entry('beta', { dependsOn: ['gamma'] }),
      entry('gamma', { dependsOn: ['alpha'] })
    ])).toThrow(/capability dependency cycle: alpha -> beta -> gamma -> alpha/u)
  })

  it('exposes the cycle finder as a pure graph function', () => {
    const cycles = findCapabilityDependencyCycles(new Map([
      ['a', ['b']], ['b', ['c']], ['c', ['a']]
    ]))
    expect(cycles).toEqual([['a', 'b', 'c', 'a']])
    expect(findCapabilityDependencyCycles(new Map([['a', ['b']], ['b', []]]))).toEqual([])
  })

  it('checks component module files relative to the package', () => {
    const existing = entry('event-watch')
    existing.directory = resolve(ROOT, 'capabilities/event-watch')
    expect(() => validate([{
      ...existing,
      manifest: { ...existing.manifest, cards: [{ id: 'card', component: './ui/calendar/MarketCalendarCard' }] }
    }])).not.toThrow()
    expect(() => validate([{
      ...existing,
      manifest: { ...existing.manifest, cards: [{ id: 'card', component: './ui/calendar/DoesNotExist' }] }
    }])).toThrow(/指向的文件不存在/u)
    expect(() => validate([{
      ...existing,
      manifest: { ...existing.manifest, cards: [{ id: 'card', component: '../outside' }] }
    }])).toThrow(/包内相对路径/u)
  })

  it('checks source owner uniqueness, job ids and avatar paths', () => {
    const source = { sourceId: 's1', providerId: 'narwhal', endpoint: '/v1/x', provider: { sourceId: 's1', providerId: 'narwhal' } }
    expect(() => validate([
      entry('alpha', { sources: [source] }),
      entry('beta', { sources: [source] })
    ])).toThrow(/只有一个 owner/u)
    expect(() => validate([
      entry('alpha', { jobs: [{ id: 'job-1' }] }),
      entry('beta', { jobs: [{ id: 'job-1' }] })
    ])).toThrow(/job id/u)
    expect(() => validate([entry('alpha', {
      agents: [{ id: 'a-lead', role: 'lead', avatar: 'assets/avatars/missing.png' }]
    })])).toThrow(/avatar/u)
  })

  it('throws a named validation error', () => {
    expect(() => validate([entry('alpha', { id: 'wrong' })])).toThrow(CapabilityRegistryValidationError)
  })

  it('checks runtime.configure module reference', () => {
    const existing = entry('event-watch')
    existing.directory = resolve(ROOT, 'capabilities/event-watch')
    expect(() => validate([{
      ...existing,
      manifest: {
        ...existing.manifest,
        runtime: { configure: { module: './index.ts', export: 'configureEventWatchRuntime' } }
      }
    }])).not.toThrow()
    expect(() => validate([{
      ...existing,
      manifest: {
        ...existing.manifest,
        runtime: { configure: { module: './missing-runtime', export: 'configureEventWatchRuntime' } }
      }
    }])).toThrow(/runtime\.configure.*指向的文件不存在/u)
    expect(() => validate([{
      ...existing,
      manifest: {
        ...existing.manifest,
        runtime: { configure: { module: '../outside', export: 'configureEventWatchRuntime' } }
      }
    }])).toThrow(/runtime\.configure\.module/u)
  })
})

describe('windowEntries（能力级窗口入口声明，§4.1.21）', () => {
  const defaultEntry = { module: './ui/page/Entry.tsx', export: 'Entry' }

  function withWindowPackage(
    manifest: Partial<CapabilityManifest>,
    run: (entries: readonly DiscoveredCapability[]) => void,
    options: Readonly<{ indexSource?: string }> = {}
  ): void {
    const dir = mkdtempSync(join(tmpdir(), 'capability-window-'))
    try {
      mkdirSync(join(dir, 'ui', 'page'), { recursive: true })
      writeFileSync(join(dir, 'ui', 'page', 'Entry.tsx'), 'export function Entry() { return null }\n')
      writeFileSync(join(dir, 'ui', 'page', 'Other.tsx'), 'export function Other() { return null }\n')
      writeFileSync(
        join(dir, 'ui', 'index.ts'),
        options.indexSource ?? "export { Entry } from './page/Entry'\n"
      )
      run([{ ...entry('alpha', manifest), directory: dir }])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  it('accepts a named component export re-exported from ui/index.ts', () => {
    withWindowPackage({
      windowEntries: [{ id: 'entry-one', component: defaultEntry }]
    }, (entries) => {
      expect(() => validate(entries)).not.toThrow()
    })
  })

  it('accepts a component export re-exported through export * in ui/index.ts', () => {
    withWindowPackage({
      windowEntries: [{ id: 'entry-one', component: defaultEntry }]
    }, (entries) => {
      expect(() => validate(entries)).not.toThrow()
    }, { indexSource: "export * from './page/Entry'\n" })
  })

  it('rejects windowEntries that is not an array', () => {
    withWindowPackage({ windowEntries: './ui/page/Entry.tsx' as never }, (entries) => {
      expect(() => validate(entries)).toThrow(/windowEntries 必须是数组/u)
    })
  })

  it('rejects a window entry id that is not a non-empty kebab-case', () => {
    withWindowPackage({
      windowEntries: [{ id: 'Entry_One', component: defaultEntry }]
    }, (entries) => {
      expect(() => validate(entries)).toThrow(/window entry id 必须是非空 kebab-case/u)
    })
    withWindowPackage({
      windowEntries: [{ id: '', component: defaultEntry }]
    }, (entries) => {
      expect(() => validate(entries)).toThrow(/window entry id 必须是非空 kebab-case/u)
    })
  })

  it('rejects duplicate window entry ids inside one capability', () => {
    withWindowPackage({
      windowEntries: [
        { id: 'entry-one', component: defaultEntry },
        { id: 'entry-one', component: defaultEntry }
      ]
    }, (entries) => {
      expect(() => validate(entries)).toThrow(/window entry id 重复 "entry-one"/u)
    })
  })

  it('rejects a component that is not { module, export }', () => {
    withWindowPackage({
      windowEntries: [{ id: 'entry-one', component: './ui/page/Entry.tsx' as never }]
    }, (entries) => {
      expect(() => validate(entries)).toThrow(/window entry "entry-one" component 必须是 \{ module, export \}/u)
    })
  })

  it('rejects a component.module outside the package or containing ..', () => {
    withWindowPackage({
      windowEntries: [{ id: 'entry-one', component: { module: '../outside', export: 'Entry' } }]
    }, (entries) => {
      expect(() => validate(entries)).toThrow(/component\.module 必须是包内相对路径（\.\/\.\.\.）/u)
    })
  })

  it('rejects an empty component.export', () => {
    withWindowPackage({
      windowEntries: [{ id: 'entry-one', component: { module: './ui/page/Entry.tsx', export: '   ' } }]
    }, (entries) => {
      expect(() => validate(entries)).toThrow(/component\.export 不能为空/u)
    })
  })

  it('rejects a component pointing to a file that does not exist', () => {
    withWindowPackage({
      windowEntries: [{ id: 'entry-one', component: { module: './ui/page/Missing.tsx', export: 'Entry' } }]
    }, (entries) => {
      expect(() => validate(entries)).toThrow(/component 指向的文件不存在：\.\/ui\/page\/Missing\.tsx/u)
    })
  })

  it('rejects an export that the component module does not export', () => {
    withWindowPackage({
      windowEntries: [{ id: 'entry-one', component: { module: './ui/page/Entry.tsx', export: 'NotExported' } }]
    }, (entries) => {
      expect(() => validate(entries)).toThrow(/component\.export "NotExported" 未在 \.\/ui\/page\/Entry\.tsx 导出/u)
    })
  })

  it('rejects an export that ui/index.ts does not re-export', () => {
    withWindowPackage({
      windowEntries: [{ id: 'entry-one', component: defaultEntry }]
    }, (entries) => {
      expect(() => validate(entries)).toThrow(/的导出 "Entry" 未从 ui\/index\.ts 转出/u)
    }, { indexSource: "export { Other } from './page/Other'\n" })
  })
})

describe('settings（能力包设置界面声明，G10 扩展）', () => {
  function withSettingsPackage(
    capabilityId: string,
    manifest: Partial<CapabilityManifest>,
    run: (entries: readonly DiscoveredCapability[]) => void
  ): void {
    const dir = mkdtempSync(join(tmpdir(), `capability-${capabilityId}-`))
    try {
      mkdirSync(join(dir, 'settings'), { recursive: true })
      writeFileSync(join(dir, 'settings', 'Panel.tsx'), 'export function Panel() { return null }\n')
      mkdirSync(join(dir, 'ui'), { recursive: true })
      writeFileSync(join(dir, 'ui', 'Card.tsx'), 'export function Card() { return null }\n')
      run([{ ...entry(capabilityId, manifest), directory: dir }])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  const source = { sourceId: 's1', providerId: 'site', endpoint: '/x', provider: { sourceId: 's1', providerId: 'site' } }

  it('accepts a source-bound setting and a source-free setting whose component exists under ./settings/', () => {
    withSettingsPackage('alpha', {
      sources: [source],
      settings: [
        {
          id: 'cfg-1',
          sources: ['s1'],
          component: './settings/Panel.tsx',
          title: { 'zh-CN': '配置', 'en-US': 'Config' }
        },
        { id: 'ai', component: './settings/Panel.tsx' }
      ]
    }, (entries) => {
      expect(() => validate(entries)).not.toThrow()
    })
  })

  it('rejects a source that is not declared in the package manifest.sources', () => {
    withSettingsPackage('alpha', {
      sources: [source],
      settings: [{ id: 'cfg-1', sources: ['not-declared'], component: './settings/Panel.tsx' }]
    }, (entries) => {
      expect(() => validate(entries)).toThrow(/不在本包 manifest\.sources/u)
    })
    withSettingsPackage('alpha', {
      settings: [{ id: 'cfg-1', sources: ['s1'], component: './settings/Panel.tsx' }]
    }, (entries) => {
      expect(() => validate(entries)).toThrow(/不在本包 manifest\.sources/u)
    })
  })

  it('rejects a component outside ./settings/ or with a missing file', () => {
    withSettingsPackage('alpha', {
      sources: [source],
      settings: [{ id: 'cfg-1', sources: ['s1'], component: './ui/Card.tsx' }]
    }, (entries) => {
      expect(() => validate(entries)).toThrow(/component 必须是 \.\/settings\/ 下的包内相对路径/u)
    })
    withSettingsPackage('alpha', {
      sources: [source],
      settings: [{ id: 'cfg-1', sources: ['s1'], component: './settings/../ui/Card.tsx' }]
    }, (entries) => {
      expect(() => validate(entries)).toThrow(/component 必须是 \.\/settings\/ 下的包内相对路径/u)
    })
    withSettingsPackage('alpha', {
      sources: [source],
      settings: [{ id: 'cfg-1', sources: ['s1'], component: './settings/Missing.tsx' }]
    }, (entries) => {
      expect(() => validate(entries)).toThrow(/component 指向的文件不存在/u)
    })
  })

  it('rejects one source declared by two settings entries, or duplicated inside one entry', () => {
    withSettingsPackage('alpha', {
      sources: [source],
      settings: [
        { id: 'cfg-1', sources: ['s1'], component: './settings/Panel.tsx' },
        { id: 'cfg-2', sources: ['s1'], component: './settings/Panel.tsx' }
      ]
    }, (entries) => {
      expect(() => validate(entries)).toThrow(/只能被一个设置面声明/u)
    })
    withSettingsPackage('alpha', {
      sources: [source],
      settings: [{ id: 'cfg-1', sources: ['s1', 's1'], component: './settings/Panel.tsx' }]
    }, (entries) => {
      expect(() => validate(entries)).toThrow(/sources 重复声明/u)
    })
  })

  it('keeps settings id unique within a package (same id across packages allowed) and rejects malformed fields', () => {
    const dirs: string[] = []
    const build = (capabilityId: string, manifest: Partial<CapabilityManifest>): DiscoveredCapability => {
      const dir = mkdtempSync(join(tmpdir(), `capability-${capabilityId}-`))
      dirs.push(dir)
      mkdirSync(join(dir, 'settings'), { recursive: true })
      writeFileSync(join(dir, 'settings', 'Panel.tsx'), 'export function Panel() { return null }\n')
      return { ...entry(capabilityId, manifest), directory: dir }
    }
    try {
      expect(() => validate([
        build('alpha', {
          sources: [source],
          settings: [
            { id: 'cfg', sources: ['s1'], component: './settings/Panel.tsx' },
            { id: 'cfg', component: './settings/Panel.tsx' }
          ]
        })
      ])).toThrow(/settings id 重复 "cfg"/u)
      expect(() => validate([
        build('alpha', { sources: [source], settings: [{ id: 'cfg', sources: ['s1'], component: './settings/Panel.tsx' }] }),
        build('beta', { sources: [{ sourceId: 's2', providerId: 'site', endpoint: '/y', provider: { sourceId: 's2', providerId: 'site' } }], settings: [{ id: 'cfg', sources: ['s2'], component: './settings/Panel.tsx' }] })
      ])).not.toThrow()
      expect(() => validate([
        build('alpha', { sources: [source], settings: [{ id: 'cfg', sources: [], component: './settings/Panel.tsx' }] })
      ])).toThrow(/sources 必须是非空的源项 id 数组/u)
      expect(() => validate([
        build('alpha', {
          sources: [source],
          settings: [{ id: 'cfg', sources: ['s1'], component: './settings/Panel.tsx', title: { 'zh-CN': '只有中文' } as never }]
        })
      ])).toThrow(/en-US/u)
    } finally {
      for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
    }
  })
})

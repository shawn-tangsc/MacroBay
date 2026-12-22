import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { capabilitySurfacesPortFromRegistry } from '@platform/agent-hall/contracts/capabilitySurfaces'
import {
  hallSurfaceEntryOf,
  registerHallSurfacesPort,
  resetHallSurfacesPortForTests
} from '@platform/agent-hall/contracts/surfaces'

import { weMediaCapabilityManifest } from '../../capability.manifest'

import {
  NEWSROOM_STEPS,
  isUserProvider,
  newsroomKey,
  poolMetaCounts,
  showGroupName,
  shortId
} from './newsroomModel'
import { newsroomStaticSnapshot } from './newsroomStaticData'

/**
 * 静态还原阶段守卫：
 * 1. 「设计演示」类字样清零（界面源码 + 文案表 + 注释，均按原文扫描）；
 * 2. 无 IPC / 静态边界：newsroom 目录与殿头像入口组件不得出现运行期读口调用；
 * 3. 静态快照来自 22:48 设计源 v4（11 棒 / 2 在编 / 19 已发 / 候选 9+9）；
 * 4. 断点与减少动效是设计转写的一部分（容器查询 + 停动），不是靠视口单位。
 */
const REPO_ROOT = resolve(import.meta.dirname, '../../../..')
const NEWSROOM_DIR = join(REPO_ROOT, 'capabilities/we-media/ui/newsroom')
const COPY_TABLE = join(REPO_ROOT, 'capabilities/we-media/i18n/newsroomText.ts')

const BANNED = [
  '演示',
  '当前忙碌动画所据帖',
  '非逐步回放',
  '非库内记录',
  '池内继续积累',
  '导出里没有',
  '池子说明',
  '本条文字取自已发'
]

const IPC_TOKENS = [
  'window.platform',
  'invokeRegisteredMethod',
  'agentHall',
  'products.invoke',
  'postRunSource',
  'currentPostDetailClient'
]

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx|css)$/.test(entry) && !entry.includes('.test.')) out.push(full)
  }
  return out
}

describe('巳蛇 · 新闻编辑部：静态还原守卫', () => {
  it('演示专用字样在界面源码、殿头像入口组件与文案表里清零（含注释）', () => {
    const files = [...walk(NEWSROOM_DIR), COPY_TABLE]
    const hits: string[] = []
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      for (const word of BANNED) {
        if (source.includes(word)) hits.push(`${file.replace(`${REPO_ROOT}/`, '')}: ${word}`)
      }
    }
    expect(hits).toEqual([])
  })

  it('newsroom 目录与殿头像入口组件没有任何 IPC / 读口调用（静态阶段边界）', () => {
    const files = walk(NEWSROOM_DIR)
    const hits: string[] = []
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      for (const token of IPC_TOKENS) {
        if (source.includes(token)) hits.push(`${file.replace(`${REPO_ROOT}/`, '')}: ${token}`)
      }
    }
    expect(hits).toEqual([])
  })

  it('静态快照与 22:48 设计源的规模一致，且数据不静默兜底', () => {
    expect(NEWSROOM_STEPS).toHaveLength(11)
    expect(newsroomStaticSnapshot.writing).toHaveLength(2)
    expect(newsroomStaticSnapshot.published).toHaveLength(19)
    expect(newsroomStaticSnapshot.pools.material).toHaveLength(9)
    expect(newsroomStaticSnapshot.pools.view).toHaveLength(9)
    expect(poolMetaCounts(newsroomStaticSnapshot, 'material')).toEqual({ stored: 8, total: 9 })
    expect(poolMetaCounts(newsroomStaticSnapshot, 'view')).toEqual({ stored: 8, total: 9 })
    expect(isUserProvider(newsroomStaticSnapshot.pools.material[0]!.by)).toBe(false)
    expect(isUserProvider(newsroomStaticSnapshot.pools.material[2]!.by)).toBe(true)
    expect(isUserProvider(newsroomStaticSnapshot.pools.material[8]!.by)).toBe(true)
    for (const item of [...newsroomStaticSnapshot.pools.material, ...newsroomStaticSnapshot.pools.view]) {
      expect(['yes', 'no'], item.by).toContain(item.intake.canWrite)
      expect(item.intake.validity).toBeTruthy()
      expect(item.intake.life).toBeTruthy()
    }
    expect(newsroomStaticSnapshot.featured.basedOnPostId).toBe(newsroomStaticSnapshot.published[0]?.id)
    for (const post of [...newsroomStaticSnapshot.writing, ...newsroomStaticSnapshot.published]) {
      expect(post.updatedAt.endsWith('Z'), post.id).toBe(true)
      expect(Number.isFinite(Date.parse(post.updatedAt)), post.id).toBe(true)
    }
  })

  it('派生规则：群名含申猴整枚隐藏、短 id 规则固定', () => {
    expect(showGroupName('发稿·申猴重点舆情 13:57')).toBe(false)
    expect(showGroupName('发稿·13:44')).toBe(true)
    expect(showGroupName(null)).toBe(false)
    expect(showGroupName('')).toBe(false)
    expect(shortId('post-hbm-share-20261213')).toBe('post-hbm-share-20261213')
    expect(shortId('123456789012345678901234567890')).toBe('12345678901234…34567890')
  })

  it('CSS 断点用本屏容器查询、高度用 cqh，且 prefers-reduced-motion 真正停动', () => {
    const css = readFileSync(join(NEWSROOM_DIR, 'newsroom.css'), 'utf8')
    expect(css).toContain('container-type:size')
    expect(css).toContain('container-name:newsroom')
    expect(css).toContain('@container newsroom (max-width: 1240px)')
    expect(css).toContain('@container newsroom (max-height: 940px)')
    expect(css).not.toContain('100vh')
    expect(css).not.toContain('vh)')
    expect(css).toContain('prefers-reduced-motion')
    expect(css).toContain('animation: none !important')
    expect(css).toContain('transition: none !important')
    expect(css).toContain('height:318px')
    expect(css).toContain('min-height:760px')
    expect(css).toContain('.cand.rejected')
    expect(css).toContain('.cand-intake')
    expect(css).toContain('.cd-cols')
    expect(css).toContain('.cd-intake')
    expect(css).toContain('.ci-flow')
    expect(css).toContain('.cd-ureq')
    expect(css).not.toContain('.cand-drawer')
    expect(css).not.toContain('.cand-from')
    expect(css).toContain('.we-newsroom-body')
    expect(css).toContain('.we-nr-top')
    expect(css).toContain('.side-drawer__header:has(> .we-nr-top)')
  })

  it('新建的可见文案键都在本屏命名空间下（不写产品之外的零散文案）', () => {
    expect(newsroomKey('brand.title')).toBe('pages.weMedia.newsroom.brand.title')
  })

  it('入口走殿里头像 surface（newsroom / primary），不走左侧菜单且旧 post-run 已替换', () => {
    expect(weMediaCapabilityManifest.surfaces).toEqual([
      {
        id: 'newsroom',
        kind: 'drawer',
        title: { 'zh-CN': '巳蛇 · 新闻编辑部', 'en-US': 'Snake · Newsroom' },
        component: './ui/newsroom/NewsroomSurface',
        primary: true
      }
    ])
    const productManifest = readFileSync(join(REPO_ROOT, 'products/crypto/product.manifest.ts'), 'utf8')
    expect(productManifest).not.toContain('we-media-newsroom')
    const loaders = readFileSync(join(REPO_ROOT, 'capabilities/generated/capabilitySurfaceLoaders.ts'), 'utf8')
    expect(loaders).toContain('"we-media/newsroom"')
    expect(loaders).toContain('module.NewsroomSurface')
    const port = capabilitySurfacesPortFromRegistry()
    expect(port.surfacesOf('we-media').map((surface) => surface.id)).toEqual(['newsroom'])
    resetHallSurfacesPortForTests()
    registerHallSurfacesPort(port)
    expect(hallSurfaceEntryOf('we-media')).toMatchObject({ state: 'open' })
  })
})

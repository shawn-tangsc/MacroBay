import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 美术层**不许带无休止动效**（用户口径 2026-12-09：「空闲时屏幕上不该有还在转的东西」）。
 *
 * 为什么这条要单独守：驾驶舱卡的美术层是 74KB 的冻结 SVG，逐字节取自定稿原型，里面原本有两条
 * `animateTransform repeatCount="indefinite"`（17s / 26s）在旋转上千条发光描边组。
 *
 * 它是 SMIL，不是 CSS 动画：Chrome 的 SMIL **不走合成器**，每一帧都在主线程重绘整块 SVG 并重新光栅化。
 * 真机实测（2026-12-13，dev，仪表盘常驻）：主窗渲染进程 37–42% CPU、GPU 进程 46–52% 持续不下，
 * 物理内存 2.0GB 且以 80–300MB/分钟单调上涨，同期 DOM 节点 2790 不动、JS 堆只有 160–390MB ——
 * 也就是说烧的不是 JS，是这块永不停的美术层。把两条 `repeatCount="indefinite"` 去掉后同一台机
 * 同一手法复测才叫修好。
 *
 * 为什么守「全部资产」而不是只守卡面那一张：三张表（卡面、抽屉表体、旧副本）是同一份美术层的拷贝，
 * 只堵住被 import 的那一张，下一处换成另一张拷贝就又把火点起来。
 */
const ASSET_DIR = resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/assets')
const assets: Record<string, string> = Object.fromEntries(
  readdirSync(ASSET_DIR).filter((name) => name.endsWith('.svg'))
    .map((name) => [`assets/${name}`, readFileSync(resolve(ASSET_DIR, name), 'utf8')])
)

describe('驾驶舱美术层：不许无休止动效', () => {
  it('资产目录里的 SVG 一个 animateTransform 都没有（动画元素本身删净，不是只删 indefinite）', () => {
    expect(Object.keys(assets).length).toBeGreaterThan(0)
    const offenders = Object.entries(assets).flatMap(([file, raw]) => {
      // 只认元素（`<animate…`），不认注释里提到的名字：注释是给人看的，不是运行时动画。
      const tags = [...raw.matchAll(/<\s*animate(?:Transform|Motion)?\b[^>]*>/gi)].map(([tag]) => tag)
      return tags.length === 0 ? [] : [`${file}: ${tags.length} 个 ${tags[0].slice(0, 100)}`]
    })
    expect(offenders).toEqual([])
  })

  it('也不许换成别的常驻动效：没有 indefinite，也没有 animate/animateTransform 类元素', () => {
    const offenders = Object.entries(assets).flatMap(([file, raw]) => {
      const indefinite = /repeatCount\s*=\s*["']?\s*indefinite/i.test(raw) ? ['indefinite'] : []
      const anyAnimation = [...raw.matchAll(/<\s*animate\w*\b/gi)].map(([tag]) => tag.trim())
      return [...indefinite, ...anyAnimation].map((hit) => `${file}: ${hit}`)
    })
    expect(offenders).toEqual([])
  })
})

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
const assets = import.meta.glob('./assets/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>

describe('驾驶舱美术层：不许无休止动效', () => {
  it('资产目录里的 SVG 一条 indefinite 都没有', () => {
    expect(Object.keys(assets).length).toBeGreaterThan(0)
    const offenders = Object.entries(assets)
      .filter(([, raw]) => /repeatCount\s*=\s*"indefinite"/i.test(raw))
      .map(([file]) => file)
    expect(offenders).toEqual([])
  })

  it('也只许有限次：没有任何 animate/animateTransform 带 indefinite（含大小写与空格变体）', () => {
    const perpetual = Object.entries(assets).flatMap(([file, raw]) =>
      [...raw.matchAll(/<animate(?:Transform|Motion)?\b[^>]*>/gi)]
        .filter(([tag]) => /repeatCount\s*=\s*["']?\s*indefinite/i.test(tag))
        .map(([tag]) => `${file}: ${tag.slice(0, 120)}`)
    )
    expect(perpetual).toEqual([])
  })
})

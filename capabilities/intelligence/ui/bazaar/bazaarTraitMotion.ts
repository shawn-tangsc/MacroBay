/**
 * 青尾 / 墨尾头像的角色特征动画（设计稿 index.html 的 `#trait-motion` 原样转写）。
 *
 * 只搬申猴用到的动作：尾巴 / 左右耳的摆动与眼睛的视线、眨眼（胶囊形眼孔由参数现算）。
 * 周期 5000ms；两只头像按 seed 与槽位错开起始相位（青尾 0、墨尾 +420ms）。
 * 减少动效时回到静止姿态（清空 transform、眼睛恢复初始胶囊形）。
 */
export type BazaarTraitRolePose = Readonly<{
  rot: number
  tx: number
  ty: number
  sx: number
  sy: number
  skx: number
}>

export type BazaarTraitPose = Readonly<{
  group: BazaarTraitRolePose
  local: Readonly<Record<string, BazaarTraitRolePose>>
}>

export type BazaarEyePose = Readonly<{ lookX: number; lookY: number; blink: number }>

/** 申猴两眼参数：[cx, cy, w, h, tilt]。 */
export const BAZAAR_MONKEY_EYES = [
  [38.0, 46.0, 7.5, 18.0, -11.0],
  [52.0, 44.0, 6.9, 16.6, -12.0]
] as const

export const BAZAAR_TRAIT_PERIOD_MS = 5000
export const BAZAAR_TRAIT_SEED = 9

function capsulePath(cx: number, cy: number, w: number, h: number, tilt: number): string {
  const hw = w / 2
  const straight = Math.max(0, h - w)
  const pts: [number, number][] = []
  for (let i = 0; i < 13; i += 1) {
    const a = Math.PI + i * (Math.PI / 12)
    pts.push([hw * Math.cos(a), -straight / 2 + hw * Math.sin(a)])
  }
  for (let i = 0; i < 13; i += 1) {
    const a = i * (Math.PI / 12)
    pts.push([hw * Math.cos(a), straight / 2 + hw * Math.sin(a)])
  }
  const rot = tilt * Math.PI / 180
  const out = pts.map(([x, y]) => [
    +(cx + x * Math.cos(rot) - y * Math.sin(rot)).toFixed(2),
    +(cy + x * Math.sin(rot) + y * Math.cos(rot)).toFixed(2)
  ])
  const first = out[0] as [number, number]
  return `M${first[0]} ${first[1]}${out.slice(1).map((p) => `L${p[0]} ${p[1]}`).join('')}z`
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function wave(phase: number, speed: number, offset: number): number {
  return Math.sin((phase * speed + offset) * Math.PI * 2)
}

function xf(
  px: number, py: number, rot: number,
  tx: number, ty: number,
  sx: number, sy: number,
  skx: number
): string {
  return `translate(${(px + tx).toFixed(2)} ${(py + ty).toFixed(2)}) rotate(${rot.toFixed(2)}) `
    + `${skx ? `skewX(${skx.toFixed(2)}) ` : ''}scale(${sx.toFixed(3)} ${sy.toFixed(3)}) `
    + `translate(${(-px).toFixed(2)} ${(-py).toFixed(2)})`
}

export function bazaarEyePose(phase: number, seed: number): BazaarEyePose {
  const p = (phase + seed * 0.07) % 1
  let lookX = 0
  let lookY = 0
  let blink = 0
  if (p >= 0.12 && p < 0.30) {
    const u = easeInOut((p - 0.12) / 0.18)
    lookX = lerp(0, 0.7, u)
    lookY = lerp(0, -0.12, u)
  } else if (p >= 0.30 && p < 0.40) {
    lookX = 0.7
    lookY = -0.12
  } else if (p >= 0.40 && p < 0.48) {
    lookX = 0.7
    lookY = -0.12
    const b = (p - 0.40) / 0.08
    blink = b < 0.4 ? easeInOut(b / 0.4) : (b < 0.6 ? 1 : easeInOut(1 - (b - 0.6) / 0.4))
  } else if (p >= 0.48 && p < 0.66) {
    const u = easeInOut((p - 0.48) / 0.18)
    lookX = lerp(0.7, -0.7, u)
    lookY = lerp(-0.12, 0.1, u)
  } else if (p >= 0.66 && p < 0.76) {
    lookX = -0.7
    lookY = 0.1
  } else if (p >= 0.76 && p < 0.84) {
    lookX = -0.7
    lookY = 0.1
    const b = (p - 0.76) / 0.08
    blink = b < 0.4 ? easeInOut(b / 0.4) : (b < 0.6 ? 1 : easeInOut(1 - (b - 0.6) / 0.4))
  } else if (p >= 0.84) {
    const u = easeInOut((p - 0.84) / 0.16)
    lookX = lerp(-0.7, 0, u)
    lookY = lerp(0.1, 0, u)
  }
  return { lookX, lookY, blink }
}

export function bazaarTraitPose(phase: number): BazaarTraitPose {
  const group: BazaarTraitRolePose = { rot: 0, tx: 0, ty: 0, sx: 1, sy: 1, skx: 0 }
  const local: Record<string, BazaarTraitRolePose> = {}
  const L = (
    role: string,
    rot = 0, tx = 0, ty = 0,
    sx = 1, sy = 1, skx = 0
  ): void => {
    local[role] = { rot, tx, ty, sx, sy, skx }
  }
  const w = (spd: number, off = 0): number => wave(phase, spd, off)
  L('tail', 12 * w(1.3, 0), 2.5 * w(1.3, 0.15), 2 * w(1.3, 0.1), 1, 1, 6 * w(1.3, 0.1))
  L('earL', 10 * w(1.9, 0))
  L('earR', -10 * w(1.9, 0.16))
  return { group, local }
}

function restEyes(eyeL: SVGPathElement, eyeR: SVGPathElement): void {
  const e0 = BAZAAR_MONKEY_EYES[0]
  const e1 = BAZAAR_MONKEY_EYES[1]
  eyeL.setAttribute('d', capsulePath(e0[0], e0[1], e0[2], e0[3], e0[4]))
  eyeR.setAttribute('d', capsulePath(e1[0], e1[1], e1[2], e1[3], e1[4]))
}

/** 把某一相位的姿态写到头像 SVG：只动 `g.part` 的 transform 与两眼路径。 */
export function applyBazaarTraitPose(
  svg: SVGSVGElement,
  phase: number,
  reduced: boolean,
  seed: number
): void {
  const eyeL = svg.querySelector<SVGPathElement>('.eye-l')
  const eyeR = svg.querySelector<SVGPathElement>('.eye-r')
  if (eyeL === null || eyeR === null) return
  const parts = Array.from(svg.querySelectorAll<SVGGElement>('g.part'))
  if (reduced) {
    for (const g of parts) g.setAttribute('transform', '')
    restEyes(eyeL, eyeR)
    return
  }
  const { local } = bazaarTraitPose(phase)
  for (const g of parts) {
    const role = g.dataset.role ?? ''
    const loc = local[role]
    if (loc === undefined) {
      g.setAttribute('transform', '')
      continue
    }
    const px = Number(g.dataset.px ?? '0')
    const py = Number(g.dataset.py ?? '0')
    g.setAttribute(
      'transform',
      xf(px, py, loc.rot, loc.tx, loc.ty, loc.sx, loc.sy, loc.skx)
    )
  }
  const ep = bazaarEyePose(phase, seed)
  const dx = ep.lookX * 4
  const dy = ep.lookY * 2.2
  const blinkScale = lerp(1, 0.08, ep.blink)
  const e0 = BAZAAR_MONKEY_EYES[0]
  const e1 = BAZAAR_MONKEY_EYES[1]
  const h0 = Math.max(1.5, e0[3] * blinkScale)
  const h1 = Math.max(1.5, e1[3] * blinkScale)
  const wBoost = ep.blink > 0.5 ? lerp(1, 1.15, (ep.blink - 0.5) * 2) : 1
  let nL = 1
  let nR = 1
  if (ep.lookX > 0.05) {
    nL = lerp(1, 0.45, Math.abs(ep.lookX))
    nR = lerp(1, 0.92, Math.abs(ep.lookX))
  } else if (ep.lookX < -0.05) {
    nR = lerp(1, 0.45, Math.abs(ep.lookX))
    nL = lerp(1, 0.92, Math.abs(ep.lookX))
  }
  eyeL.setAttribute(
    'd',
    capsulePath(e0[0] + dx, e0[1] + dy + ep.blink * 0.5, Math.max(1.8, e0[2] * nL * wBoost), h0, e0[4] * (1 - ep.blink * 0.7))
  )
  eyeR.setAttribute(
    'd',
    capsulePath(e1[0] + dx, e1[1] + dy + ep.blink * 0.5, Math.max(1.8, e1[2] * nR * wBoost), h1, e1[4] * (1 - ep.blink * 0.7))
  )
}

/** 两只头像的起始相位错开量（与设计脚本一致）。 */
export function bazaarTraitStagger(slot: number, seed = BAZAAR_TRAIT_SEED): number {
  return ((seed * 137 + slot * 420) % 1400)
}

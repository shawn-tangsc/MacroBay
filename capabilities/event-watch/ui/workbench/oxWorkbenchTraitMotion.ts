/**
 * 丑牛小弟头像的特征动画（原稿 `#trait-motion` 的 ox 段；周期 5000ms、seed 2）。
 * 只做牛的动作：整头轻点、左右角摆动、眼睛视线与眨眼（胶囊形眼孔由参数现算）。
 * 减少动效或页面不可见时由调用方停掉 rAF 并回到静止姿态。
 */
export const OX_WORKBENCH_TRAIT_PERIOD_MS = 5000
export const OX_WORKBENCH_TRAIT_SEED = 2
export const OX_WORKBENCH_EYES = [
  [34.0, 52.0, 7.8, 18.5, -10.0],
  [52.0, 50.0, 7.2, 17.1, -12.0]
] as const

type Pose = Readonly<{ rot: number; tx: number; ty: number; sx: number; sy: number; skx: number }>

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

const easeInOut = (t: number): number => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
const wave = (phase: number, speed: number, offset: number): number => Math.sin((phase * speed + offset) * Math.PI * 2)

function xf(px: number, py: number, rot: number, tx: number, ty: number, sx: number, sy: number, skx: number): string {
  return `translate(${(px + tx).toFixed(2)} ${(py + ty).toFixed(2)}) rotate(${rot.toFixed(2)}) `
    + `${skx ? `skewX(${skx.toFixed(2)}) ` : ''}scale(${sx.toFixed(3)} ${sy.toFixed(3)}) `
    + `translate(${(-px).toFixed(2)} ${(-py).toFixed(2)})`
}

function eyePose(phase: number, seed: number): Readonly<{ lookX: number; lookY: number; blink: number }> {
  const p = (phase + seed * 0.07) % 1
  let lookX = 0
  let lookY = 0
  let blink = 0
  if (p >= 0.12 && p < 0.30) { const u = easeInOut((p - 0.12) / 0.18); lookX = lerp(0, 0.7, u); lookY = lerp(0, -0.12, u) }
  else if (p >= 0.30 && p < 0.40) { lookX = 0.7; lookY = -0.12 }
  else if (p >= 0.40 && p < 0.48) { lookX = 0.7; lookY = -0.12; const b = (p - 0.40) / 0.08; blink = b < 0.4 ? easeInOut(b / 0.4) : (b < 0.6 ? 1 : easeInOut(1 - (b - 0.6) / 0.4)) }
  else if (p >= 0.48 && p < 0.66) { const u = easeInOut((p - 0.48) / 0.18); lookX = lerp(0.7, -0.7, u); lookY = lerp(-0.12, 0.1, u) }
  else if (p >= 0.66 && p < 0.76) { lookX = -0.7; lookY = 0.1 }
  else if (p >= 0.76 && p < 0.84) { lookX = -0.7; lookY = 0.1; const b = (p - 0.76) / 0.08; blink = b < 0.4 ? easeInOut(b / 0.4) : (b < 0.6 ? 1 : easeInOut(1 - (b - 0.6) / 0.4)) }
  else if (p >= 0.84) { const u = easeInOut((p - 0.84) / 0.16); lookX = lerp(-0.7, 0, u); lookY = lerp(0.1, 0, u) }
  return { lookX, lookY, blink }
}

function oxPose(phase: number): Readonly<{ group: Pose; local: Readonly<Record<string, Pose>> }> {
  const nod = 5 * wave(phase, 0.65, 0)
  const sway = 6 * wave(phase, 0.85, 0.05)
  const zero: Pose = { rot: 0, tx: 0, ty: 0, sx: 1, sy: 1, skx: 0 }
  const pose = (rot = 0, tx = 0, ty = 0, sx = 1, sy = 1, skx = 0): Pose => ({ rot, tx, ty, sx, sy, skx })
  return {
    group: pose(nod, 0, 1.5 * Math.max(0, nod)),
    local: { hornL: pose(sway), hornR: pose(-sway * 0.9) }
  }
}

const zeroPose: Pose = { rot: 0, tx: 0, ty: 0, sx: 1, sy: 1, skx: 0 }

export function applyOxWorkbenchTraitPose(svg: SVGSVGElement, phase: number, still: boolean, seed = OX_WORKBENCH_TRAIT_SEED): void {
  const parts = Array.from(svg.querySelectorAll<SVGGElement>('g.part'))
  if (still) {
    parts.forEach((g) => g.setAttribute('transform', ''))
  } else {
    const { group, local } = oxPose(phase)
    parts.forEach((g) => {
      const role = g.dataset.role ?? ''
      const hasGroup = g.dataset.gpx != null
      const loc = local[role]
      let tr = ''
      if (hasGroup) {
        const gpx = Number(g.dataset.gpx ?? '50')
        const gpy = Number(g.dataset.gpy ?? '52')
        tr += xf(gpx, gpy, group.rot, group.tx, group.ty, group.sx, group.sy, group.skx)
      }
      if (loc !== undefined) {
        const lpx = g.dataset.lpx != null ? Number(g.dataset.lpx) : Number(g.dataset.px ?? '0')
        const lpy = g.dataset.lpy != null ? Number(g.dataset.lpy) : Number(g.dataset.py ?? '0')
        tr += (tr ? ' ' : '') + xf(lpx, lpy, loc.rot, loc.tx, loc.ty, loc.sx, loc.sy, loc.skx)
      } else if (!hasGroup) {
        tr = ''
      }
      if (!hasGroup && loc !== undefined) {
        const px = Number(g.dataset.px ?? '0')
        const py = Number(g.dataset.py ?? '0')
        tr = xf(px, py, loc.rot, loc.tx, loc.ty, loc.sx, loc.sy, loc.skx)
      }
      g.setAttribute('transform', tr)
    })
  }
  const eyeL = svg.querySelector('.eye-l')
  const eyeR = svg.querySelector('.eye-r')
  const [e0, e1] = OX_WORKBENCH_EYES
  const ep = still ? { lookX: 0, lookY: 0, blink: 0 } : eyePose(phase, seed)
  const dx = ep.lookX * 4
  const dy = ep.lookY * 2.2
  const blinkScale = lerp(1, 0.08, ep.blink)
  const h0 = Math.max(1.5, e0[3] * blinkScale)
  const h1 = Math.max(1.5, e1[3] * blinkScale)
  const wBoost = ep.blink > 0.5 ? lerp(1, 1.15, (ep.blink - 0.5) * 2) : 1
  let nL = 1
  let nR = 1
  if (ep.lookX > 0.05) { nL = lerp(1, 0.45, Math.abs(ep.lookX)); nR = lerp(1, 0.92, Math.abs(ep.lookX)) }
  else if (ep.lookX < -0.05) { nR = lerp(1, 0.45, Math.abs(ep.lookX)); nL = lerp(1, 0.92, Math.abs(ep.lookX)) }
  eyeL?.setAttribute('d', capsulePath(e0[0] + dx, e0[1] + dy + ep.blink * 0.5, Math.max(1.8, e0[2] * nL * wBoost), h0, e0[4] * (1 - ep.blink * 0.7)))
  eyeR?.setAttribute('d', capsulePath(e1[0] + dx, e1[1] + dy + ep.blink * 0.5, Math.max(1.8, e1[2] * nR * wBoost), h1, e1[4] * (1 - ep.blink * 0.7)))
  if (still) {
    // zeroPose kept for symmetry with other readers of this module
    void zeroPose
  }
}

import type { ReactElement } from 'react'

import './vectorAvatar.css'

/**
 * 矢量头像：一条可见轮廓 + 明暗/装饰层 + **挖孔的眼睛**。
 *
 * 形状（`shape`）是**数据**，不是这个组件的一部分：产品把 12 只（或任何一个形象）的形状对象交进来，
 * 平台只负责按 token 上色、按档定尺寸、按档挂动效。所以这里一个动物名、一个产品路径都没有。
 *
 * 四条写进类型与结构、不靠评审：
 * - `size` 与 `motion` 是**闭集**：22 / 48 / 96，idle / hover / fresh / working。别的值编译不过。
 * - 颜色只走 token：`ink` 是 token 名（例如 `accent`），渲染成 `color: var(--<ink>)`，
 *   可见 path 一律 `currentColor`，明暗层用**透明度**而不是新造色档。
 * - 眼睛是**挖空**（`mask` 内白底 + 黑色孔），不是实心黑点：挖空才让底色透出来，
 *   实心点会在深色底上变成两颗看不见的尘埃。
 * - 组件零状态：`motion` 与 `ariaLabelKey` 都由调用方给，组件不读数据、不猜「该不该动」。
 */

/** 三档，仅此三档：卡头徽记 / 折叠头像 / 详情大图。 */
export const VECTOR_AVATAR_SIZES = [22, 48, 96] as const
export type VectorAvatarSize = (typeof VECTOR_AVATAR_SIZES)[number]

/** 四档，仅此四档。缺省 `idle`。 */
export const VECTOR_AVATAR_MOTIONS = ['idle', 'hover', 'fresh', 'working'] as const
export type VectorAvatarMotion = (typeof VECTOR_AVATAR_MOTIONS)[number]

/** 装饰块：`shade` 压暗、`light` 提亮、`decal` 直接用当前色。 */
export type VectorAvatarPaint = Readonly<{
  d: string
  fill: 'shade' | 'light' | 'decal'
  opacity: number
}>

/**
 * 一只形象的全部几何。
 *
 * `eyes` 每项是 `[cx, cy, w, h, tiltDeg]`——一个可旋转的**胶囊孔**（宽 w、高 h）。
 * `dots` 是额外的圆孔（例如耳内的洞），`[cx, cy, diameter]`；不给就没有。
 */
export type VectorAvatarShape = Readonly<{
  body: string
  shade?: string
  light?: string
  paints?: readonly VectorAvatarPaint[]
  eyes: readonly [number, number, number, number, number][]
  dots?: readonly [number, number, number][]
}>

export type VectorAvatarProps = {
  /** 形状对象：换一个 shape 就是换一个形象。 */
  shape: VectorAvatarShape
  /** 颜色 token 名（`accent`、`text`、`muted`…），**不收 `#rrggbb`**。 */
  ink: string
  size: VectorAvatarSize
  /** 四档之一；缺省 `idle`。由调用方按真实状态给，组件不自己判断。 */
  motion?: VectorAvatarMotion
  /** 读屏名的 i18n 键（必填）：头像不是装饰，读者要能知道它是谁。 */
  ariaLabelKey: string
  /** 文案解析入口，由调用方注入。 */
  resolveText: (key: string) => string
  /** 调用点自己的类名，合并到根节点。 */
  className?: string
}

/**
 * 胶囊孔：两端各半圆、中间一段直边，与交付的 `capsulePath` 同一套几何
 * （13 个点描半圆、两段拼成整圈）。用它而不是 `<ellipse>`：小尺寸下圆角的曲率与交付一致，
 * 换成椭圆会在 22px 上把眼球拉成枣核。
 */
export function capsuleHolePath(cx: number, cy: number, w: number, h: number, tilt: number): string {
  const halfWidth = w / 2
  const straight = Math.max(0, h - w)
  const points: [number, number][] = []
  for (let index = 0; index < 13; index += 1) {
    const angle = Math.PI + index * (Math.PI / 12)
    points.push([halfWidth * Math.cos(angle), -straight / 2 + halfWidth * Math.sin(angle)])
  }
  for (let index = 0; index < 13; index += 1) {
    const angle = index * (Math.PI / 12)
    points.push([halfWidth * Math.cos(angle), straight / 2 + halfWidth * Math.sin(angle)])
  }
  const rotation = (tilt * Math.PI) / 180
  const rounded = points.map(([x, y]) => [
    +(cx + x * Math.cos(rotation) - y * Math.sin(rotation)).toFixed(1),
    +(cy + x * Math.sin(rotation) + y * Math.cos(rotation)).toFixed(1)
  ])
  return `M${rounded[0]![0]} ${rounded[0]![1]}${rounded.slice(1).map((p) => `L${p[0]} ${p[1]}`).join('')}z`
}

/**
 * 每个实例一个 mask id：同一个 id 出现在两处时，浏览器会把两处的孔合并成一个，眼睛就错位。
 * 用递增序号而不是 `useId`，是为了让服务端渲染与测试里的输出也一样（不需要 React 的 id 算法）。
 */
let avatarSequence = 0

export function VectorAvatar({
  shape, ink, size, motion = 'idle', ariaLabelKey, resolveText, className
}: VectorAvatarProps): ReactElement {
  const maskId = `vector-avatar-mask-${(avatarSequence += 1)}`
  return (
    <svg
      aria-label={resolveText(ariaLabelKey)}
      className={className === undefined ? 'vector-avatar' : `vector-avatar ${className}`}
      data-motion={motion}
      data-size={size}
      height={size}
      role="img"
      style={{ color: `var(--${ink})` }}
      viewBox="0 0 100 100"
      width={size}>
      <defs>
        {/* 挖空：白底（保留）＋ 黑色孔（去掉）。眼睛是孔，不是画上去的点。 */}
        <mask height="100" id={maskId} maskUnits="userSpaceOnUse" width="100" x="0" y="0">
          <rect fill="#fff" height="100" width="100" />
          {shape.eyes.map(([cx, cy, w, h, tilt], index) => (
            <path d={capsuleHolePath(cx, cy, w, h, tilt)} fill="#000" key={`eye-${index}`} />
          ))}
          {(shape.dots ?? []).map(([cx, cy, diameter], index) => (
            <circle cx={cx} cy={cy} fill="#000" key={`dot-${index}`} r={diameter / 2} />
          ))}
        </mask>
      </defs>
      <g mask={`url(#${maskId})`}>
        <path d={shape.body} fill="currentColor" strokeWidth="0" />
        {shape.shade === undefined ? null : (
          <path d={shape.shade} fill="currentColor" fillOpacity="0.22" strokeWidth="0" style={{ mixBlendMode: 'multiply' }} />
        )}
        {shape.light === undefined ? null : (
          <path d={shape.light} fill="currentColor" fillOpacity="0.42" strokeWidth="0" style={{ mixBlendMode: 'screen' }} />
        )}
        {(shape.paints ?? []).map((paint, index) => (
          <path
            d={paint.d}
            fill="currentColor"
            fillOpacity={paint.opacity}
            key={`paint-${index}`}
            strokeWidth="0"
            style={paint.fill === 'shade' ? { mixBlendMode: 'multiply' } : paint.fill === 'light' ? { mixBlendMode: 'screen' } : undefined}
          />
        ))}
      </g>
    </svg>
  )
}

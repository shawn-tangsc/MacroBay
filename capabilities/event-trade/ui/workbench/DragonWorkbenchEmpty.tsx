import type { ReactElement } from 'react'

import './dragonWorkbench.empty.css'

/**
 * 辰龙工作台空状态：与丑牛「未来 24 小时发布队列」同一个形——
 * 24 刻度细线圆环（虚线轨道 + 顶部起点 + 空时间轴）在上，一句空态文案居中在下。
 */
export function DragonWorkbenchEmpty({ message, className }: Readonly<{ message: string; className?: string }>): ReactElement {
  const ticks = []
  for (let i = 0; i < 24; i += 1) {
    const angle = (i / 24) * Math.PI * 2 - Math.PI / 2
    const major = i % 6 === 0
    const r1 = major ? 38 : 40.5
    const r2 = 44
    ticks.push(
      <line
        key={i}
        className={major ? 'dw-empty-tick major' : 'dw-empty-tick'}
        x1={(60 + r1 * Math.cos(angle)).toFixed(2)}
        y1={(60 + r1 * Math.sin(angle)).toFixed(2)}
        x2={(60 + r2 * Math.cos(angle)).toFixed(2)}
        y2={(60 + r2 * Math.sin(angle)).toFixed(2)}
      />
    )
  }
  return (
    <div className={`dw-empty${className === undefined ? '' : ` ${className}`}`} role="status">
      <svg className="dw-empty-ring" viewBox="0 0 120 120" aria-hidden="true" focusable="false">
        <circle className="dw-empty-glow" cx="60" cy="60" r="50" />
        <circle className="dw-empty-outer" cx="60" cy="60" r="50" />
        <circle className="dw-empty-track" cx="60" cy="60" r="46" />
        <g>{ticks}</g>
        <circle className="dw-empty-inner" cx="60" cy="60" r="31" />
        <circle className="dw-empty-start" cx="60" cy="14" r="2.4" />
        <line className="dw-empty-axis" x1="44" y1="60" x2="76" y2="60" />
        <circle className="dw-empty-end" cx="44" cy="60" r="2" />
        <circle className="dw-empty-end" cx="76" cy="60" r="2" />
      </svg>
      <div className="dw-empty-msg">{message}</div>
    </div>
  )
}

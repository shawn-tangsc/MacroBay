import { useEffect, useRef, type ReactElement } from 'react'

/**
 * 舞台粒子网（v2 app.js 1:1）：16 节点、距离 < 110px 连线、半径 1.6、DPR ≤ 2。
 * 颜色从本屏作用域 token 读取；空闲 / 减少动效时只画一帧，不启动 rAF；卸载时清 rAF 与 resize 监听。
 */
type NetNode = { x: number; y: number; vx: number; vy: number }

const NODE_COUNT = 16
const LINK_DISTANCE = 110
const NODE_RADIUS = 1.6

type CanvasHost = Readonly<{
  devicePixelRatio?: number
  addEventListener: (type: string, listener: () => void) => void
  removeEventListener: (type: string, listener: () => void) => void
}>

function canvasHost(): CanvasHost {
  return globalThis as unknown as CanvasHost
}

export function StageCanvas(props: Readonly<{ animate: boolean; reducedMotion: boolean }>): ReactElement {
  const { animate, reducedMotion } = props
  const ref = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const canvas = ref.current
    if (canvas === null) return undefined
    const ctx = canvas.getContext('2d')
    if (ctx === null) return undefined
    const parent = canvas.parentElement
    if (parent === null) return undefined
    const host = canvasHost()
    const dpr = Math.min(host.devicePixelRatio || 1, 2)
    const nodes: NetNode[] = Array.from({ length: NODE_COUNT }, () => ({
      x: Math.random(), y: Math.random(),
      vx: (Math.random() - 0.5) * 0.0004,
      vy: (Math.random() - 0.5) * 0.0004
    }))
    let disposed = false
    let frameId: number | undefined

    const resize = (): void => {
      const rect = parent.getBoundingClientRect()
      canvas.width = Math.floor(rect.width * dpr)
      canvas.height = Math.floor(rect.height * dpr)
      canvas.style.width = `${rect.width}px`
      canvas.style.height = `${rect.height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    const draw = (advance: boolean): void => {
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (w <= 0 || h <= 0) return
      const style = getComputedStyle(canvas)
      const lineRgb = style.getPropertyValue('--bz-net-line-rgb').trim()
      const cyanRgb = style.getPropertyValue('--bz-net-cyan-rgb').trim()
      const vioRgb = style.getPropertyValue('--bz-net-vio-rgb').trim()
      if (lineRgb === '' || cyanRgb === '' || vioRgb === '') return
      ctx.clearRect(0, 0, w, h)
      if (advance) {
        for (const node of nodes) {
          node.x += node.vx
          node.y += node.vy
          if (node.x < 0 || node.x > 1) node.vx *= -1
          if (node.y < 0 || node.y > 1) node.vy *= -1
        }
      }
      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
          const a = nodes[i] as NetNode
          const b = nodes[j] as NetNode
          const d = Math.hypot((a.x - b.x) * w, (a.y - b.y) * h)
          if (d < LINK_DISTANCE) {
            ctx.strokeStyle = `rgba(${lineRgb},${0.16 * (1 - d / LINK_DISTANCE)})`
            ctx.beginPath()
            ctx.moveTo(a.x * w, a.y * h)
            ctx.lineTo(b.x * w, b.y * h)
            ctx.stroke()
          }
        }
      }
      nodes.forEach((node, index) => {
        ctx.fillStyle = index % 4 === 0 ? `rgba(${cyanRgb},.7)` : `rgba(${vioRgb},.55)`
        ctx.beginPath()
        ctx.arc(node.x * w, node.y * h, NODE_RADIUS, 0, Math.PI * 2)
        ctx.fill()
      })
    }

    const frame = (): void => {
      if (disposed) return
      draw(true)
      frameId = requestAnimationFrame(frame)
    }

    const onResize = (): void => {
      resize()
      if (reducedMotion || !animate || typeof requestAnimationFrame !== 'function') draw(false)
    }

    resize()
    host.addEventListener('resize', onResize)
    if (reducedMotion || !animate || typeof requestAnimationFrame !== 'function') {
      draw(false)
    } else {
      frameId = requestAnimationFrame(frame)
    }
    return () => {
      disposed = true
      host.removeEventListener('resize', onResize)
      if (frameId !== undefined && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frameId)
    }
  }, [animate, reducedMotion])

  return <canvas className="stage-canvas" ref={ref} aria-hidden="true" />
}

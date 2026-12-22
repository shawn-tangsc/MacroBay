/**
 * 首页舞台的节点层：把快照里的角色建成真实的 DOM 节点（头像 + 名字 + 状态标签 + 序号 + 频道标签）。
 *
 * 名字、头像、序号、频道一律来自快照；状态词来自壳的文案表（`text.status` 的唯一映射）。
 * 引擎只改位置与 `data-status`，不重写文字内容。
 */
import type { HomeNodeLike, HomeNodeMetrics } from './homeLayout'
import type { ResolvedHomeRole as HomeRole, ResolvedRoleStatus as HomeRoleStatus } from './homeScreenText'

export type SceneNode = HomeNodeLike & { role: HomeRole; element: HTMLElement; tag: HTMLElement }

/** 节点能否打开能力落点（隐藏页或 surface 抽屉）由页面容器决定；查不到落点就返回 false，节点保持普通 div。 */
export type SceneNodeAction = Readonly<{
  canOpen: (role: HomeRole) => boolean
  open: (role: HomeRole, trigger?: HTMLElement | null) => void
  /** 节点的可访问名（例如「打开：{name}」）。 */
  label: (name: string) => string
}>

export type SceneNodes = Readonly<{
  states: SceneNode[]
  byId: (id: string | undefined) => SceneNode | undefined
  measure: (node: HomeNodeLike) => HomeNodeMetrics
  statusLabel: (status: HomeRoleStatus) => string
}>

export function createSceneNodes(
  layer: HTMLElement,
  roles: readonly HomeRole[],
  statusText: Record<HomeRoleStatus, string>,
  action?: SceneNodeAction
): SceneNodes {
  const states = roles.map<SceneNode>((role, slot) => {
    // 可点的能力节点必须是真实 button（可聚焦、有可访问名）；没有落点的节点保持普通 div，不假点击。
    let element: HTMLElement
    if (action !== undefined && action.canOpen(role)) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'mbh-node mbh-node--clickable'
      button.setAttribute('aria-label', action.label(role.name))
      button.addEventListener('click', () => action.open(role, button))
      element = button
    } else {
      element = document.createElement('div')
      element.className = 'mbh-node'
    }
    element.dataset.slot = String(slot)
    element.dataset.kind = role.kind
    element.dataset.status = role.status
    // 稳定标记：壳从能力隐藏页返回首页时凭它把焦点落回对应角色节点（不依赖可见文字/图标）。
    element.dataset.homeRole = role.id
    element.style.left = '0px'
    element.style.top = '0px'

    const orb = document.createElement('div')
    orb.className = 'mbh-orb'
    const halo = document.createElement('div')
    halo.className = 'mbh-halo'
    orb.appendChild(halo)
    if (role.ordinal !== undefined) {
      const num = document.createElement('span')
      num.className = 'mbh-num'
      num.textContent = role.ordinal
      orb.appendChild(num)
    }
    if (role.avatarUrl !== undefined) {
      const image = document.createElement('img')
      image.src = role.avatarUrl
      image.alt = role.name
      image.draggable = false
      orb.appendChild(image)
    } else {
      // 缺头像 URL：退化色环 + 首字（保留占位尺寸，节点不自塌）。
      const fallback = document.createElement('div')
      fallback.className = 'mbh-orb-fallback'
      fallback.textContent = role.name.slice(0, 1)
      orb.appendChild(fallback)
    }
    element.appendChild(orb)

    const label = document.createElement('div')
    label.className = 'mbh-lbl'
    const name = document.createElement('div')
    name.className = 'mbh-name'
    name.textContent = role.name
    const tag = document.createElement('div')
    tag.className = 'mbh-tag'
    tag.textContent = statusText[role.status]
    label.appendChild(name)
    label.appendChild(tag)
    if (role.channels !== undefined && role.channels.length > 0) {
      const channels = document.createElement('div')
      channels.className = 'mbh-channels'
      for (const channel of role.channels) {
        const span = document.createElement('span')
        span.textContent = channel
        channels.appendChild(span)
      }
      label.appendChild(channels)
    }
    element.appendChild(label)
    layer.appendChild(element)
    return { slot, kind: role.kind, x: 0, y: 0, role, element, tag }
  })

  const map = new Map<string, SceneNode>(states.map((state) => [state.role.id, state]))

  return Object.freeze({
    states,
    byId: (id: string | undefined) => (id === undefined ? undefined : map.get(id)),
    measure: (node: HomeNodeLike) => {
      const state = states.find((entry) => entry.slot === node.slot)
      const image = state?.element.querySelector('img')
      const label = state?.element.querySelector<HTMLElement>('.mbh-lbl')
      return {
        imgSize: image?.offsetWidth ?? 78,
        labelHeight: label?.offsetHeight ?? 34,
        labelWidth: label?.offsetWidth ?? 44
      }
    },
    statusLabel: (status: HomeRoleStatus) => statusText[status]
  })
}

/** 状态变化只改这两处：`data-status`（样式）与标签文字（读者）。 */
export function setSceneNodeStatus(node: SceneNode | undefined, status: HomeRoleStatus, label: string): void {
  if (node === undefined) return
  if (node.role.status === 'offline') return
  node.role = { ...node.role, status }
  node.element.dataset.status = status
  node.tag.textContent = label
}

/** 把这一帧的坐标写到 DOM 上。 */
export function applySceneNodePositions(states: readonly SceneNode[]): void {
  for (const node of states) {
    node.element.style.left = `${node.x}px`
    node.element.style.top = `${node.y}px`
  }
}

[English](./drawer.md) | [中文](./drawer.zh-CN.md) | [← 文档](../README.md)

# 抽屉

盖在页面上的侧面板一律渲染 `@platform/ui/components/drawer` 的 `Drawer`。不要直接 import antd
`Drawer`，也不要自己写宽度。

组件包的是 antd `Drawer`——焦点陷阱、滚动锁、portal、遮罩、Esc 与焦点回位都是它的能力，我们不重写；
我们只收紧 16 个调用点各自长出来的三件事：宽度、头部、关闭键。

关闭抽屉可能丢掉读者输入时，关闭行为是一张矩阵而不是一句话：见[关闭一个装着未保存输入的容器](unsaved-changes.zh-CN.md)。

## 组件

| 导出 | 用途 |
| --- | --- |
| `Drawer` | 一只抽屉：四档、两种模式、三个槽。 |
| `DRAWER_SIZES` | 闭集：`['narrow', 'large', 'wide', 'full']`。 |
| `DrawerSize` | `'narrow' \| 'large' \| 'wide' \| 'full'`。 |
| `DrawerMode` | `'modal' \| 'inline'`。 |
| `DrawerSide` | `'left' \| 'right'`：几何轴，**两种模式**都能用（默认 `right`）。 |
| `DRAWER_CLOSE_KEY` | `ui.drawer.close`：关闭键的平台读屏名。 |

```tsx
import { Drawer } from '@platform/ui/components/drawer'
```

源码：`platform/ui/components/drawer/`。规格图：
`docs-private/05-desktop/ui-audit/prototypes/2026-11-02-drawer-four-sizes.html`。

### props

| 字段 | 类型 | 必填 | 含义 |
| --- | --- | --- | --- |
| `open` | `boolean` | 是 | 是否显示。 |
| `onClose` | `() => void` | 是 | 遮罩点击、Esc（仅 modal）与关闭键共用。 |
| `size` | `DrawerSize` | 是 | `narrow` 420、`large` 640、`wide` 860、`full` 1280。不给默认值：每次调用回答一次。 |
| `mode` | `'modal' \| 'inline'` | **是** | `modal` 有遮罩、锁焦点、Esc 关；`inline` 在页面流内。必填：给默认值会让挂在它上面的另一根轴被静默丢掉。 |
| `side` | `'left' \| 'right'` | 否，默认 `right` | 抽屉贴哪一边。**两种模式都能用**：它只改几何，遮罩、焦点、Esc 与容器仍归 `mode`。 |
| `header` | `'titled' \| 'none'` | 否，默认 `titled` | 有标题栏，或整块不要。 |
| `titleKey` | `string` | `header="titled"` 时 | 标题，**收键**。 |
| `titleParams` | `Readonly<Record<string, string>>` | 否 | 填标题模板 `{name}` 的值，**只收已经格式化好的字符串**（`3`、`10–2`）。 |
| `ariaLabelKey` | `string` | `header="none"` 时 | 无头抽屉仍然需要的读屏名。 |
| `titleExtra` | `ReactNode` | 否 | 标题旁的徽标或动作，不是自定义标题栏的入口。 |
| `footer` | `ReactNode` | 否 | 底部动作区。**不传就整行不渲染。** |
| `contentPadding` | `'default' \| 'flush'` | 否，默认 `default` | 全出血内容用 `flush`。 |
| `children` | `ReactNode` | 是 | 正文。 |
| `className` | `string` | 否 | 只做定位，不许用它带宽度或布局。 |
| `bodyClassName` | `string` | 否 | 正文节点上的挂载点类名，透传 antd 的 `classNames.body`。要在正文上挂 `container-type` 时用它，别挂 `.ant-drawer-body`。**只收类名，不收样式。** |
| `resolveText` | `(key: string) => string` | 是 | 调用方的文案解析，只用于 `titleKey`。 |

宽度是组件内的 `min(<档位>px, 94vw)`。没有 `width`、`style`、`styles`、`mask`、`closable`、
`placement`、`getContainer`——这些正是同一只抽屉长出十二种宽度的来源。

### 四档

| `size` | 像素 | 用途 |
| --- | --- | --- |
| `narrow` | 420 | 设置面板、单列表单 |
| `large` | 640 | 两列详情、检查器 |
| `wide` | 860 | Agent 配置、看板面板 |
| `full` | 1280 | 最宽的沉浸面板 |

### 透传清单

**只透传改变「内容何时存在」的属性**；改变外观的，一律进规格，不逐条穿透，否则这个包装组件会一直变大。

| 属性 | 为什么需要它 |
| --- | --- |
| `destroyOnHidden` | 有的抽屉里放着详情与筛选状态，关闭后不能留。默认不传，antd 自己的默认生效——不额外加任何隐式行为。 |

`afterOpenChange` **有意不提供**：没有消费者，而且它回答的不是生命周期问题——内容存不存在与它无关。

`push` 是唯一一个在这条规矩之外的属性，因为它不描述**本层**长什么样，而是描述**本层被上面那只嵌套抽屉推开多远**。
它读的是**被推的那一层**（父层）自己的值，所以 `push={false}` 要写在**外层**；写在内层只决定内层将来被它自己的子抽屉推多远，对父层零作用。antd 默认 180px。

## 组件自己保证的几条

- **关闭键归组件。** 它渲染 `IconButton` + `ui.drawer.close`，句子取自组件自己的文案表
  （`drawerText.ts`），**不经过**你的 `resolveText`。这是有意的：解析器遇到未知键可能返回空串，
  而空串会让这个按钮没有名字。标题仍然走你的解析器。
- **遮罩与焦点锁定归 `modal`。** 浮层压暗页面、锁焦点、Esc 由 antd 处理；一个布尔参数都不收。遮罩的**颜色**不是每只抽屉自己定的：它读共享的 `--scrim`，主题把同一个 rgba 交给 antd 的 `colorBgMask`——antd 自己画的遮罩和自绘层上的遮罩是**一个值**（`tokens.test.ts` 有棘轮）。
- **`inline` 不进焦点这套。** 打开时**不移动焦点**（读者正在页面上操作，把他拽进面板就是丢位置）、**不锁焦点**、**没有遮罩**；打开期间在文档层听 Esc，焦点在页面别处也能关；关闭后焦点留在原处。这几条按模式写死，同样不开参数。它**也不输出 `aria-modal`**：没有遮罩、不压暗页面，对读屏说「其余内容不可用」就是假的（浮层那一档仍是 `aria-modal="true"`）。
- **不传页脚就不渲染页脚行**，不是留一个空壳占位。
- **头部只有两档。** `header="none"` 仍然必须给 `ariaLabelKey`：没有名字的对话框，读屏只会念「对话框」。
- **正文类名只是挂载点，不是第二套内距。** `bodyClassName` 只给正文节点起个名字，让调用方把
  `container-type` 挂在我们自己的类上，而不是 `.ant-drawer-body`。平台样式里对它**不写任何声明**：
  内距仍归 `--default` / `--flush` 两条规则，滚动容器仍是 antd 的 body。给它写样式就等于允许调用方
  改正文内距——「正文内距」的第二个来源就是这么长出来的。

## 怎么验用了它的页面

1. **宽度**：DevTools 里内容容器的宽度等于该档位的像素，且不是你传进去的值；窄窗口下封顶 `94vw`。
2. **关闭**：右上角关闭键 Tab 可达，念出来是「关闭抽屉」/`Close drawer`，不是键名、也不是空。
3. **模式**：`modal` 会压暗页面、锁焦点、Esc 可关；`inline` 没有遮罩、**打开不动焦点**、焦点在页面别处按 Esc 也能关、关掉后焦点还在原处。面板 DOM 上的 `aria-modal` 也是分档的：`inline` **没有这个属性**，`modal` 为 `"true"`。
4. **页脚**：不传页脚的抽屉底部没有空条。

## 产品自绘的抽屉壳不是这个组件

情报模块用的是 `MiSideDrawer`
（`products/market-intelligence/desktop/pages/intelligence/MiSideDrawer.tsx`），一个自绘壳；它的两档与平台这两档
**不是一一对应**：

- **`inline`**（盖住自己那个容器一半的详情抽屉）：**有遮罩**。读 `var(--scrim)`，点遮罩关闭，打开期间
  容器里其余内容 `inert`。**不带 `aria-modal`**：遮罩只盖容器，容器外的外壳导航照旧可点；而且面板的
  `role="complementary"` 本就不是这个属性的合法宿主。划界由 `inert` 表达。
  关闭时**先撤这块 `inert`、再把焦点还给触发元素**——触发元素通常就在那棵被 `inert` 的子树里，
  focus 落在 `inert` 子树里是空操作，焦点就是这么掉回 `body` 的。
- **`overlay`**（从另一只抽屉里打开的叠层）：**没有遮罩**，也不带 `aria-modal`。这是**说定的例外**，
  不是漏做：下面那层是读者刚打开的那只抽屉，再压一次暗像换了一页。

不要在没有推翻这条裁定的前提下「统一」两档；也不要把上面的平台 `inline` 当成同一件事——它参与页面
布局、不盖任何东西，所以没有遮罩。

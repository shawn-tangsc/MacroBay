[English](./card-status-light.md) | [中文](./card-status-light.zh-CN.md) | [← 文档](../README.md)

# 卡片状态灯

卡片标题行末尾那颗 8px 的灯渲染 `@platform/ui/components/card-status-light` 的 `CardStatusLight`。
各卡不要自己画。

它**不是** `StatusPill`：药丸是「一行状态字 + 辅助圆点」，灯是卡头里的一颗小灯，没有字、不占一行。

## API

| 属性 | 类型 | 为什么 |
| --- | --- | --- |
| `tone` | `'ok' \| 'warn' \| 'bad' \| 'muted'` | 这张卡**现在**的状态：正常 / 旧数据或降级 / 读失败 / 未接未启用。第五个值编译不过。 |
| `ariaLabelKey` | `string`，可选 | 状态词的**覆盖**键。不传就由组件按平台表自己命名。 |
| `resolveText` | `(key: string) => string`，可选 | 覆盖键的解析入口。不传就用平台的解析。 |
| `className` | `string`，可选 | **合并**到根节点（组件自己的两个类保留）。只用于调用点给间距。 |

根节点带 `data-card-status-light="<tone>"`（另保留 `data-tone`）。调用点用它当挂点：
`.卡名行 [data-card-status-light] { margin-left: 6px }`。**位置与间距归调用点——组件不自带 margin。**

**文案由组件自己解析**：状态词（`ui.cardStatus.<tone>`）与悬停/聚焦那一行说明（`ui.cardStatus.hint.*`）
都来自组件自己的表，中英各一份，语言读壳层——所以调用点一行就够：`<CardStatusLight tone={tone} />`。
把这件事推给调用方，等于让每个产品为同样四个状态再写四个同义词。

## 组件不做什么

- **不负责排布**：它只给一个 `inline-flex; flex: none` 的盒子；调用点把它放在卡名行最后
  （卡名 → ⓘ 4px → 灯 6px）。
- **不持有状态**：`tone` 由调用方按卡的真实状态算，组件不读数据、也不记住上一次。

## 类名归属

`card-status-light*` 属于这个组件，只在 `cardStatusLight.css` 声明。

## 尺寸

直径 8px，外圈 1px 半透明描边用 `box-shadow` 画（用 border 会在 `border-box` 下把 8px 吃到 6px），
总占地 10px。

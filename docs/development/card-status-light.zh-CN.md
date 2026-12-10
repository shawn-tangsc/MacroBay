[English](./card-status-light.md) | [中文](./card-status-light.zh-CN.md) | [← 文档](../README.md)

# 卡片状态灯

卡片标题行里那颗 8px 的灯渲染 `@platform/ui/components/card-status-light` 的 `CardStatusLight`。
各卡不要自己画。

它**不是** `StatusPill`：药丸是「一行状态字 + 辅助圆点」，灯是卡头里的一颗小灯，没有字、不占一行。

## API

| 属性 | 类型 | 为什么 |
| --- | --- | --- |
| `tone` | `'ok' \| 'warn' \| 'bad' \| 'muted'` | 这张卡**现在**的状态：正常 / 旧数据或降级 / 读失败 / 未启用。第五个值编译不过。 |
| `ariaLabelKey` | `string`，可选 | 状态词的**覆盖**键。不传就由组件按平台表自己命名。 |
| `resolveText` | `(key: string) => string`，可选 | 覆盖键的解析入口。不传就用平台的解析。 |
| `className` | `string`，可选 | **合并**到根节点（组件自己的两个类保留）。只用于调用点给间距。 |

根节点带 `data-card-status-light="<tone>"`（另保留 `data-tone`）。调用点用它当挂点：
`.卡名行 [data-card-status-light] { margin-left: 6px }`。**位置与间距归调用点——组件不自带 margin。**

**文案由组件自己解析**：状态词（`ui.cardStatus.<tone>`）与悬停/聚焦那一行说明（`ui.cardStatus.hint.*`）
都来自组件自己的表，中英各一份，语言读壳层——所以调用点一行就够：`<CardStatusLight tone={tone} />`。
把这件事推给调用方，等于让每个产品为同样四个状态再写四个同义词。

## 组件不做什么

- **不负责排布**：它只给一个 `inline-flex; flex: none` 的盒子；放在卡头哪个位置由调用点决定。
- **不持有状态**：`tone` 由调用方按卡的真实状态算，组件不读数据、也不记住上一次。

## 怎么画出来

**一颗发光球**，结构照用户 2026-12-09 的第三份参考（`glow_orb.html`，已按 12.27px 调好）1:1：

- **球体**：两层径向渐变——`ellipse 120% 110% at 34% 26%`（透亮核 → 亮部 18% → 洗色 38% → 64% 透明）
  叠在 `circle at 50% 48%`（中间色 → 主体 42% → 边缘 78% → deep 100%）上。
- **没有**镜面高光块、小反光点、底部亮斑（参考里这三件是 `display: none`），球边也不加描边。
- **外圈光晕**：`::before` `inset: -62%`，0/26/46/62/74% 五段淡出（66/34/12/3/0）。
- **呼吸**：只动 `::before` 的 opacity / scale（0.5↔1、1↔1.02、3.2s alternate），球体不动。
- **红档波纹**：12 → 约 18px，1.8s，与呼吸错 0.4s 相位；`prefers-reduced-motion` 不呼吸、不波纹。

**颜色全部来自灯专用 token**：`platform/ui/tokens/tokens.css` 里两套 `--csl-tone-<tone>-*`
（core / hi / wash / mid / body / edge / deep / glow，四档 × 八段）。深色那套就是参考文件的霓虹值，
浅色那套是同一色相压深的一组（白底上白化色阶只有约 1.4:1）。组件里不再从 `--success` 之类的
语义色推导——只有这一套来源，删干净了。

实测（1x，真 token + 本组件样式，140×140）：深色主体/边缘 6.6–14.2:1、浅色主体/边缘 4.6–6.6:1；
球的透亮核是浅色（深色卡面上 10:1 以上，浅色卡面上接近 1:1，属参考本身的取法）。

## 类名归属

`card-status-light*` 属于这个组件，只在 `cardStatusLight.css` 声明。

## 尺寸

直径 **12px**（2026-12-09 前是 8px + 1px 描边，共 10px）。外圈光与波纹都画在盒子外面，不占布局。
参考是 184px 的球：缩到 12px 后七段渐变只有 6px 半径可用，参考里 1% 的 2px 亮边在 12px 上占直径 8%
——比例是等比的，球面感比参考弱是尺寸决定的，不是比例抄错。

import { dialNeedleRotationDeg, dialValueAngleDeg } from '../../../../contracts/cockpitDialScale'
import { fearGreedDialGeometry, fearGreedDialScale } from './fearGreedDialScale'

import arcUrl from './assets/fear-greed-arc.png'
import knobUrl from './assets/fear-greed-knob.png'
import needleUrl from './assets/fear-greed-needle.png'

/**
 * 恐惧贪婪仪表：金属拟物弧 + 位图针 + 中央旋钮（用户 2026-12-08）。
 *
 * 三条约束，每条都对着一个会被踩的坑：
 * 三张素材都在本卡自己的 `assets/` 下：弧、旋钮、指针。**不许跨 feature 借**——
 * 驾驶舱那套目录今天被删过一次，借它的文件等于让这张卡跟着红屏（用户连看两次）。
 *
 * - **切图只当底**：弧上的 `FEAR`／`GOD` 刻字已在入库前压掉（那是生成时的错字），
 *   成品里不许出现任何英文档位词——档位与分数走 i18n（`bucketLabels`），组件不写死文案。
 * - **角度只从 `dialNeedleRotationDeg` 来**：标定值写在 `fearGreedDialScale`，这里不自己算一遍，
 *   否则「针在极恐」与「数字写 6」会不同源。
 * - **`score === undefined` 时只画弧**：读不到／未启用／加载中都不画针、不画旋钮、不印分数——
 *   针指向一个不存在的分数，比不画更糟。四态由宿主 `SentimentGauge` 决定，这里只认「有没有分」。
 *
 * **不铺底色**（用户 2026-12-08 真机指出「图片不是透明的吗？怎么还有个底色」）：三张切图
 * 四角与盘心 alpha=0，方块是样式画的。深色主题下卡片本身就是深底，金属弧直接落上去；
 * 浅色主题若显脏，只调刻度与弧的亮度（`cryptoDashboard.css` 里那组 light 规则），
 * **不许加回底块**——那是用户已经看到并否掉的东西。
 */
export function FearGreedDial({ score, bucketLabel, bucket }: Readonly<{
  score: number | undefined
  /** 档位词（已 i18n）；读不到时传 undefined，与分数一起不渲染。 */
  bucketLabel?: string
  /** 五档语义色靠这个属性驱动（CSS 里 `[data-gauge-bucket-text=…]`），不许丢。 */
  bucket?: string
}>): React.ReactElement {
  const g = fearGreedDialGeometry
  const needleBox = g.needleCanvas * (g.needleLength / g.needleOpaqueHeight)
  const rotation = score === undefined ? undefined : dialNeedleRotationDeg(fearGreedDialScale, score)
  return <div className="mi-defensive-premium__dial" data-chart="gauge" data-dial-art>
    <img className="mi-defensive-premium__dial-arc" src={arcUrl} alt="" aria-hidden="true"
      style={{ width: `${g.arcWidth}px`, height: `${g.arcHeight}px`, top: `${g.arcTop}px` }} />
    {/* 扫描层在刻度**下面**（用户 2026-12-08「底下有扫描的感觉」）：一圈锥形光慢转，
        靠 plus-lighter 提亮经过的刻度，而不是蒙一层灰。纯 CSS，无 JS 定时器。 */}
    <span className="mi-defensive-premium__dial-sweep" data-dial-sweep aria-hidden="true" />
    <TickRing />
    {rotation === undefined ? null : <>
      <img className="mi-defensive-premium__dial-needle" src={needleUrl} alt="" aria-hidden="true"
        data-dial-needle={rotation}
        style={{
          width: `${needleBox}px`,
          height: `${needleBox}px`,
          left: `${g.centerX - needleBox * (g.needleAxisX / g.needleCanvas)}px`,
          top: `${g.centerY - needleBox * (g.needleRootY / g.needleCanvas)}px`,
          transform: `rotate(${rotation}deg)`
        }} />
      <img className="mi-defensive-premium__dial-knob" src={knobUrl} alt="" aria-hidden="true"
        style={{
          width: `${g.knobSize}px`,
          height: `${g.knobSize}px`,
          left: `${g.centerX - g.knobSize / 2}px`,
          top: `${g.centerY - g.knobSize / 2}px`
        }} />
      {/* 分数与档位词是一组：数字在上、词紧贴其下一行、整体居中（用户 2026-12-08）。
          位置用 `bottom` 顶住图位底边，随图位高度自适应，不写死一个 top。 */}
      <span className="mi-defensive-premium__dial-reading" data-dial-reading>
        <span className="mi-defensive-premium__dial-score" data-dial-score>{score}</span>
        {bucketLabel === undefined ? null
          : <span className="mi-defensive-premium__dial-bucket" data-gauge-reading
            data-gauge-bucket-text={bucket}
            aria-label={`${score} ${bucketLabel}`}>{bucketLabel}</span>}
      </span>
    </>}
  </div>
}

/**
 * 表盘内的刻度环（用户 2026-12-08，参照图那圈带光的青刻度）。
 *
 * - **纯 SVG，不贴图**；角度全部来自 `dialValueAngleDeg(fearGreedDialScale, …)`——
 *   与指针同一个函数、同一份标定，改量程或改起止角只改那一处。
 * - 0–100 每 5 一条次刻度（21 条），每 25 一条主刻度（5 条，更长更亮）；
 *   内圈另有一圈**断续光环**（9 条，比外圈稀疏），照参照图那种断开的光。
 * - **装饰**：整环 `aria-hidden`，读屏念的是分数与档位词。
 * - 读不到数据时这一环照画（表盘本身还在），指针与分数才收起来。
 */
function TickRing(): React.ReactElement {
  const g = fearGreedDialGeometry
  const cx = g.centerX
  const cy = g.centerY
  /** 极坐标 → 图位坐标；SVG 角 0° = 三点钟、顺时针为正，所以 cos 给 x、sin 给 y。 */
  const point = (value: number, radius: number): readonly [number, number] => {
    const radians = (dialValueAngleDeg(fearGreedDialScale, value) * Math.PI) / 180
    return [cx + radius * Math.cos(radians), cy + radius * Math.sin(radians)]
  }
  const tickValues = Array.from({ length: 21 }, (_, index) => index * 5)
  const majorValues = [0, 25, 50, 75, 100]
  // 内圈光环：每 12.5 一格共 9 条，刻意比外圈稀，免得铺成一整圈亮线。
  const innerValues = Array.from({ length: 9 }, (_, index) => index * 12.5)
  const labelled = [0, 50, 100]
  return <svg className="mi-defensive-premium__dial-ticks" viewBox={`0 0 ${g.arcWidth} ${g.chartHeight}`}
    aria-hidden="true" focusable="false">
    {innerValues.map((value) => {
      const [x1, y1] = point(value, g.innerTickInner)
      const [x2, y2] = point(value, g.innerTickOuter)
      return <line key={`inner-${value}`} className="mi-defensive-premium__dial-tick mi-defensive-premium__dial-tick--inner" x1={x1} y1={y1} x2={x2} y2={y2} />
    })}
    {tickValues.map((value) => {
      const major = majorValues.includes(value)
      const [x1, y1] = point(value, major ? g.majorTickInner : g.minorTickInner)
      const [x2, y2] = point(value, g.minorTickOuter)
      return <line key={`tick-${value}`}
        className={`mi-defensive-premium__dial-tick${major ? ' mi-defensive-premium__dial-tick--major' : ' mi-defensive-premium__dial-tick--minor'}`}
        data-dial-tick={major ? 'major' : 'minor'} x1={x1} y1={y1} x2={x2} y2={y2} />
    })}
    {labelled.map((value) => {
      const [x, y] = point(value, g.tickLabelRadius)
      return <text key={`label-${value}`} className="mi-defensive-premium__dial-tick-value"
        data-dial-tick-value={value} x={x} y={y} textAnchor="middle" dominantBaseline="middle">{value}</text>
    })}
  </svg>
}

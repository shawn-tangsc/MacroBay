# macro-research（辰龙 · 宏观研究所）

宏观研究能力包：宏观序列的解析与口径、宏观指标适配配置、取数目标解析、源健康与宏观影响规则，
以及辰龙（`zodiac-dragon`）的角色声明与技能（随整包搬迁进入）。

## 管什么 / 不管什么

- **管**：宏观域解析器（BEA、BLS、FRED、Treasury）、`macroMetricAdapterConfig`、
  `resolveMacroMetricFetchTargets`、`macroSourceHealth`、`macroImpactRules` 等 `data-sources`
  误放或暂留的宏观域文件（G11-3 搬入）；搬入后由本包直出。
- **不管**：站点目录、凭据、限额与源级健康底座（`capabilities/data-sources`，且底座不许反向 import
  本包）；判读层 `evaluateMacroRules` 的 canonical 仍在 `@capabilities/intelligence`（本包入口目前
  只是转出，不复制第二份）；产品页面挂载、看板布局、产品文案表、IPC/装配与角色名册（C3 前仍在产品）；
  其它能力包的域。

## 入口与现状

- 唯一公开入口：`index.ts`（主进程/服务）。
- 当前为 **G11-1 阶段 1 的过渡态**：目录已建，`index.ts` 仍转发 `capabilities/data-sources` 的旧实现，
  行为零变化。转出的分组：
  - 4 个宏观 parser：`parseBeaEconomicSeriesPayload`、`parseBlsEconomicSeriesPayload`、
    `parseFredRatesLiquidityPayload` / `readFredObservations`、`parseTreasuryFiscalDataPayload` /
    `readTreasuryTgaCloses`；
  - `resolveMacroMetricFetchTargets` / `resolveMacroProbeTarget`；
  - `macroMetricAdapterConfig` 形状与判断（`isMacroRequestMode`、`isMacroSourceAdapterConfig` 等）；
  - `macroSourceHealth`（新鲜度/发布节奏/静默判断）；
  - `evaluateMacroRules`（暂从 `@capabilities/intelligence` 转出）。
- 当前尚无 `capability.manifest.ts`、`agents/`、`skills/`、`ui/`，包内除本 README 与 `index.ts` 外暂无
  已迁入文件。
- 顶层 `settings/` 归**本包全部设置界面**（按 §3.4.4）：核心指标屏（指标×源/频率/去数据源入口）＋policy-path 利率格与行情卡美债格源项配置；只在渲染层用，公开组件经 `ui/index.ts` 转出；随 `ui/` 与源项迁入一并建。

## 待搬

4 个宏观 parser、`macroMetricAdapterConfig`、`resolveMacroMetricFetchTargets`、`macroSourceHealth`、
`macroImpactRules`（G11-3 搬入后改为本包直出，并删 data-sources 旧实现与 G11-3 临时桥）；
`capability.manifest.ts` 与辰龙 lead agent 随整包补。

维护者：殿开发。

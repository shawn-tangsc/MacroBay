# briefing（卯兔 · 日报社）

每日简报（日报）能力的归宿：日报的版次内容、AI 开关与设置、六行读数与结论的组织、生成与发布链路，
以及卯兔（`zodiac-rabbit`）的角色声明与技能。

## 管什么 / 不管什么

- **管**：日报域本体与它的契约/形状——日报 AI 设置（编辑开关、联网搜索授权、默认值与补丁归一化）、
  版次生成、六行读数与结论、日报相关编排与输出形状（随整包搬迁逐批进入）。
- **不管**：源站目录、凭据、限额、源健康（`capabilities/data-sources`）；模型运行时、定时调度与通知
  基础设施（`platform`）；产品页面挂载、看板布局、产品文案表、IPC/装配与角色名册（C3 前仍在产品）；
  其它能力包的域。

## 入口与现状

- 唯一公开入口：`index.ts`（主进程/服务）。当前只转出 `schema/dailyBriefingAiSettings.ts` 的
  `DailyBriefingAiSettings` / `DailyBriefingAiSettingsPatch` 类型，以及
  `applyDailyBriefingAiSettingsPatch`、`createDefaultDailyBriefingAiSettings`、
  `dailyBriefingAiSettingsPolicy`、`normalizeDailyBriefingAiSettings`。
- **已搬**：`schema/dailyBriefingAiSettings.ts`（日报 AI 开关形状与纯函数）。
- **尚未建**：`capability.manifest.ts`、`agents/`（卯兔 lead）、`skills/`、`ui/`。
- 顶层 `settings/` 归**本包全部设置界面**（按 §3.4.4）：日报设置——期次（增删改）、生成设置、AI 设置（编辑开关/联网搜索）；只在渲染层用，公开组件经 `ui/index.ts` 转出；日报整包批次（S8）建。

## 待搬

日报生成、六行读数与结论、日报领域编排/发布与海报相关实现、其余 `schema/` 与 `contracts/`，连同
`capability.manifest.ts`（含 agents/cards/entrypoints/texts）一起在后续日报整包批次迁入；迁移前
公开入口保持转发/最小导出，行为零变化。

维护者：殿开发。

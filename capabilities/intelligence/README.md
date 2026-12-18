# intelligence（申猴 · 情报黑市）

状态（2026-12-19，I1 已落）：

- `capability.manifest.ts`：已声明（id `intelligence`、名 情报黑市 / Intelligence、`dependsOn` 空——采集底座不是能力 id）。
- `agents/roles.ts`：申猴（lead）+ 青尾 · 取数、墨尾 · 提炼两只小弟；写校验名册仍读产品 `contracts/agentRoles.ts`（双轨，C3 才切），漂移由产品侧 `intelligencePackageManifest.test.ts` 钉住。
- `skills/news-sentiment-analysis`：已随包（搬入时内容原样）。
- `index.ts`：本包唯一公开入口。**当前仍转发 `capabilities/data-sources` 里的旧实现**——S2 搬文件后在同一窗口改成直出，符号名不变，产品侧只需换 specifier。

待搬（S2，等 S1 `3dd180b52` 之后的窗口）：`impactRules/`、`sourceClassifiers/`、`resolveCluster` / `titleSimilarity`、评分与聚类评估（`sentimentScoring`、`buildSentimentSignals`、`buildAssessmentFromImpacts`、`symbolExposureMatcher`）、五个判读产物 schema（按符号切）、`intelligenceItemLabels`、`store/intelligencePipelineStateStorage`。

`cards` / `entrypoints` / `texts` 等域文件落位后再补声明并升 `version`——此刻写它们就指向不存在的包内文件，校验会红。

临时件到期：无（本包暂无转发壳；产品侧转发壳的到期行在 S2 那笔提交说明里写）。

维护者：殿开发。

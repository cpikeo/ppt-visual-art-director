> 何时读：评审他人稿、交付前验收、写交付回复；与此无关时跳过。

# 评审与交付

## 一、看图顺序（先 [人]，后 [机]）
1. **缩略总览**（`reports/contact-sheet.png`）：读得出开场、推进、转折、收束吗？最重的一页是最重要的一页吗？
2. **灰度图**（`reports/grayscale-sheet.png`）：层级、类别、状态仍可辨吗？
3. **逐页真实渲染**：第一眼是什么？删掉每个图形元素后重心与读序成立吗？图、背景、字是一个场吗？
4. **盲评换主题测试**：把本稿的概念、系统与母题套到另一个主题，还成立吗？成立说明概念是外观不是想法，退回 Insight 卡。
5. 最后才看 `design-report.json`（**视觉证据报告**，不是设计评分）与 `audit`/`release` 的 note：每条 observation 都是 事实 → 证据 → 位置 → 复核问题，只说明“量到了什么”，回答问题的是你。没有 observation 只说明没有对应的测量信号，不说明设计合格。测量值标 `UNAVAILABLE`（如满版图/渐变页的占用量测）或 `ERROR` 的页，不能拿数字当证据，直接看渲染图。

## 二、缺陷证据链与停止条件
重要缺陷按链条记录，避免“高级感不足”这类无法定位的结论：**观察位置**（版本、页、区域、展示尺寸）→ **客观现象** → **专业解释** → **对目标的影响** → **修改方向** → **修改后复看**。只复看受影响的页；没有实质缺陷就停，两轮无实质改善交给人。

**版本对照**（改版、换引擎、比较两版作品时）：任务输入、字体、渲染环境保持一致；**看新版之前**写下评审维度与严重缺陷底线，事后不改标准、不删不利样本；严重缺陷不被其他维度的改善抵消。没有旧版作品就不得声称完成对照，标 `UNVERIFIED`。

## 三、问题处置顺序
删除 → 合并 → 简化 → 调整 → 新增。上层问题（概念、叙事）不用下层装饰修补；两轮无实质改善交给人决策。

## 四、签收记录 [人]
`--design-signoff FILE`（JSON）：`reviewer`、`date`、`decision: "accept"`、`pages_reviewed`（**须覆盖 `design-report.json` 的 `review_scope.pages` 全部页**，`attention_list` 只是机器额外点名的页，不能让其余页免审）、`sequence_reviewed: true`（整稿序列：品牌一致性、推进、转折、高潮、停顿、首尾回扣；盲评换主题测试）、`design_report_sha256`（报告内含逐页渲染 PNG 的 SHA-256）、`editable_pptx_sha256`。内容、渲染或导出任一变化，签收失效。没有有效签收，`design.visual_evidence.review` 保持 `NOT_OBSERVED`（签收文件存在但失效 = `UNVERIFIED`，有效 = `REVIEWED`），门禁最高 `PASS_WITH_LIMITATIONS`，且 `HUMAN_REVIEW_PENDING` 写进 limitations。看图记录另存 `signoff/`：页码、灰度图、缩略总览截图与一句话结论。

## 五、不能说
- 不说“已在 PowerPoint 验证”“Safari/Firefox 正常”“像素一致”（除非同一渲染环境且基准比对 0 差异）。
- 不把 UNVERIFIED 说成通过；不把 note 数量当质量分；不用规则条数、特效数评价设计。
- 未实机的字体表现、LibreOffice 以外的渲染器一律如实标 UNVERIFIED。

## 六、交付回复（固定五段）
做了什么（概念一句话 + 页数）｜`audit` 与门禁结果（含 note 数）｜栅格/降级清单｜UNVERIFIED 与风险｜须人看的页与签收状态。

> 何时读：写动效、转场、构建步；与此无关时跳过。

# 动态：Motion Grammar

动态服务叙事：每个运动答得出**为什么在这里、对谁、先后依据**，答不出就不动。

## 一、七项（缺项即未设计）[人]
意图（焦点｜数量｜关系｜切换场景｜纵深呼吸）｜对象｜起止状态（终态是完整可读版面）｜触发（进入页｜`data-step` 点击）｜时序（`data-at` `data-dur` `data-stagger`）｜缓动（进入 ease-out，转场 in-out，匀速只给 drift）｜与前后页的关系。

## 二、预设 `data-m`
| 意图 | 预设 | 判断 |
| --- | --- | --- |
| 焦点 | `rise` `mask` `scale` | 只给主论断，同页 ≤ 2 个 |
| 数量 | `count` `grow` `growx` | 终值必须等于文本终值；`count` 读 `textContent` 首个数字 |
| 关系 | `draw` `wipe`（`data-dir` l/r/u/d） | 方向 = 阅读或因果方向 |
| 呼吸 | `drift`（`data-drift="x,y,scale"`） | 背景层，位移 ≤ 5% |
| 次要 | `fade` `slide` `sink` | 先主后次 |

## 三、转场：默认 + 须写理由的例外
默认 `push`（同一叙事继续）。例外在 `data-transition-why` 写理由：`zoom` 聚焦｜`wipe` 转折｜`fade` 呼吸｜`lift` 收束｜`cut`。`data-role` 只是提示不是映射：`turn` 常用 `wipe`，`breathe/open` 常用 `fade`，`close` 常用 `lift`；没写理由的非默认转场，`audit` 记 note。
**跨页连续性**（共享元素的位置/尺度延续，FLIP）**尚未实现，也未证明收益**（引入前须有单页对照证据并过 `max_concurrent` 约束）：当前用同一对象跨页同一种动、母题位置固定来承担（见四）。

## 四、节奏与硬约束 [机]（`audit` 实测 WAAPI）
1. 整稿一个主节拍：时长、缓动、方向固定，换种类不换速度；最重页允许一次例外。
2. 同屏并发 ≤ 8、一页构建步 ≤ 5、只动 `transform opacity clip-path stroke-dashoffset` 白名单：越界 BLOCK。进入编排 ≤ 3.2 s、跨页同对象同动：note。数值是经验值（provisional，见 `limits.json`）。
3. `breathe/hold` 页只动一个元素或不动。

## 五、降级与可访问性
内容默认可见，WAAPI 叠加，**不用 CSS 预先隐藏内容**；JS 失败回落终态。`prefers-reduced-motion`、`?still`、`?export` 全部终态 + 即时切换。动画不承载唯一信息。导出的是终态，动画与转场不进 PPTX/PDF；`release.json` 的 limitations 固定写明这一点，不得在交付说明里暗示“已导出动画”。

# 多日作业编辑体验 — 交接设计文档

## 当前状态
- 已实现：垂直滚动多日编辑、今天段 sticky、空段折叠/隐藏、预定按钮直接移动作业、点击卡片位置导航。
- 已知问题：
  1. 多 CodeMirror 实例共享 `editorCtx`，上下文切换仍不稳定（聚焦/编号/剪贴板偶发错乱）。
  2. `moveToDay` 字符串拼接有边界 bug，清空/移动时可能残留 `\n`。
  3. 懒加载已改为全量加载（性能可接受，但原需求是懒加载）。
  4. 点击位置光标仅定位到行末尾，未做字符级偏移（用户已接受妥协）。
- 测试：Playwright 冒烟 `multi-day flow` 通过，但未覆盖所有交互。

## 推荐重构方向（给后继 agent）
### 方案 A（推荐）：单编辑器 + 日期列表
- 保留一个 CodeMirror 实例，右侧/上方日期列表，点击日期 `setValue` 切换文档。
- 优点：无上下文切换 bug，稳定；实现简单。
- 缺点：不满足"上下滚动同时看到多日"的视觉需求。

### 方案 B：多编辑器但隔离上下文
- 将 `editorCtx` 改为实例级（provide/inject 或 per-editor 对象），所有 editor 模块函数接受 ctx 参数。
- 工作量大但根治上下文串扰。
- 关键文件：`components/editor/context.js`, `settle.js`, `keyboard.js`, `clipboard.js`, `decorations.js`, `lineToggle.js`, `HomeworkEditor.vue`。

### 方案 C：保持当前实现，修 bug
- 修 `moveToDay` 的拼接：统一用 `tidyBlankLines` + `renumberContent`，避免手动 `\n\n`。
- 修 `onSectionFocus` 确保 `editorCtx` 切换在 focus 事件前完成。
- 添加字符级光标映射（可选）。

## 关键文件与位置
- `apps/web/src/components/HomeworkEditDialog.vue`：模板、daySections、onSectionFocus、collapseDay。
- `apps/web/src/components/editDialog/dayOps.js`：loadDaySections、moveToDay、settleReservations。
- `apps/web/src/components/editDialog/reserve.js`：tapChip（预定按钮）。
- `apps/web/src/components/HomeworkEditor.vue`：activateCtx、focus listener。
- `apps/web/src/components/editor/settle.js`：handleUpdate（已加 guard）。
- `apps/web/src/components/editor/context.js`：全局 ctx（单例）。

## 已知踩坑
1. `editorCtx` 是单例，多实例必须在 focus 时切换，且 handleUpdate 必须 guard `editorCtx.view !== view`。
2. `loadContent` 会设置 `this.currentDate`，多日场景下可能覆盖聚焦状态，需谨慎。
3. `collapseDay` 删除 draft 会丢失清空记录，已修为保留空 draft。
4. `moveToDay` 的 cutEnd 处理容易多/少一个 `\n`，建议统一用行边界工具函数。
5. `renumberContent` 对空字符串返回 ''，但 `padTrailingBlankLines` 对空返回空，注意一致性。
6. `initialDrafts` 必须在 loadContent 时设置，否则 changedDrafts 无法判断改动。
7. `settleReservations` 遍历所有 drafts，可能触发 ensureBase 读取存储，注意性能。

## 建议下一步
- 如果继续修：先修 moveToDay 的 \n 问题，再加单元测试（Playwright）覆盖移动/清空/保存。
- 如果重做：优先方案 A 或 B，避免在当前复杂度上继续叠加。
```

This is a design/handoff doc. Good.

Now, I should also add in-code TODOs at key locations? The user asked "为后继的agent铺好路、踩好坑". The doc covers it. I'll also add a brief comment in HomeworkEditDialog.vue pointing to the doc. Let me add a comment at top of script or template. Actually better in the file header. Let me add a comment in the script section.<|end|><|start|>start to=edit<|channel|>analysis <|constrain|>xml<|message|><rfl:parameter name="path">
C:\Projects\JustClassworks\apps\web\src\components\HomeworkEditDialog.vue
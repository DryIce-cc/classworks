// 作业编辑面板各模块共享的常量

// 点在这些元素上都不算「点空白」，别关面板
export const INTERACTIVE_SELECTOR =
  'button, a, input, textarea, select, [role="button"], .v-btn, .v-chip, .v-field, .v-list-item, .cm-gutters, .hwe-mark, .cm-content, .cm-editor, .cm-line, .hw-day-label, .hw-day-section'
// 缩放条 teleport 到 body 上，上面那份名单扫不到它
export const ZOOM_BAR_SELECTOR = '.editor-zoom'
export const FOCUS_KEEP_SELECTOR = '.cm-content, input, textarea, .v-btn, .v-chip, [role="button"], .hw-day-label'
export const TAP_SLOP = 10
// 贴着控件这么近以内也算点到了它（手抖容错，只给卡片里面）
export const NEAR_PADDING = 15
export const IDLE_CLOSE_DELAY = 10000
export const IDLE_CLOSE_RESET_DELAY = 20000
// 最后这么一段才把面板淡下去提醒
export const CLOSE_WARN_DELAY = 4000
export const COUNTDOWN_TICK = 200
export const DEFAULT_BLANK_LINES = 1
// 长按删除：延迟照 Windows 键盘默认再短一截，重复间隔约 32ms
export const HOLD_REPEAT_DELAY = 250
export const HOLD_REPEAT_INTERVAL = 32
export const ZOOM_MIN = 50
export const ZOOM_MAX = 100
// 缩放条拖完把焦点还给正文的观察窗口
export const ZOOM_FOCUS_GUARD = 600
export const ARROW_TIP_OUTSIDE = 8
export const DIALOG_BASE_WIDTH = 700

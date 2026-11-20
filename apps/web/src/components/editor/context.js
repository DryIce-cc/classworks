// 编辑器各引擎模块共享的上下文；由 <homework-editor> 实例通过 createEditorCtx 创建，多实例互不干扰
import { Annotation } from '@codemirror/state'

export function createEditorCtx() {
  return {
    view: null,
    emit: null,
    // 正在编辑的那一天（YYYYMMDD），黄线判断用
    ownDate: '',
    lastEmitted: '',
    // 「刚在序号行行首按过回格」的提示记录，只记一个布尔
    headDeletePending: false,
    lastKeyWasBackspace: false,
    // 回车刚新建的空行（光标正停在上面）；在该行停留期间不推「空行会显示为分割线」提示
    justCreatedLine: -1,
    // 组字期间输入法把一次输入拆成好几笔事务，合攒起来一次性映射
    composingUpdates: [],
    composingDoc: null,
    compositionStartEmptyLine: -1,
  }
}

// 「这一笔是触发提示记录的那次回格」
export const armHeadDelete = Annotation.define()
export const adopting = Annotation.define()
export const fromOutside = Annotation.define()
// 「这一笔是贴进来的，别当敲字补号」
export const pastedFromClipboard = Annotation.define()

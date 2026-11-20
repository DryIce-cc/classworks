<template>
  <div ref="host" class="hwe-root" />
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { EditorSelection, EditorState, Prec } from '@codemirror/state'
import { EditorView, gutter, keymap } from '@codemirror/view'
import { defaultKeymap, deleteCharBackward, history, historyKeymap } from '@codemirror/commands'
import {
  LINE_REFUSED,
  lineMetaOf,
  lineStateField,
  setAllLineMeta,
  bodyOffset,
  joinedValue,
  parseStorage,
} from '@/components/editor/lineState'
import { createEditorCtx, fromOutside } from '@/components/editor/context'
import { handleUpdate, flushCompositionSettle, selectionPayload } from '@/components/editor/settle'
import { createDecorationPlugin, cellFor, getOtherDayBlocks as getOtherDayBlocksOf } from '@/components/editor/decorations'
import { handleKeydown, enterAt, deleteAt } from '@/components/editor/keyboard'
import { toggleLineAt } from '@/components/editor/lineToggle'
import { clipboardFromSelection, pasteText as pasteTextOf, pasteFromClipboardEvent } from '@/components/editor/clipboard'

const props = defineProps({
  // 存储文本（含「N. 」编号、「#」标题记号）
  modelValue: { type: String, default: '' },
  // 正在编辑的是哪一天（YYYYMMDD），黄线判断用
  ownDate: { type: String, default: '' },
})
const emit = defineEmits(['update:modelValue', 'selection-change', 'coach'])

// 实例级上下文：每份编辑框一份，互不干扰（多日编辑框栈阶段依赖）
const ctx = createEditorCtx()

const host = ref(null)
let view = null

ctx.emit = emit
ctx.ownDate = props.ownDate
watch(() => props.ownDate, (value) => { ctx.ownDate = value })

onMounted(() => {
  const parsed = parseStorage(props.modelValue ?? '')
  view = new EditorView({
    state: EditorState.create({
      doc: parsed.doc,
      extensions: [
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        Prec.high(
          EditorView.domEventHandlers({
            keydown: (event, view) => handleKeydown(ctx, event, view),
            compositionend: () => {
              setTimeout(() => flushCompositionSettle(ctx), 0)
            },
            paste: (event, view) => pasteFromClipboardEvent(event, ctx),
            copy: (event, view) => clipboardFromSelection(event, view, false),
            cut: (event, view) => clipboardFromSelection(event, view, true),
          }),
        ),
        EditorView.lineWrapping,
        createDecorationPlugin(ctx),
        gutter({
          class: 'hwe-gutter',
          lineMarker: (v, block) => cellFor(ctx, v, block),
          lineMarkerChange: (update) =>
            update.selectionSet ||
            update.docChanged ||
            update.startState.field(lineStateField) !== update.state.field(lineStateField),
          domEventHandlers: {
            mousedown: (v, block) => {
              const line = v.state.doc.lineAt(block.from)
              toggleLineAt(v, line.number - 1)
              return true
            },
          },
        }),
        lineStateField,
        EditorView.updateListener.of((update) => handleUpdate(ctx, update)),
      ],
    }),
    parent: host.value,
  })
  ctx.view = view
  view.dispatch({
    effects: setAllLineMeta.of({ metas: parsed.metas }),
    annotations: fromOutside.of(true),
  })
  ctx.lastEmitted = joinedValue(view.state)
})

onBeforeUnmount(() => {
  view?.destroy()
  view = null
  ctx.view = null
})

watch(
  () => props.modelValue,
  (value) => {
    if (!view) return
    const next = value ?? ''
    if (next === joinedValue(view.state)) return
    const parsed = parseStorage(next)
    ctx.lastEmitted = next
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: parsed.doc },
      effects: setAllLineMeta.of({ metas: parsed.metas }),
      annotations: fromOutside.of(true),
    })
  },
)

// ===== 对外接口（坐标一律存储口径） =====

// preventScroll：调用方自己管滚动（比如缩放条还焦点时），别在这儿动视口
function focus(options) {
  view?.focus()
  if (!options?.preventScroll) scrollCaretIntoView()
}

function getSelection() {
  return selectionPayload(ctx)
}

function setValue(text, range) {
  if (!view) return
  const next = text ?? ''
  const parsed = parseStorage(next)
  ctx.lastEmitted = next
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: parsed.doc },
    effects: setAllLineMeta.of({ metas: parsed.metas }),
    annotations: fromOutside.of(true),
  })
  if (range && Number.isInteger(range.anchor)) {
    const end = view.state.doc.length
    const clamp = (at) => {
      const body = bodyOffset(view.state, at)
      return Math.max(0, Math.min(body, end))
    }
    view.dispatch({
      selection: EditorSelection.single(
        clamp(range.anchor),
        Number.isInteger(range.head) ? clamp(range.head) : clamp(range.anchor),
      ),
    })
  }
  emit('update:modelValue', next)
}

function setCaret(at, to = at) {
  if (!view) return
  const end = view.state.doc.length
  const clamp = (v) => Math.max(0, Math.min(bodyOffset(view.state, v), end))
  view.dispatch({ selection: EditorSelection.single(clamp(at), clamp(to)) })
}

function keyEnter() {
  if (view) enterAt(ctx, view)
}

function keyBackspace() {
  if (!view) return
  const consecutive = ctx.lastKeyWasBackspace
  ctx.lastKeyWasBackspace = true
  if (!deleteAt(ctx, view, false, consecutive)) deleteCharBackward(view)
}

function isLineRefused(index) {
  if (!view) return false
  return lineMetaOf(view.state, index) === LINE_REFUSED
}

function getCaretRect() {
  if (!view) return null
  const coords = view.coordsAtPos(view.state.selection.main.head)
  if (!coords) return null
  const contentRect = view.contentDOM.getBoundingClientRect()
  const paddingLeft = parseFloat(getComputedStyle(view.contentDOM).paddingLeft) || 0
  const gutterEl = view.scrollDOM.querySelector('.cm-gutters')
  return {
    top: coords.top,
    bottom: coords.bottom,
    textLeft: contentRect.left + paddingLeft,
    gutterLeft: gutterEl ? gutterEl.getBoundingClientRect().left : contentRect.left,
  }
}

function getLineRect(index) {
  if (!view || index < 0 || index >= view.state.doc.lines) return null
  const line = view.state.doc.line(index + 1)
  const coords = view.coordsAtPos(line.from)
  if (!coords) return null
  const contentRect = view.contentDOM.getBoundingClientRect()
  const paddingLeft = parseFloat(getComputedStyle(view.contentDOM).paddingLeft) || 0
  const gutterEl = view.scrollDOM.querySelector('.cm-gutters')
  return {
    top: coords.top,
    bottom: coords.bottom,
    textLeft: contentRect.left + paddingLeft,
    gutterLeft: gutterEl ? gutterEl.getBoundingClientRect().left : contentRect.left,
  }
}

async function pasteText(text) {
  return pasteTextOf(ctx, text)
}

function getOtherDayBlocks() {
  return getOtherDayBlocksOf(ctx)
}

function getJustCreatedLine() {
  return ctx.justCreatedLine
}

// 把光标滚动进当前视口（焦点转换到别的编辑框时触发）
function scrollCaretIntoView() {
  if (!view) return
  const pos = view.state.selection.main.head
  const coords = view.coordsAtPos(pos)
  const scroller = view.scrollDOM
  if (!coords || !scroller) return
  const top = coords.top - scroller.clientHeight / 2
  if (coords.top < top) scroller.scrollTo({ top })
}

defineExpose({
  focus,
  setValue,
  getSelection,
  setCaret,
  keyEnter,
  keyBackspace,
  isLineRefused,
  pasteText,
  getCaretRect,
  getLineRect,
  getOtherDayBlocks,
  getJustCreatedLine,
})
</script>

<style scoped src="@/components/editor/homework-editor.scss"></style>

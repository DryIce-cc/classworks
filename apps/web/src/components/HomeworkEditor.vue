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
import { editorCtx, fromOutside } from '@/components/editor/context'
import { handleUpdate, flushCompositionSettle, selectionPayload } from '@/components/editor/settle'
import { decorationPlugin, cellFor, getOtherDayBlocks } from '@/components/editor/decorations'
import { handleKeydown, enterAt, deleteAt } from '@/components/editor/keyboard'
import { toggleLineAt } from '@/components/editor/lineToggle'
import { clipboardFromSelection, pasteText, pasteFromClipboardEvent } from '@/components/editor/clipboard'

const props = defineProps({
  // 存储文本（含「N. 」编号、「#」标题记号）
  modelValue: { type: String, default: '' },
  // 正在编辑的是哪一天（YYYYMMDD），黄线判断用
  ownDate: { type: String, default: '' },
})
const emit = defineEmits(['update:modelValue', 'selection-change', 'coach'])

const host = ref(null)
let view = null

editorCtx.emit = emit
editorCtx.ownDate = props.ownDate
watch(() => props.ownDate, (value) => { editorCtx.ownDate = value })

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
            keydown: handleKeydown,
            compositionend: () => {
              setTimeout(flushCompositionSettle, 0)
            },
            paste: pasteFromClipboardEvent,
            copy: (event, view) => clipboardFromSelection(event, view, false),
            cut: (event, view) => clipboardFromSelection(event, view, true),
          }),
        ),
        EditorView.lineWrapping,
        decorationPlugin,
        gutter({
          class: 'hwe-gutter',
          lineMarker: (v, block) => cellFor(v, block),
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
        EditorView.updateListener.of(handleUpdate),
      ],
    }),
    parent: host.value,
  })
  editorCtx.view = view
  view.dispatch({
    effects: setAllLineMeta.of({ metas: parsed.metas }),
    annotations: fromOutside.of(true),
  })
  editorCtx.lastEmitted = joinedValue(view.state)
})

onBeforeUnmount(() => {
  view?.destroy()
  view = null
  editorCtx.view = null
})

watch(
  () => props.modelValue,
  (value) => {
    if (!view) return
    const next = value ?? ''
    if (next === joinedValue(view.state)) return
    const parsed = parseStorage(next)
    editorCtx.lastEmitted = next
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: parsed.doc },
      effects: setAllLineMeta.of({ metas: parsed.metas }),
      annotations: fromOutside.of(true),
    })
  },
)

// ===== 对外接口（坐标一律存储口径） =====

function focus() {
  view?.focus()
}

function getSelection() {
  return selectionPayload()
}

function setValue(text, range) {
  if (!view) return
  const next = text ?? ''
  const parsed = parseStorage(next)
  editorCtx.lastEmitted = next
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
  if (view) enterAt(view)
}

function keyBackspace() {
  if (!view) return
  const consecutive = editorCtx.lastKeyWasBackspace
  editorCtx.lastKeyWasBackspace = true
  if (!deleteAt(view, false, consecutive)) deleteCharBackward(view)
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
})
</script>

<style scoped src="@/components/editor/homework-editor.scss"></style>

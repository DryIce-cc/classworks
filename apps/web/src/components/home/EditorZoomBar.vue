<template>
  <!-- 缩放条钉在 body 上：Vuetify 浮层容器带 transform，fixed 在里面会退化 -->
  <Teleport to="body">
    <Transition name="fade">
      <!-- 焦点不许落进来：调缩放不该挪走正文光标；tabindex="-1" 从根上踢出 tab 序，
           focusin 兜底见父级 keepFocusDuringZoom -->
      <div
        v-if="visible"
        class="editor-zoom"
        @mousedown.prevent
        @touchstart.prevent
        @contextmenu.prevent
        @focusin="releaseFocus"
      >
        <span class="editor-zoom-value">编辑框缩放 {{ value }}%</span>
        <v-slider
          v-model="sliderValue"
          :min="50"
          :max="100"
          :step="10"
          density="compact"
          hide-details
          tabindex="-1"
          hide-spin-buttons
          class="editor-zoom-slider"
        />
      </div>
    </Transition>
  </Teleport>
</template>

<script>
// 缩放条只是 editorZoom 的一个遥控器：值由父级持有（应用设置里那份），
// 拖动时把新值报回去，夹范围和写设置都在父级，这里不记任何状态
export default {
  name: 'EditorZoomBar',
  props: {
    // 面板开着才摆出来
    visible: {
      type: Boolean,
      default: false,
    },
    // 当前缩放百分比
    value: {
      type: Number,
      default: 100,
    },
  },
  emits: ['update:value', 'steal-focus'],
  computed: {
    sliderValue: {
      get() {
        return this.value
      },
      set(next) {
        this.$emit('update:value', next)
      },
    },
  },
  methods: {
    // 滑块天生可聚焦，按下去会把焦点从正文挪走；焦点一进来就还给父级
    releaseFocus() {
      this.$emit('steal-focus')
    },
  },
}
</script>

<style scoped>
/* 整块钉在视口右下角（teleport 到 body），压在对话框浮层之上 */
.editor-zoom {
  position: fixed;
  /* 固定时 fixed 的包含块是视口减掉滚动条槽，100vw 含槽，差正好是槽宽 */
  right: calc(16px + (100vw - 100%));
  bottom: 16px;
  z-index: 2600;
  display: flex;
  align-items: center;
  /* 文字和滑轨贴紧 */
  gap: 8px;
  /* 定宽：百分比位数变化时滑轨不跟着伸缩 */
  width: 180px;
  box-sizing: border-box;
}

/* Vuetify 默认 0.3s 过渡会让手柄慢半拍；这里直接去掉 */
.editor-zoom-slider :deep(.v-slider-thumb) {
  transition: none;
}

/* 定宽 + 等宽数字，两位数切换时右侧滑轨不动 */
.editor-zoom-value {
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  opacity: 0.7;
  white-space: nowrap;
}

/* 露头节奏跟提示语共用同一组动画变量 */
.editor-zoom.fade-enter-active {
  transition: opacity var(--motion-slogan-in) var(--ease-standard) var(--motion-slogan-delay);
}

.editor-zoom.fade-leave-active {
  transition: opacity var(--motion-slogan-out) var(--ease-accelerate);
}

</style>

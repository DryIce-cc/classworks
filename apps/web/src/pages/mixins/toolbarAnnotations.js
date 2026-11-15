// 工具栏按钮注释层（「截图 / 查看日期 / 字体大小」标注线）
// Apple 风格：线从按钮底下拉到作业展示区，卡片靠近时隐藏
export default {
  created() {
    // 注释层的 rAF 句柄
    this._annotationsRaf = 0
  },

  updated() {
    if (this._annotationsRaf) return
    this._annotationsRaf = requestAnimationFrame(() => {
      this._annotationsRaf = 0
      this.refreshAnnotations()
    })
  },

  beforeUnmount() {
    window.removeEventListener('scroll', this.handleAnnotationsViewport)
    window.removeEventListener('resize', this.handleAnnotationsViewport)
    if (this._annotationsRaf) cancelAnimationFrame(this._annotationsRaf)
  },

  mounted() {
    window.addEventListener('scroll', this.handleAnnotationsViewport, { passive: true })
    window.addEventListener('resize', this.handleAnnotationsViewport)
  },

  methods: {
    // 注释层视口变化时的轻量刷新
    handleAnnotationsViewport() {
      if (this._annotationsRaf) return
      this._annotationsRaf = requestAnimationFrame(() => {
        this._annotationsRaf = 0
        this.refreshAnnotations()
      })
    },

    refreshAnnotations() {
      const layer = this.$refs.annotationLayer || this.$refs.annotation_layer
      if (!layer) return
      const layerRect = layer.getBoundingClientRect()
      const cards = Array.from(document.querySelectorAll('.grid-item'))
      const groups = [
        { key: 'screenshot', label: '截图', refs: ['btnScreenshot'] },
        { key: 'date', label: '查看日期', refs: ['btnDatePrev', 'btnDateNext'] },
        { key: 'font', label: '字体大小', refs: ['btnFontOut', 'btnFontIn'] },
      ]
      const geometry = []
      for (const group of groups) {
        const els = group.refs
          .map((name) => {
            const ref = this.$refs[name]
            return ref?.$el || ref
          })
          .filter(Boolean)
        if (!els.length) continue
        const firstRect = els[0].getBoundingClientRect()
        const lastRect = els[els.length - 1].getBoundingClientRect()
        const xs = [
          firstRect.left + firstRect.width / 2 - layerRect.left,
          lastRect.left + lastRect.width / 2 - layerRect.left,
        ].filter((x, index, arr) => index === 0 || Math.abs(x - arr[index - 1]) > 1)
        if (!xs.length) continue
        const buttonBottom = Math.max(firstRect.bottom, lastRect.bottom) - layerRect.top - 2
        const labelY = 12
        const mid = (xs[0] + xs[xs.length - 1]) / 2
        let lines = []
        if (xs.length === 1) {
          lines = [{ x1: xs[0], y1: buttonBottom, x2: xs[0], y2: labelY - 2 }]
        } else {
          const mergeY = buttonBottom + 10
          lines = [
            ...xs.map((x) => ({ x1: x, y1: buttonBottom, x2: x, y2: mergeY })),
            { x1: xs[0] - 0.5, y1: mergeY, x2: xs[xs.length - 1] + 0.5, y2: mergeY },
            { x1: mid, y1: mergeY, x2: mid, y2: labelY - 2 },
          ]
        }
        const labelX = mid
        // 仅当卡片与该注释在水平和垂直方向都重叠时才隐藏该注释
        const groupLeft = layerRect.left + Math.min(...xs) - 24
        const groupRight = layerRect.left + Math.max(...xs) + 24
        const visible = !cards.some((card) => {
          const rect = card.getBoundingClientRect()
          const verticalOverlap = rect.top < layerRect.bottom && rect.bottom > layerRect.top
          const horizontalOverlap = rect.right > groupLeft && rect.left < groupRight
          return verticalOverlap && horizontalOverlap
        })
        geometry.push({ key: group.key, label: group.label, lines, labelX, labelY, visible })
      }
      this.state.annotationGeometry = geometry

      // 任一注释可见时，层可见
      this.state.annotationsVisible = geometry.some((g) => g.visible)
    },
  },
}

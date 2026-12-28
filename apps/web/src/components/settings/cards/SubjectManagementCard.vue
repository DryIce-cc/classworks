<template>
  <div class="subject-settings">
    <div class="subject-settings-head">
      <v-icon class="mr-2" icon="mdi-book-multiple" />
      <span class="text-h6">科目</span>
      <v-spacer />
      <Transition name="fade">
        <v-chip v-if="hasChanges" class="mr-2" color="warning" size="small" variant="elevated">
          有未保存的更改
        </v-chip>
      </Transition>
      <v-btn
        :loading="loading"
        color="success"
        prepend-icon="mdi-content-save"
        variant="flat"
        @click="saveConfig"
      >
        保存
      </v-btn>
    </div>

    <!-- 小片不能是网格里那张卡：TransitionGroup 让位会改写它的 transform，两边抢同一行样式，卡片乱跳 -->
    <div
      v-if="draggingUid"
      ref="ghost"
      class="subject-ghost"
      :style="{ width: `${ghostWidth}px`, height: `${ghostHeight}px` }"
    >
      <v-icon class="mr-1" color="grey" size="small">mdi-drag</v-icon>
      <span class="text-truncate">{{ draggingName }}</span>
    </div>

    <!-- 观感照抄首页「点击添加作业」卡片，不带上浮；容器 position: relative 供离场卡片绝对定位 -->
    <TransitionGroup
      name="v-list"
      move-class="v-list-move"
      tag="div"
      class="subject-grid"
      @before-leave="holdLeavingBox"
    >
      <v-card
        v-for="subject in subjects"
        :key="subject.uid"
        :data-uid="subject.uid"
        border
        class="subject-card"
        :class="{ 'subject-card-hidden': subject.uid === draggingUid }"
        @pointerdown="startDrag($event, subject)"
      >
        <div class="subject-card-title">
          <v-icon class="drag-glyph" color="grey" size="small">mdi-drag</v-icon>

          <v-text-field
            v-model="subject.name"
            class="subject-name"
            density="compact"
            hide-details
            variant="plain"
            @blur="finishRename(subject)"
            @focus="beginRename(subject)"
          />

          <v-btn
            color="error"
            icon="mdi-delete"
            size="x-small"
            title="删除科目"
            variant="text"
            @click="deleteSubject(subject)"
          />
        </div>

        <div class="subject-card-body">
          <v-text-field
            v-model="extraDrafts[subject.uid]"
            append-inner-icon="mdi-plus"
            density="compact"
            hide-details
            placeholder="附加科目名称"
            variant="outlined"
            @click:append-inner="addExtraSubject(subject)"
            @keyup.enter="addExtraSubject(subject)"
          />

          <div v-if="subject.extraSubjects.length" class="d-flex flex-wrap ga-1 mt-2">
            <v-chip
              v-for="name in subject.extraSubjects"
              :key="name"
              closable
              size="x-small"
              @click:close="removeExtraSubject(subject, name)"
            >
              {{ name }}
            </v-chip>
          </div>
        </div>
      </v-card>
    </TransitionGroup>

    <div class="d-flex flex-wrap ga-2 mt-4">
      <v-btn prepend-icon="mdi-plus" variant="text" @click="openAddDialog">添加科目</v-btn>
      <v-btn prepend-icon="mdi-restore" variant="text" @click="resetDialog = true">重置为默认</v-btn>
    </div>

    <v-dialog v-model="addDialog" max-width="420">
      <v-card rounded="lg">
        <v-card-title class="text-subtitle-1">添加科目</v-card-title>
        <v-card-text>
          <v-text-field
            v-model="newSubjectName"
            autofocus
            density="comfortable"
            hide-details
            label="科目名称"
            variant="outlined"
            @keyup.enter="addSubject"
          />
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="addDialog = false">取消</v-btn>
          <v-btn color="primary" variant="tonal" @click="addSubject">添加</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="resetDialog" max-width="420">
      <v-card rounded="lg">
        <v-card-title class="text-subtitle-1">将所有科目重置为默认？</v-card-title>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="resetDialog = false">取消</v-btn>
          <v-btn color="error" variant="tonal" @click="resetToDefault">重置</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script>
import { hitTest as hitTestCell } from '@/utils/cardDrag.js'
import { holdLeavingBox } from '@/utils/domHold.js'
import { readSubjects, saveSubjects } from '@/utils/subjectStore.js'
import {
  cloneDefaultSubjects,
  nextSubjectUid,
  toStoredSubjects,
  toViewSubjects,
} from '@/utils/subjects.js'

// 按下到挪动超过这个距离才算拖动，否则当作普通点击
const DRAG_THRESHOLD = 4
// 卡片上能点的地方不从这儿起拖，否则点一下就变成拖卡片
const INTERACTIVE = 'input, textarea, button, .v-btn, .v-switch, .v-chip, .v-overlay'

export default {
  name: 'SubjectManagementCard',

  data() {
    return {
      subjects: [],
      extraDrafts: {},
      renameFrom: '',
      draggingUid: null,
      ghostWidth: 0,
      ghostHeight: 0,
      addDialog: false,
      newSubjectName: '',
      resetDialog: false,
      loading: false,
      // 未读到配置之前不算改动
      loaded: false,
      // savedSnapshot：上次落盘内容，用来比较有没有未保存更改
      savedSnapshot: '',
    }
  },

  computed: {
    draggingName() {
      return this.subjects.find((s) => s.uid === this.draggingUid)?.name || ''
    },
    hasChanges() {
      return this.loaded && this.serialize() !== this.savedSnapshot
    },
  },

  created() {
    // pointermove 每帧都读，放非响应式里避开依赖收集；只有 draggingUid 触发渲染
    this._drag = null
    this.loadConfig()
  },

  beforeUnmount() {
    this.cancelDrag()
  },

  methods: {
    async loadConfig() {
      const { subjects, status, raw } = await readSubjects()
      if (status === 'invalid') {
        console.warn('科目存档格式不对，改用默认配置:', raw)
        this.$message.warning('科目存档格式不对', '已改用默认配置')
      } else if (status !== 'ok') {
        // 没存过/读失败都按默认走
      }
      this.subjects = toViewSubjects(subjects)
      this.extraDrafts = {}
      this.renameFrom = ''
      this.savedSnapshot = this.serialize()
      this.loaded = true
    },

    // 落盘只认序列化后的字符串；uid 和 order 是内存里的东西，不能进存档
    serialize() {
      return JSON.stringify(toStoredSubjects(this.subjects))
    },
    async saveConfig() {
      for (const subject of this.subjects) this.finishRename(subject)
      const payload = this.serialize()
      if (payload === this.savedSnapshot) return
      this.loading = true
      try {
        const response = await saveSubjects(this.subjects)
        if (!response.ok) throw new Error(response.error?.message || '保存失败')
        this.savedSnapshot = payload
        this.$message.success('配置已保存')
      } catch (error) {
        console.error('保存科目配置失败:', error)
        this.$message.error('保存失败', error.message || '请稍后重试')
      } finally {
        this.loading = false
      }
    },

    openAddDialog() {
      this.newSubjectName = ''
      this.addDialog = true
    },

    addSubject() {
      const name = this.newSubjectName.trim()
      if (!name) return
      if (this.hasSubjectName(name)) {
        this.$message.warning('已有同名科目')
        return
      }
      const subject = { name, extraSubjects: [], uid: nextSubjectUid() }
      this.subjects = [...this.subjects, subject]
      this.addDialog = false
      this.newSubjectName = ''
    },

    beginRename(subject) {
      this.renameFrom = subject.name
    },

    finishRename(subject) {
      const name = subject.name.trim()
      if (name && !this.hasSubjectName(name, subject.uid)) {
        subject.name = name
        return
      }
      if (name) this.$message.warning('已有同名科目')
      subject.name = this.renameFrom
    },

    hasSubjectName(name, excludeUid) {
      return this.subjects.some(subject => subject.uid !== excludeUid && subject.name.trim() === name)
    },

    deleteSubject(subject) {
      this.subjects = this.subjects.filter((s) => s.uid !== subject.uid)
      delete this.extraDrafts[subject.uid]
    },

    resetToDefault() {
      this.resetDialog = false
      this.subjects = toViewSubjects(cloneDefaultSubjects())
      this.extraDrafts = {}
      this.renameFrom = ''
    },

    // 附加科目名去空白、挡重；空名和重复名直接忽略
    addExtraSubject(subject) {
      const name = (this.extraDrafts[subject.uid] || '').trim()
      if (!name || subject.extraSubjects.includes(name)) {
        this.extraDrafts[subject.uid] = ''
        return
      }
      subject.extraSubjects = [...subject.extraSubjects, name]
      this.extraDrafts[subject.uid] = ''
    },

    removeExtraSubject(subject, name) {
      subject.extraSubjects = subject.extraSubjects.filter((n) => n !== name)
    },

    // 整张卡片都能起拖，只有能点的控件除外
    startDrag(event, subject) {
      if (event.button !== 0) return
      if (event.target.closest?.(INTERACTIVE)) return
      const card = event.currentTarget
      this._drag = {
        uid: subject.uid,
        // 网格元素不会被换掉，起拖时存住，后面一直用它量位置
        grid: card.parentElement,
        card,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        pointerX: event.clientX,
        pointerY: event.clientY,
        // 按住位置相对卡片左上角的偏移：小片跟着手指走，不是跳到手指底下
        grabX: 0,
        grabY: 0,
        moved: false,
      }
      // 挂 window：TransitionGroup 换位等于「移除后重新插入」，卡片上的指针捕获会当场释放
      window.addEventListener('pointermove', this.onDragMove)
      window.addEventListener('pointerup', this.onDragEnd)
      window.addEventListener('pointercancel', this.onDragCancel)
      // 兜底：窗口失焦（切程序、devtools）时指针事件收不到，否则会留一张看不见的卡片和碎片
      window.addEventListener('blur', this.onDragCancel)
      // 挡掉默认动作（选中文字等），否则拖一路选一路
      event.preventDefault()
    },

    onDragMove(event) {
      const drag = this._drag
      if (!drag || event.pointerId !== drag.pointerId) return
      if (!drag.moved) {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD) {
          return
        }
        const box = drag.card.getBoundingClientRect()
        drag.grabX = event.clientX - box.left
        drag.grabY = event.clientY - box.top
        drag.moved = true
        this.ghostWidth = box.width
        this.ghostHeight = box.height
        this.draggingUid = drag.uid
        // 小片要等 draggingUid 触发的那次渲染才挂上来
        this.$nextTick(() => this.placeGhost())
      }
      event.preventDefault()
      drag.pointerX = event.clientX
      drag.pointerY = event.clientY
      this.placeGhost()
      this.reorderByPointer(event.clientX, event.clientY)
    },

    // 小片贴着指针；直接改 style 不走响应式：一帧一次的重渲染不值当
    placeGhost() {
      const el = this.$refs.ghost
      const drag = this._drag
      if (!el || !drag?.moved) return
      const x = drag.pointerX - drag.grabX
      const y = drag.pointerY - drag.grabY
      el.style.transform = `translate3d(${x}px, ${y}px, 0)`
    },

    onDragEnd(event) {
      if (!this._drag || event.pointerId !== this._drag.pointerId) return
      this.cancelDrag()
    },

    onDragCancel() {
      this.cancelDrag()
    },
    cancelDrag() {
      const drag = this._drag
      this._drag = null
      this.draggingUid = null
      window.removeEventListener('pointermove', this.onDragMove)
      window.removeEventListener('pointerup', this.onDragEnd)
      window.removeEventListener('pointercancel', this.onDragCancel)
      window.removeEventListener('blur', this.onDragCancel)
    },

    reorderByPointer(x, y) {
      const drag = this._drag
      // 下标一律现算：DOM 的 data-index 要等渲染完才跟得上数组，拖拽中读到的是上一次的位置
      const from = this.subjects.findIndex((s) => s.uid === drag.uid)
      if (from < 0) return false
      const target = this.hitTest(x, y, drag, from)
      if (target == null || target === from) return false
      const moved = this.subjects.filter((subject) => subject.uid !== drag.uid)
      moved.splice(target, 0, this.subjects[from])
      this.subjects = moved
      return true
    },
    hitTest(x, y, drag, from) {
      const grid = drag.grid
      if (!grid) return null
      const origin = grid.getBoundingClientRect()
      // 被拖那张 visibility: hidden，格子还占着，几何上也是个真格子
      const cells = [...grid.querySelectorAll('.subject-card')].map((el) => ({
        uid: el.dataset.uid,
        left: el.offsetLeft,
        top: el.offsetTop,
        width: el.offsetWidth,
        height: el.offsetHeight,
      }))
      return hitTestCell(
        x - origin.left,
        y - origin.top,
        cells,
        this.subjects.map((subject) => subject.uid),
        from,
      )
    },
    holdLeavingBox,
  },
}
</script>

<style scoped>
/* 同首页「添加作业」卡片（styles/index.scss .empty-subject-card）；过渡在全局：scoped 会多带属性选择器，压过 TransitionGroup 进出场规则 */
.subject-card {
  cursor: grab;
  /* 手指一动就被当成滚页面的话 pointermove 会断，触摸拖不起来 */
  touch-action: none;
}

/* 拖起的那张留在网格里占坑（visibility 不塌位），小片跟着指针走 */
.subject-card-hidden {
  visibility: hidden;
}

/* 跟着指针走的小片；定位尺寸定死，位置由 placeGhost 写 transform */
.subject-ghost {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  padding: 0 12px;
  border: thin solid rgba(0, 0, 0, 0.12);
  border-radius: 4px;
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.24);
  /* 必须没有过渡：有过渡小片会追着指针跑，甩出半个身位 */
  transition: none;
  will-change: transform;
  pointer-events: none;
}

/* 离场的卡片脱离文档流后得有个定位父级，不然会飘到页面左上角 */
.subject-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  /* 默认 stretch：一行卡片拉到行高（行高取最高），免得长短不一底边参差 */
  gap: 9px 8px;
  margin-top: 12px;
  position: relative;
}

.subject-card-title {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 12px 6px 0 16px;
}

.drag-glyph {
  flex: 0 0 auto;
}

.subject-name {
  min-width: 0;
  flex: 1 1 auto;
  margin-top: -6px;
}

.subject-name :deep(.v-field__input) {
  font-size: 1rem;
}

/* 这几个控件自己定了字号，靠 :deep 压成小号 */
.subject-card-body {
  padding: 0 16px 16px;
}

.subject-card-body :deep(.v-field),
.subject-card-body :deep(.v-label),
.subject-card-body :deep(.v-chip) {
  font-size: 0.75rem;
}

.subject-settings-head {
  display: flex;
  align-items: center;
}
</style>

<template>
  <div class="quick-tools ml-4" style="min-width: 156px" @contextmenu.prevent>
    <div class="numeric-keypad">
      <!-- 数字按 789/456/123 从上往下排，最大的在拇指最够得到的第一排 -->
      <div class="keypad-row">
        <v-btn
          v-for="n in [7, 8, 9]"
          :key="n"
          class="keypad-btn"
          variant="tonal"
          @mousedown.prevent
          @click="$emit('insert', String(n))"
        >
          {{ n }}
        </v-btn>
      </div>
      <div class="keypad-row">
        <v-btn
          v-for="n in [4, 5, 6]"
          :key="n"
          class="keypad-btn"
          variant="tonal"
          @mousedown.prevent
          @click="$emit('insert', String(n))"
        >
          {{ n }}
        </v-btn>
      </div>
      <div class="keypad-row">
        <v-btn
          v-for="n in [1, 2, 3]"
          :key="n"
          class="keypad-btn"
          variant="tonal"
          @mousedown.prevent
          @click="$emit('insert', String(n))"
        >
          {{ n }}
        </v-btn>
      </div>
      <!-- 中间是 0，左右两格按光标前面停在哪换（见 contextKeys） -->
      <div class="keypad-row">
        <v-btn
          class="keypad-btn vis-fade"
          size="small"
          :class="{ 'vis-fade-off': !padKeys[0] }"
          variant="tonal"
          @mousedown.prevent
          @click="$emit('insert', padKeys[0])"
        >
          {{ padKeys[0] }}
        </v-btn>
        <v-btn
          class="keypad-btn"
          variant="tonal"
          @mousedown.prevent
          @click="$emit('insert', '0')"
        >
          0
        </v-btn>
        <v-btn
          class="keypad-btn vis-fade"
          size="small"
          :class="{ 'vis-fade-off': !padKeys[1] }"
          variant="tonal"
          @mousedown.prevent
          @click="$emit('insert', padKeys[1])"
        >
          {{ padKeys[1] }}
        </v-btn>
      </div>
      <div class="keypad-row">
        <!-- 按住连删：延迟/重复速度照 Windows 默认；连删挂 pointerdown，
             触屏上 mousedown 是 pointerup 之后才合成的，挂它会从抬手开始就算连删 -->
        <v-btn
          class="keypad-btn"
          color="error"
          variant="tonal"
          title="删除"
          @mousedown.prevent
          @pointerdown="$emit('hold-start')"
        >
          <!-- 图标放默认插槽里，不用 icon 属性：icon 会强制成圆形，和旁边的键位对不上 -->
          <v-icon icon="mdi-backspace-outline" size="small" />
        </v-btn>
        <v-btn
          class="keypad-btn keypad-word"
          size="small"
          variant="tonal"
          @mousedown.prevent
          @click="$emit('next-line')"
        >
          换行
        </v-btn>
        <v-btn
          class="keypad-btn keypad-word"
          size="small"
          variant="tonal"
          @mousedown.prevent
          @click="onSpaceKey"
        >
          {{ caretAtLineStart ? '#' : '空格' }}
        </v-btn>
      </div>

      <!-- 量词：敲完一个数才淡进来，位置一直留着，免得整块键位上下跳 -->
      <div class="measure-row vis-fade" :class="{ 'vis-fade-off': !showBottomKeys }">
        <v-btn
          v-for="key in bottomKeys"
          :key="key"
          class="measure-btn"
          size="small"
          variant="text"
          @mousedown.prevent
          @click="$emit('insert', key)"
        >
          {{ key }}
        </v-btn>
      </div>

      <div class="paste-bar">
        <v-btn
          size="small"
          variant="outlined"
          prepend-icon="mdi-content-paste"
          @mousedown.prevent
          @click="$emit('paste')"
        >
          粘贴
        </v-btn>
      </div>
    </div>
  </div>
</template>

<script>
// 小键盘 + 粘贴条：只管按什么长什么样，写哪儿、何时露量词全由父级传进来；
// 根元素和键位一起决定座标（fixed 不写 left 落静态位置），DOM 层级不能多
export default {
  name: 'HomeworkKeypad',
  props: {
    // 量词那一排（张 页 题 课 章）
    bottomKeys: {
      type: Array,
      default: () => [],
    },
    // 量词该不该露；不露也留着位置，整块高度不跟着变
    showBottomKeys: {
      type: Boolean,
      default: false,
    },
    // 0 左右两格按光标前面停在哪换内容（空串 = 空着），规则见 homeworkPanel 的 contextKeys
    padKeys: {
      type: Array,
      default: () => ['', ''],
    },
    caretAtLineStart: {
      type: Boolean,
      default: false,
    },
  },
  // hold-stop 由父级收尾（见 startHoldRepeat），这里不重复触发
  emits: ['insert', 'paste', 'hold-start', 'next-line', 'toggle-heading'],
  methods: {
    // 行首按空格没意义，那一格换成「摘掉／补上 #」，和左边编号栏那一格是同一个动作
    onSpaceKey() {
      if (this.caretAtLineStart) this.$emit('toggle-heading')
      else this.$emit('insert', ' ')
    },
  },
}
</script>

<style scoped>
/* 粘贴按钮：两颗横摆，整行 189 宽（71.75+8+108.95），不缩字；justify-content:center 落键位正中，横向位置不受影响（脱开文档流） */
.paste-bar {
  display: flex;
  flex-direction: row;
  justify-content: center;
  align-items: center;
  gap: 8px;
}

/* 间距横竖一律 --key-gap：行靠 .numeric-keypad 的 gap，行内靠各网格的 gap，
   竖直方向键位脱开文档流落到视口中线（见 .numeric-keypad） */
.quick-tools {
  --key-gap: 4px;
  border-left: none;
  display: flex;
  flex-direction: column;
  align-items: center;
}

/* 键位底下垫一层底色，把透出的字盖住；取卡片自己的底色，-1 层压在键位底下 */
.numeric-keypad::before {
  content: '';
  position: absolute;
  top: -4px;
  bottom: -4px;
  left: -8px;
  right: -8px;
  background: rgb(var(--v-theme-surface));
  z-index: -1;
}

/* 竖直落在视口中线：fixed + top:50% + 往上挪回自己一半高
   （50vh 的包含块不是视口，会偏高半屏） */
.numeric-keypad {
  /* 键宽 = 整块宽减两条 --key-gap 再三等分；想让键窄就改这里，见 .keypad-row */
  width: 156px;
  display: flex;
  flex-direction: column;
  gap: var(--key-gap);
  position: fixed;
  top: 50%;
  transform: translateY(-50%);
}

.keypad-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  /* 横竖都用 --key-gap；想让键窄收 .numeric-keypad 宽度，别加大间距 */
  gap: var(--key-gap);
}

.keypad-btn {
  width: 100%;
  min-width: 0;
}

/* 换行、空格两个汉字挤在数字键那么宽的一格里，字号小一号才匀 */
.keypad-word {
  font-size: 0.75rem;
}

/* 量词排对不上三列，自己一行均分整行，硬凑三列键宽会忽宽忽窄 */
.measure-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--key-gap);
}

/* 量词字号跟建议区 chip 看齐；一格 ~36px，v-btn 默认左右 12px 内边距会挤字，一并收窄 */
.measure-btn {
  width: 100%;
  min-width: 0;
  /* 四个量词均分整条键位栏；比数字键再高一点，点起来不费劲 */
  height: 40px;
  min-height: 40px;
  padding: 0 4px;
  font-size: 0.8rem;
  white-space: nowrap;
}
</style>

<template>
  <v-app>
    <router-view v-slot="{ Component, route }">
      <transition mode="out-in" name="md3">
        <component :is="Component" :key="route.path" />
      </transition>
    </router-view>
    <global-message />
  </v-app>
</template>

<script setup>
import { onBeforeUnmount, onMounted } from 'vue'

// 深色主题只在 plugins/vuetify.js 里定（defaultTheme: 'dark'），这里不再重复强制

// 全站禁用右键菜单，只留文本编辑框那一处（触屏长按弹出来的那套占半屏、还容易误触）；
// capture 阶段挂 document 上，浮层挡在前面也照样掐得住
function onContextMenu(event) {
  // contenteditable 区域留着（用户自己可能加）
  if (event.target?.closest?.('input, textarea, [contenteditable]:not([contenteditable="false"])')) return
  event.preventDefault()
}

onMounted(() => {
  document.addEventListener('contextmenu', onContextMenu, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('contextmenu', onContextMenu, true)
})
</script>
<style>
@import '@/styles/index.scss';
@import '@/styles/transitions.scss';
@import '@/styles/global.scss';

/* 页面切换：只做 4px 的上下错位，不做横向滑动。
   横向位移在全宽页面上会扫过整屏，看着像浏览器翻页；上下这点幅度只是
   把「换页」和「内容重排」区分开 */
.md3-enter-active,
.md3-leave-active {
  transition:
    opacity var(--motion-base) var(--ease-standard),
    transform var(--motion-base) var(--ease-standard);
}

.md3-enter-from {
  opacity: 0;
  transform: translateY(4px);
}

.md3-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>

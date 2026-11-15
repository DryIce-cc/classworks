// 应用入口：注册 Vuetify / Router / 全局消息，挂载后交给 App.vue
import { createApp } from 'vue'
import { registerPlugins } from '@/plugins'

import App from './App.vue'
import GlobalMessage from '@/components/GlobalMessage.vue'
import messageService from '@/utils/message'

const app = createApp(App)

registerPlugins(app)
app.use(messageService)

// 全局消息组件在 App.vue 里用到；这里注册一次，别处直接写 <global-message />
app.component('GlobalMessage', GlobalMessage)

app.mount('#app')

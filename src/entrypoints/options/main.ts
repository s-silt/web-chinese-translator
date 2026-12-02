import { createApp } from 'vue'
import '../../components/theme.css'
import '../../components/styles/cyber.css'
import '../../components/styles/glass.css'
import './options.css'
import { initUiPreferences, registerUiMessages } from '../../components/ui-preferences'
import { MESSAGES } from '../../i18n'
import App from './App.vue'

// 挂载前按缓存设置语言与外观，避免首屏闪烁；选项页注册完整多语言词表
registerUiMessages(MESSAGES)
initUiPreferences()
createApp(App).mount('#app')

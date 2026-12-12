import './boot-mark'
import { createApp } from 'vue'
import { browser } from 'wxt/browser'
import '../../components/theme.css'
import '../../components/styles/cyber.css'
import '../../components/styles/glass.css'
import { initUiPreferences } from '../../components/ui-preferences'
import App from './App.vue'

// 挂载前按缓存设置语言与外观，避免首屏闪烁
initUiPreferences()
// A toolbar sizes itself from the document. An ordinary extension tab has its own viewport.
void browser.tabs
  .getCurrent()
  .then((tab) => {
    document.documentElement.toggleAttribute('data-toolbar-popup', !tab)
  })
  .catch(() => {})
createApp(App).mount('#app')

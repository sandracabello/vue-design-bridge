import { createApp } from 'vue'
import App from './App.vue'
import './style.css'

createApp(App).mount('#app')

// El panel solo existe en desarrollo: en producción no se incluye nada.
if (import.meta.env.DEV) {
  import('../design-bridge/client/mount').then((m) => m.mountDesignBridge())
}

import { createApp } from 'vue'
import App from './App.vue'
import { configureMicroiV8, microiV8 } from './microi'
import './style.css'

const app = createApp(App)
configureMicroiV8()
microiV8.install?.(app)
app.mount('#app')

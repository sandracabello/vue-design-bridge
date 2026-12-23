import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import designBridge from '../design-bridge/server/plugin'

export default defineConfig({
  plugins: [
    // Debe ir antes de vue(): anota el template original con su ubicación en el código
    designBridge({ include: ['src/'], themeFile: 'src/style.css' }),
    vue(),
    tailwindcss(),
  ],
})

import { createApp } from 'vue'
import Workbench from './Workbench.vue'
import { mountDesignBridge } from '../mount'
import { SIDEBAR_WIDTH } from './layout'

createApp(Workbench).mount('#workbench')

// El panel vive en esta página, no en el iframe: así conserva su tamaño aunque el lienzo mida
// 375 px. Su esquema se desplaza a la derecha del árbol de ficheros para no tapar a este.
mountDesignBridge()
document.getElementById('dsb-host')?.style.setProperty('--dsb-left', `${SIDEBAR_WIDTH + 12}px`)

import { mountDesignBridge } from './mount'

/**
 * Lo carga el servidor al final del <body> de las páginas del backend que pasan por el proxy
 * (como `src`, no en línea: así vale también con una CSP que solo permite scripts del propio
 * origen). Monta el panel, salvo dentro del iframe «en vivo» del workbench: allí el panel vive
 * en el workbench y apunta a esa página.
 */
if (window.name !== 'dsb-live') mountDesignBridge()

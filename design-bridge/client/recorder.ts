import { installRecorder } from './http'

/**
 * Módulo que el servidor pone al principio del <head> de la app en vivo. Solo actúa cuando la
 * página está dentro del iframe «en vivo» del workbench (`name="dsb-live"`): fuera de él no hace nada.
 * Cada respuesta que recibe la app se envía al workbench, que decide si la guarda.
 */
if (window.name === 'dsb-live' && window.parent !== window) {
  installRecorder(window, (m) => window.parent.postMessage(m, location.origin))
}

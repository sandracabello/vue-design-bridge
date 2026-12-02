import { createRouter, createWebHistory, type RouteRecordRaw, type RouterHistory } from 'vue-router'

export const routes: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: () => import('./views/Home.vue') },
  { path: '/carrito', name: 'cart', component: () => import('./views/Cart.vue') },
  { path: '/acceso', name: 'login', component: () => import('./views/Login.vue') },
]

/** El historial se recibe de fuera para poder usar uno en memoria fuera del navegador (workbench, tests) */
export const createAppRouter = (history: RouterHistory = createWebHistory()) => createRouter({ history, routes })

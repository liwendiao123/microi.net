import type { Component } from 'vue'
import RoutePage1 from './pages/WorkbenchRouter.vue'

export interface MicroServiceRoute {
  path: string
  name: string
  title: string
  isHome: boolean
  component: Component
}

export const routes: readonly MicroServiceRoute[] = [
  { path: "/workbench", name: "workbench", title: "视觉引擎工作台", isHome: true, component: RoutePage1 },
]

export function normalizeRoutePath(value: unknown): string {
  const routePath = String(value || '').trim()
  return routePath ? (routePath.startsWith('/') ? routePath : '/' + routePath) : routes.find(route => route.isHome)?.path || routes[0]!.path
}

export function findRoute(value: unknown): MicroServiceRoute {
  const normalized = normalizeRoutePath(value)
  return routes.find(route => route.path === normalized) || routes.find(route => route.isHome) || routes[0]!
}

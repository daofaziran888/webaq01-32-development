import { computed, ref } from 'vue'

// 极简路由：只有「运营概览」与「各业务模块」两页，按 location.pathname 切换，
// 不引入完整的 vue-router，首屏脚本能省下十几 KB 的传输量。
const path = ref(normalizePath(typeof location !== 'undefined' ? location.pathname : '/'))

function normalizePath(value: string): string {
  const clean = value.replace(/\/+$/, '')
  return clean === '' ? '/' : clean
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    path.value = normalizePath(location.pathname)
  })
}

export function useRoutePath() {
  return path
}

export function navigate(to: string): void {
  const next = normalizePath(to)
  if (typeof history !== 'undefined') history.pushState({}, '', next)
  path.value = next
}

export function moduleKeyFromPath(value: string): string {
  if (!value || value === '/') return ''
  const first = value.replace(/^\//, '').split('/')[0]
  return /^[a-z0-9-]+$/i.test(first) ? first : ''
}

export function useModuleKey() {
  return computed(() => moduleKeyFromPath(path.value))
}

/** 页面里可点击的链接：拦截左键普通点击，走 pushState 而不是整页刷新。 */
export function linkClick(event: MouseEvent, to: string): void {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  navigate(to)
}

export function isActive(current: string, target: string): boolean {
  return normalizePath(current) === normalizePath(target)
}

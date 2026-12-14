import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'

/**
 * 背景：Windows 浏览器原生 17px 滚动条在极简浅/深画布上显得笨重且抢戏。
 * 设计意图：对齐 my-agent 全局滚动条显隐协议——滚动或指针进入容器右侧 14px 热区时挂
 * data-scrolling="true" 淡入，停滚或移开 750ms 后切 data-scrolling="idle" 平滑淡出。
 * 关键约束：仅在容器真实溢出（scrollHeight > clientHeight + 1）时触发热区保活，避免空滚条闪烁。
 */
const scrollTimers = new WeakMap<Element, { idle?: number; cleanup?: number }>()

function markScrollbarActive(target: Element) {
  const prev = scrollTimers.get(target)
  if (prev?.idle !== undefined) window.clearTimeout(prev.idle)
  if (prev?.cleanup !== undefined) window.clearTimeout(prev.cleanup)

  if (target.getAttribute('data-scrolling') !== 'true') {
    target.setAttribute('data-scrolling', 'true')
  }
  const timers: { idle?: number; cleanup?: number } = {}
  timers.idle = window.setTimeout(() => {
    target.setAttribute('data-scrolling', 'idle')
    timers.cleanup = window.setTimeout(() => {
      if (target.getAttribute('data-scrolling') === 'idle') {
        target.removeAttribute('data-scrolling')
      }
      scrollTimers.delete(target)
    }, 340)
  }, 750)
  scrollTimers.set(target, timers)
}

document.addEventListener(
  'scroll',
  (event) => {
    if (event.target instanceof Element) markScrollbarActive(event.target)
  },
  { capture: true, passive: true },
)

document.addEventListener(
  'pointermove',
  (event) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    if (target.scrollHeight <= target.clientHeight + 1) return
    const rect = target.getBoundingClientRect()
    if (event.clientX >= rect.right - 14 && event.clientX <= rect.right + 2) {
      markScrollbarActive(target)
    }
  },
  { passive: true },
)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

import './index.css'
import { render } from '@solidjs/web'
import { App } from './app/App.solid.tsx'
import { PageBoundary } from './app/page-failure.solid.tsx'
import { loadExtensions } from './extensions.ts'
import { store, uiAgent } from './sdk/client.ts'

store.start()
addEventListener('pagehide', (event) => {
  if (!event.persisted) return
  const focused = document.activeElement
  if (focused instanceof HTMLElement && focused.matches('input, textarea, [contenteditable]')) {
    focused.blur()
    addEventListener('pageshow', () => focused.focus({ preventScroll: true }), { once: true })
  }
  store.stop()
})
addEventListener('pageshow', (event) => {
  if (event.persisted) store.start()
})
addEventListener('online', store.checkStream)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') store.checkStream()
})
uiAgent.bridge()
function preventDroppedFileNavigation(event: DragEvent) {
  if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
}
for (const name of ['dragover', 'drop'] as const)
  document.addEventListener(name, preventDroppedFileNavigation)
void loadExtensions()
render(
  () => (
    <PageBoundary>
      <App />
    </PageBoundary>
  ),
  document.getElementById('app')!,
)

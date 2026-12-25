import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './app/App.tsx'
import { preventIosFocusZoom } from './app/mobileViewport.ts'
import { captureInstallPrompt } from './lib/pwaInstall.ts'
import { registerServiceWorker } from './services/pushService.ts'

preventIosFocusZoom()
captureInstallPrompt()
// App instalável e notificações. O service worker não guarda páginas nem mensagens.
void registerServiceWorker()?.catch(() => {})

const rootElement = document.getElementById('root')
if (!rootElement) {
  throw new Error('Elemento #root não encontrado')
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

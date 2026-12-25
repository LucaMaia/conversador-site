// Service worker do Mensageiro: só notificações. Não guarda páginas nem mensagens em cache.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

// O aviso não tem conteúdo (as mensagens são cifradas no aparelho): só "Nova mensagem".
self.addEventListener('push', (event) => {
  let message = {}
  try {
    message = event.data ? event.data.json() : {}
  } catch {
    message = {}
  }
  event.waitUntil((async () => {
    // Com o app aberto e visível, a própria conversa já mostra a mensagem. No iPhone o aviso
    // é sempre exibido: o sistema cancela a inscrição de quem recebe push sem mostrar nada.
    const apple = /iPhone|iPad|iPod|Macintosh/.test(self.navigator.userAgent)
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (!apple && windows.some((client) => client.visibilityState === 'visible' && client.focused)) return
    await self.registration.showNotification(message.title || 'Mensageiro', {
      body: message.body || 'Nova mensagem',
      tag: message.tag || 'nova-mensagem',
      renotify: true,
      silent: false,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: message.url || '/' },
    })
  })())
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of windows) {
      if (new URL(client.url).origin === self.location.origin) return client.focus()
    }
    return self.clients.openWindow(url)
  })())
})

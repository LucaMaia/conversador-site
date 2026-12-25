// Notificações de mensagem nova neste aparelho (Web Push).
// O aviso não tem conteúdo: só "Nova mensagem". No iPhone, só funciona com o app na Tela de Início.
import { VAPID_PUBLIC_KEY } from '../config/push.ts'
import { ServiceError } from './errors.ts'
import { supabase } from './supabaseClient.ts'

export type PushState = 'unsupported' | 'install' | 'denied' | 'off' | 'on'

export const isAppleMobile = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export function registerServiceWorker(): Promise<ServiceWorkerRegistration> | null {
  if (!('serviceWorker' in navigator)) return null
  return navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
}

async function activeRegistration(): Promise<ServiceWorkerRegistration> {
  const registration = await (registerServiceWorker() ?? Promise.reject(new Error('sem service worker')))
  const pending = registration.installing ?? registration.waiting
  if (!registration.active && pending) {
    await new Promise<void>((resolve) => {
      pending.addEventListener('statechange', () => {
        if (pending.state === 'activated') resolve()
      })
    })
  }
  return registration
}

function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const raw = atob(key.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(key.length / 4) * 4, '='))
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

async function save(subscription: PushSubscription): Promise<void> {
  const { data } = await supabase.auth.getUser()
  const json = subscription.toJSON()
  if (!data.user) throw new ServiceError('sessão não encontrada; abra a conversa de novo.')
  if (!json.keys?.p256dh || !json.keys.auth) throw new ServiceError('o aparelho não forneceu as chaves de notificação.')
  // O aparelho pode ter trocado de sessão (outro código): a inscrição passa para a sessão atual.
  await supabase.from('push_subscriptions').delete().eq('endpoint', subscription.endpoint)
  const { error } = await supabase
    .from('push_subscriptions')
    .insert({ endpoint: subscription.endpoint, user_id: data.user.id, p256dh: json.keys.p256dh, auth: json.keys.auth })
  if (error) throw new ServiceError(`o servidor recusou (${error.message}).`, { cause: error })
}

export async function getPushState(): Promise<PushState> {
  if (!supported()) return isAppleMobile() && !isStandalone() ? 'install' : 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  if (Notification.permission !== 'granted') return 'off'
  const registration = await activeRegistration()
  const subscription = await registration.pushManager.getSubscription()
  if (!subscription) return 'off'
  // Garante que a inscrição está ligada à sessão atual (ex.: depois de entrar com outro código).
  await save(subscription).catch(() => {})
  return 'on'
}

/** Precisa ser chamado direto do toque no botão (exigência do iPhone). */
export async function enablePush(): Promise<PushState> {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off'
  const { pushManager } = await activeRegistration()
  const subscription =
    (await pushManager.getSubscription()) ??
    (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) }))
  await save(subscription)
  return 'on'
}

export async function disablePush(): Promise<void> {
  if (!supported()) return
  const registration = await navigator.serviceWorker.getRegistration('/')
  const subscription = await registration?.pushManager.getSubscription()
  if (!subscription) return
  await supabase.from('push_subscriptions').delete().eq('endpoint', subscription.endpoint)
  await subscription.unsubscribe()
}

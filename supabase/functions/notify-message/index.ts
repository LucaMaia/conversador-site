// Notificação push de mensagem nova.
// POST { message_id } chamado pelo gatilho do banco (pg_net) logo após a mensagem ser gravada.
//
// Não precisa de segredo: claim_message_notification só aceita uma mensagem dos últimos
// 2 minutos que ainda não foi avisada, e marca na hora. Repetir a chamada não avisa de novo.
// O aviso não tem conteúdo (as mensagens são cifradas no aparelho): só "Nova mensagem".
//
// Segredos: CONV_VAPID_PUBLIC_KEY / CONV_VAPID_PRIVATE_KEY
import webpush from 'npm:web-push@3.6.7'
import { createAdminClient, UUID_RE } from '../_shared/adminClient.ts'

const vapid = {
  subject: 'https://conversador-site.vercel.app',
  publicKey: Deno.env.get('CONV_VAPID_PUBLIC_KEY')?.trim() ?? '',
  privateKey: Deno.env.get('CONV_VAPID_PRIVATE_KEY')?.trim() ?? '',
}

interface Target {
  endpoint: string
  p256dh: string
  auth: string
  recipient: 'admin' | 'guest'
}

type SendResult = 'sent' | 'gone' | 'failed'

async function send(target: Target): Promise<SendResult> {
  const message = {
    title: 'Mensageiro',
    body: 'Nova mensagem',
    tag: 'nova-mensagem',
    url: target.recipient === 'admin' ? '/admin' : '/',
  }
  try {
    const request = webpush.generateRequestDetails(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      JSON.stringify(message),
      { vapidDetails: vapid, TTL: 3600, urgency: 'high' },
    )
    const response = await fetch(request.endpoint, {
      method: 'POST',
      headers: request.headers as Record<string, string>,
      body: request.body as unknown as BodyInit,
      signal: AbortSignal.timeout(15_000),
    })
    if (response.ok) return 'sent'
    if (response.status === 404 || response.status === 410) return 'gone'
    console.error('push recusado', response.status)
  } catch (error) {
    console.error('push falhou', error instanceof Error ? error.message : error)
  }
  return 'failed'
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

Deno.serve(async (req) => {
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
  if (!vapid.publicKey || !vapid.privateKey) return reply(500, { error: 'server_misconfigured' })

  let messageId: unknown
  try {
    messageId = ((await req.json()) as { message_id?: unknown }).message_id
  } catch {
    return reply(400, { error: 'invalid_body' })
  }
  if (typeof messageId !== 'string' || !UUID_RE.test(messageId)) return reply(400, { error: 'invalid_body' })

  const client = createAdminClient()
  const { data, error } = await client.rpc('claim_message_notification', { p_message_id: messageId })
  if (error) {
    console.error('claim_message_notification', error)
    return reply(500, { error: 'claim_failed' })
  }
  const targets = (data ?? []) as Target[]
  const results = await Promise.all(targets.map(send))
  const gone = targets.filter((_, i) => results[i] === 'gone').map((t) => t.endpoint)
  if (gone.length) await client.rpc('drop_push_subscriptions', { p_endpoints: gone })
  return reply(200, { sent: results.filter((r) => r === 'sent').length, failed: results.filter((r) => r === 'failed').length })
})

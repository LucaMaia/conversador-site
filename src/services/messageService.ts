import type { ChatMessage } from '../domain/chat.ts'
import type { MessagePayload } from '../domain/messagePayload.ts'
import { decryptMessage, encryptMessage } from '../lib/crypto/index.ts'
import type { Database } from './database.types.ts'
import { ServiceError } from './errors.ts'
import { supabase } from './supabaseClient.ts'

type MessageRow = Database['public']['Tables']['messages']['Row']

const COLUMNS =
  'id, room_id, sender_id, sender_role, ciphertext, iv, attachment_path, created_at, system_template, media_viewed_at, media_expires_at, media_purged'

function toDate(value: string | null): Date | null {
  return value ? new Date(value) : null
}

async function toChatMessage(roomKey: CryptoKey, row: MessageRow): Promise<ChatMessage> {
  // Mensagens do sistema não têm conteúdo cifrado: só o identificador do modelo.
  let payload: MessagePayload | null = null
  if (row.sender_role !== 'system' && row.ciphertext && row.iv) {
    try {
      payload = await decryptMessage(roomKey, row.room_id, row.id, { ciphertext: row.ciphertext, iv: row.iv })
    } catch {
      payload = null // exibida como "mensagem ilegível"
    }
  }
  return {
    id: row.id,
    senderRole: row.sender_role,
    createdAt: new Date(row.created_at),
    payload,
    pending: false,
    attachmentPath: row.attachment_path,
    mediaViewedAt: toDate(row.media_viewed_at),
    mediaExpiresAt: toDate(row.media_expires_at),
    mediaPurged: row.media_purged,
    systemTemplate: row.sender_role === 'system' ? row.system_template : null,
  }
}

export async function fetchMessages(roomId: string, roomKey: CryptoKey): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from('messages')
    .select(COLUMNS)
    .eq('room_id', roomId)
    .order('created_at', { ascending: true })
    .limit(2000)
  if (error) throw new ServiceError('Não foi possível carregar as mensagens.', { cause: error })
  return Promise.all(data.map((row) => toChatMessage(roomKey, row)))
}

/** Mensagens criadas depois de `since` (para recuperar o que chegou com o app em segundo plano). */
export async function fetchMessagesSince(roomId: string, roomKey: CryptoKey, since: Date): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from('messages')
    .select(COLUMNS)
    .eq('room_id', roomId)
    .gt('created_at', since.toISOString())
    .order('created_at', { ascending: true })
    .limit(500)
  if (error) throw new ServiceError('Não foi possível carregar as mensagens.', { cause: error })
  return Promise.all(data.map((row) => toChatMessage(roomKey, row)))
}

/** Cifra no navegador e envia. Retorna a mensagem confirmada pelo servidor. */
export async function sendMessage(
  roomId: string,
  roomKey: CryptoKey,
  messageId: string,
  payload: MessagePayload,
  attachmentPath: string | null = null,
): Promise<ChatMessage> {
  const encrypted = await encryptMessage(roomKey, roomId, messageId, payload)
  const { data, error } = await supabase
    .from('messages')
    .insert({ id: messageId, room_id: roomId, ...encrypted, attachment_path: attachmentPath })
    .select(COLUMNS)
    .single()
  if (error) throw new ServiceError('Mensagem não enviada.', { cause: error })
  return toChatMessage(roomKey, data)
}

/**
 * Recebe mensagens novas e atualizações (ex.: imagem vista) em tempo real.
 * O Realtime aplica a RLS: só chega o que o usuário pode ler.
 */
export function subscribeToMessages(
  roomId: string,
  roomKey: CryptoKey,
  onMessage: (message: ChatMessage) => void,
  onStatus: (connected: boolean) => void,
): () => void {
  const handle = (row: MessageRow) => {
    void toChatMessage(roomKey, row).then(onMessage)
  }
  const filter = `room_id=eq.${roomId}`
  const channel = supabase
    .channel(`messages:${roomId}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter }, (change) =>
      handle(change.new as MessageRow),
    )
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter }, (change) =>
      handle(change.new as MessageRow),
    )
    .subscribe((status) => onStatus(status === 'SUBSCRIBED'))

  return () => {
    void supabase.removeChannel(channel)
  }
}

/** Última mensagem da conversa (para a prévia na lista de conversas). */
export async function fetchLastMessage(roomId: string, roomKey: CryptoKey): Promise<ChatMessage | null> {
  const { data, error } = await supabase
    .from('messages')
    .select(COLUMNS)
    .eq('room_id', roomId)
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) throw new ServiceError('Não foi possível carregar a conversa.', { cause: error })
  return data[0] ? toChatMessage(roomKey, data[0]) : null
}

/** Quantas mensagens de `senderRole` chegaram depois de `since`. */
export async function countMessagesSince(roomId: string, senderRole: 'admin' | 'guest', since: Date): Promise<number> {
  const { count, error } = await supabase
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('room_id', roomId)
    .eq('sender_role', senderRole)
    .gt('created_at', since.toISOString())
  if (error) return 0
  return count ?? 0
}

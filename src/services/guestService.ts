import { FunctionsHttpError } from '@supabase/supabase-js'
import { deriveRoomKeys, parseInviteCode } from '../lib/crypto/index.ts'
import { toHex } from '../lib/crypto/encoding.ts'
import { clearGuestAccess, loadGuestAccess, saveGuestAccess } from './deviceAccess.ts'
import { ServiceError } from './errors.ts'
import { fetchRoomInfo } from './roomAccessService.ts'
import { supabase } from './supabaseClient.ts'

export interface GuestAccess {
  readonly roomId: string
  readonly roomKey: CryptoKey
}

const INVALID = 'Código inválido ou conversa encerrada.'

class InvalidCodeError extends ServiceError {}

/** Envia só o access_token à Edge Function join-room. Devolve o id da sala. */
async function joinWithToken(accessToken: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke<{ room_id: string }>('join-room', {
    body: { access_token: accessToken },
  })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const response = error.context as Response
      if (response.status === 429) {
        const body = (await response.json().catch(() => ({}))) as { retry_after_seconds?: number }
        const minutes = Math.max(1, Math.ceil((body.retry_after_seconds ?? 900) / 60))
        throw new ServiceError(`Muitas tentativas. Tente novamente em ${minutes} min.`)
      }
      if (response.status === 404) throw new InvalidCodeError(INVALID)
    }
    throw new ServiceError('Não foi possível entrar na conversa.', { cause: error })
  }
  if (!data?.room_id) throw new InvalidCodeError(INVALID)
  return data.room_id
}

async function newAnonymousSession(): Promise<void> {
  await supabase.auth.signOut()
  const { error } = await supabase.auth.signInAnonymously()
  if (error) {
    throw new ServiceError(error.status === 429 ? 'Muitas tentativas. Aguarde alguns minutos.' : 'Não foi possível conectar.', {
      cause: error,
    })
  }
}

/**
 * Entrada do convidado com o código:
 *  1. valida o formato e deriva as chaves no aparelho;
 *  2. abre uma sessão anônima nova;
 *  3. envia apenas o access_token à Edge Function join-room;
 *  4. guarda o acesso neste aparelho, para as próximas aberturas irem direto à conversa.
 */
export async function joinWithCode(input: string): Promise<GuestAccess> {
  let secret
  try {
    secret = parseInviteCode(input)
  } catch {
    throw new ServiceError(INVALID)
  }
  const { accessToken, roomKey } = await deriveRoomKeys(secret.bytes)
  const tokenHex = toHex(accessToken)

  await newAnonymousSession()
  let roomId: string
  try {
    roomId = await joinWithToken(tokenHex)
  } catch (err) {
    await supabase.auth.signOut()
    throw err
  }
  await saveGuestAccess({ roomId, roomKey, accessToken: tokenHex })
  return { roomId, roomKey }
}

export type ResumeResult =
  | { kind: 'ok'; access: GuestAccess }
  /** Nada guardado neste aparelho: pede o código. */
  | { kind: 'none' }
  /** O canal foi apagado ou o código foi usado em outro aparelho: pede um código novo. */
  | { kind: 'ended' }

/** Abre a conversa guardada neste aparelho, sem pedir o código de novo. */
export async function resumeGuest(): Promise<ResumeResult> {
  const stored = await loadGuestAccess()
  if (!stored) return { kind: 'none' }
  const access = { roomId: stored.roomId, roomKey: stored.roomKey }

  const { data } = await supabase.auth.getSession()
  const user = data.session?.user
  // Administrador logado neste aparelho: não mistura as sessões.
  if (user && !user.is_anonymous) return { kind: 'none' }

  if (user) {
    try {
      const info = await fetchRoomInfo(stored.roomId)
      if (info) return { kind: 'ok', access }
    } catch {
      // Sem internet: abre a conversa, que mostra o estado da conexão.
      return { kind: 'ok', access }
    }
    // Sessão válida, mas sem acesso: canal apagado ou código usado em outro aparelho.
    await clearGuestAccess()
    await supabase.auth.signOut()
    return { kind: 'ended' }
  }

  // A sessão se perdeu (ex.: dados limpos pelo sistema): entra de novo com o token guardado.
  try {
    await newAnonymousSession()
    const roomId = await joinWithToken(stored.accessToken)
    if (roomId !== stored.roomId) throw new InvalidCodeError(INVALID)
    return { kind: 'ok', access }
  } catch (err) {
    await supabase.auth.signOut()
    if (err instanceof InvalidCodeError) {
      await clearGuestAccess()
      return { kind: 'ended' }
    }
    throw err
  }
}

/** Esquece a conversa deste aparelho (para entrar com outro código). */
export async function forgetGuest(): Promise<void> {
  await clearGuestAccess()
  await supabase.auth.signOut()
}

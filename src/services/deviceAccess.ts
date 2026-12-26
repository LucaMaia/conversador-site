// Acesso do convidado guardado NESTE aparelho, para o app abrir direto na conversa.
// Fica no IndexedDB: a chave da sala é guardada como CryptoKey não exportável (o navegador
// usa, mas ninguém consegue copiar o valor). Junto vai o token de acesso, para entrar de novo
// sozinho se a sessão se perder. O código de convite em si não é guardado.
const DB_NAME = 'mensageiro'
const STORE = 'acesso'
const KEY = 'convidado'

export interface StoredGuestAccess {
  readonly roomId: string
  readonly roomKey: CryptoKey
  readonly accessToken: string
  readonly savedAt: number
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // Alguns navegadores (ex.: modo privado) nunca respondem: desiste em 3 segundos.
    const timer = setTimeout(() => reject(new Error('IndexedDB sem resposta')), 3000)
    const request = indexedDB.open(DB_NAME, 1)
    request.onblocked = () => {
      clearTimeout(timer)
      reject(new Error('IndexedDB bloqueado'))
    }
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => {
      clearTimeout(timer)
      resolve(request.result)
    }
    request.onerror = () => {
      clearTimeout(timer)
      reject(request.error)
    }
  })
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = action(db.transaction(STORE, mode).objectStore(STORE))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

const LIST_KEY = 'convidados'

function valid(value: unknown): value is StoredGuestAccess {
  const v = value as StoredGuestAccess | undefined
  return Boolean(v && typeof v.roomId === 'string' && v.roomKey instanceof CryptoKey && /^[0-9a-f]{64}$/.test(v.accessToken))
}

/** Todas as conversas guardadas neste aparelho (a mais recente primeiro). */
export async function loadGuestAccesses(): Promise<StoredGuestAccess[]> {
  try {
    const list = ((await run('readonly', (store) => store.get(LIST_KEY))) as unknown[] | undefined) ?? []
    // Versão anterior guardava uma conversa só.
    const legacy = await run('readonly', (store) => store.get(KEY))
    const all = [...list, ...(legacy ? [legacy] : [])].filter(valid)
    const unique = new Map<string, StoredGuestAccess>()
    for (const item of all) if (!unique.has(item.roomId)) unique.set(item.roomId, item)
    return [...unique.values()].sort((a, b) => b.savedAt - a.savedAt)
  } catch {
    return []
  }
}

async function writeList(list: StoredGuestAccess[]): Promise<void> {
  await run('readwrite', (store) => store.put(list, LIST_KEY))
  await run('readwrite', (store) => store.delete(KEY))
}

export async function saveGuestAccess(access: Omit<StoredGuestAccess, 'savedAt'>): Promise<void> {
  try {
    const list = (await loadGuestAccesses()).filter((item) => item.roomId !== access.roomId)
    await writeList([{ ...access, savedAt: Date.now() }, ...list])
  } catch {
    // Sem IndexedDB (ex.: navegação anônima): vale só enquanto o app estiver aberto.
  }
}

export async function removeGuestAccess(roomId: string): Promise<void> {
  try {
    await writeList((await loadGuestAccesses()).filter((item) => item.roomId !== roomId))
  } catch {
    // nada guardado
  }
}

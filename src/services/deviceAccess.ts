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

export async function loadGuestAccess(): Promise<StoredGuestAccess | null> {
  try {
    const value = (await run('readonly', (store) => store.get(KEY))) as StoredGuestAccess | undefined
    return value && value.roomKey instanceof CryptoKey && /^[0-9a-f]{64}$/.test(value.accessToken) ? value : null
  } catch {
    return null
  }
}

export async function saveGuestAccess(access: Omit<StoredGuestAccess, 'savedAt'>): Promise<void> {
  try {
    await run('readwrite', (store) => store.put({ ...access, savedAt: Date.now() }, KEY))
  } catch {
    // Sem IndexedDB (ex.: navegação anônima): vale só enquanto o app estiver aberto.
  }
}

export async function clearGuestAccess(): Promise<void> {
  try {
    await run('readwrite', (store) => store.delete(KEY))
  } catch {
    // nada guardado
  }
}

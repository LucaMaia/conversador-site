import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { SessionProvider, useSession, type AdminSession, type RoomSession } from '../app/sessionContext.tsx'

// O chat real depende do Supabase; aqui testamos só a navegação de saída.
vi.mock('../hooks/useRoomChat.ts', () => ({
  useRoomChat: () => ({
    messages: [],
    status: { kind: 'ready' },
    expiresAt: null,
    hostAlias: null,
    connected: true,
    sendError: null,
    sendText: async () => {},
    sendImage: async () => {},
    sendAudio: async () => {},
    sendVideo: async () => {},
  }),
}))
vi.mock('../hooks/useServerClock.ts', () => ({ useServerClock: () => ({ now: new Date(), synced: true }) }))
vi.mock('../services/guestService.ts', () => ({ forgetRoom: vi.fn(async () => {}) }))
const markGuestRead = vi.fn()
vi.mock('../services/guestInbox.ts', () => ({ markGuestRead: (id: string) => markGuestRead(id) }))
vi.mock('../components/app/NotificationsToggle.tsx', () => ({ NotificationsBanner: () => null }))
vi.mock('../services/activityService.ts', () => ({ markRoomRead: vi.fn(async () => {}) }))
const deleteRoom = vi.fn(async (_roomId: string) => {})
const setHostAlias = vi.fn(async (..._args: [string, CryptoKey, string]) => 'Luca' as string | null)
vi.mock('../services/roomService.ts', () => ({
  deleteRoom: (roomId: string) => deleteRoom(roomId),
  setHostAlias: (roomId: string, key: CryptoKey, alias: string) => setHostAlias(roomId, key, alias),
}))

const { ChatPage } = await import('./ChatPage.tsx')

const fakeKey = {} as CryptoKey

function Seed({ admin, room }: { admin: AdminSession | null; room: RoomSession }) {
  const { setAdmin, setRoom, room: current } = useSession()
  if (!current) {
    queueMicrotask(() => {
      setAdmin(admin)
      setRoom(room)
    })
    return null
  }
  return <ChatPage />
}

function renderChat(role: 'admin' | 'guest') {
  const admin = role === 'admin' ? { userId: 'u', masterKey: fakeKey } : null
  render(
    <SessionProvider>
      <MemoryRouter initialEntries={['/conversa']}>
        <Routes>
          <Route path="/" element={<p>tela do código</p>} />
          <Route path="/admin" element={<p>lista de conversas</p>} />
          <Route path="/conversas" element={<p>lista do convidado</p>} />
          <Route path="/conversa" element={<Seed admin={admin} room={{ roomId: 'r', roomKey: fakeKey, role }} />} />
        </Routes>
      </MemoryRouter>
    </SessionProvider>,
  )
}

// Reproduz o instante em que a sessão da conversa já foi limpa, mas a rota
// ainda é /conversa (o React Router aplica a navegação depois).
function renderWithoutRoom(admin: AdminSession | null) {
  function SeedAdmin() {
    const { setAdmin, admin: current } = useSession()
    if (admin && !current) {
      queueMicrotask(() => setAdmin(admin))
      return null
    }
    return <ChatPage />
  }
  render(
    <SessionProvider>
      <MemoryRouter initialEntries={['/conversa']}>
        <Routes>
          <Route path="/" element={<p>tela do código</p>} />
          <Route path="/admin" element={<p>lista de conversas</p>} />
          <Route path="/conversa" element={<SeedAdmin />} />
        </Routes>
      </MemoryRouter>
    </SessionProvider>,
  )
}

describe('chat sem sessão de conversa', () => {
  it('admin desbloqueado é levado à lista de conversas', async () => {
    renderWithoutRoom({ userId: 'u', masterKey: fakeKey })
    expect(await screen.findByText('lista de conversas')).toBeInTheDocument()
  })

  it('sem admin, vai para a tela do código', async () => {
    renderWithoutRoom(null)
    expect(await screen.findByText('tela do código')).toBeInTheDocument()
  })
})

describe('saída do chat', () => {
  it('admin volta para a lista de conversas', async () => {
    renderChat('admin')
    const back = await screen.findByRole('button', { name: 'Voltar ao painel' })
    await act(async () => back.click())
    expect(await screen.findByText('lista de conversas')).toBeInTheDocument()
  })

  it('convidado vê o administrador como "Desconhecido" e não pode apagar', async () => {
    renderChat('guest')
    expect(await screen.findByText('Desconhecido')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Voltar ao painel' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Apagar conversa' })).not.toBeInTheDocument()
  })

  it('convidado volta para a lista de conversas e a conversa fica lida', async () => {
    renderChat('guest')
    const back = await screen.findByRole('button', { name: 'Voltar às conversas' })
    await act(async () => back.click())
    expect(await screen.findByText('lista do convidado')).toBeInTheDocument()
    expect(markGuestRead).toHaveBeenCalledWith('r')
  })
})

describe('nome do administrador para o convidado', () => {
  beforeEach(() => setHostAlias.mockClear())

  it('admin troca o nome com que aparece', async () => {
    renderChat('admin')
    const edit = await screen.findByRole('button', { name: /Aparece para a pessoa como/ })
    await act(async () => edit.click())
    const input = screen.getByRole('textbox', { name: 'Seu nome nesta conversa' })
    fireEvent.change(input, { target: { value: 'Luca' } })
    await act(async () => screen.getByRole('button', { name: 'Salvar' }).click())
    expect(setHostAlias).toHaveBeenCalledWith('r', fakeKey, 'Luca')
    expect(await screen.findByText('Aparece para a pessoa como “Luca”')).toBeInTheDocument()
  })
})

describe('apagar conversa pelo chat (só o admin)', () => {
  beforeEach(() => deleteRoom.mockReset())

  it('apaga pelo chat e pode voltar ao painel', async () => {
    deleteRoom.mockResolvedValueOnce(undefined)
    renderChat('admin')
    const trash = await screen.findByRole('button', { name: 'Apagar conversa' })
    await act(async () => trash.click())
    expect(screen.getByRole('alertdialog')).toHaveTextContent('para você e para a outra pessoa')
    expect(deleteRoom).not.toHaveBeenCalled()
    await act(async () => screen.getByRole('button', { name: 'Apagar' }).click())
    expect(deleteRoom).toHaveBeenCalledWith('r')
    expect(await screen.findByText('Conversa apagada')).toBeInTheDocument()
    const back = screen.getByRole('button', { name: 'Voltar ao painel' })
    await act(async () => back.click())
    expect(await screen.findByText('lista de conversas')).toBeInTheDocument()
  })

  it('cancelar não apaga nada', async () => {
    renderChat('admin')
    const trash = await screen.findByRole('button', { name: 'Apagar conversa' })
    await act(async () => trash.click())
    await act(async () => screen.getByRole('button', { name: 'Cancelar' }).click())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(deleteRoom).not.toHaveBeenCalled()
  })

  it('falha no servidor mostra o erro e mantém a conversa', async () => {
    deleteRoom.mockRejectedValueOnce(new Error('rede'))
    renderChat('admin')
    const trash = await screen.findByRole('button', { name: 'Apagar conversa' })
    await act(async () => trash.click())
    await act(async () => screen.getByRole('button', { name: 'Apagar' }).click())
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível apagar a conversa.')
    expect(screen.queryByText('Conversa apagada')).not.toBeInTheDocument()
  })
})

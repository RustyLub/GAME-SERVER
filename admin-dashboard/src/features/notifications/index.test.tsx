import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { apiFetch } from '@/lib/api'
import { NotificationsPage } from './index'

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }))

const announcement = {
  id: 'notice-1', category: 'update', titleRu: 'Обновление сайта', bodyRu: 'Новый раздел доступен.',
  titleEn: 'Site update', bodyEn: 'A new section is available.', href: '/news',
  createdAt: '2026-12-18T10:00:00.000Z',
}

describe('NotificationsPage', () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockImplementation(async (path, init) => {
      if (path === '/cms/notifications/announcements' && init?.method === 'POST') return { ok: true } as never
      return { announcements: [announcement] } as never
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('loads announcements and publishes a bilingual site notification', async () => {
    render(<NotificationsPage/>)
    expect(await screen.findByText('Обновление сайта')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Заголовок на русском'), { target: { value: 'Новый вайп' } })
    fireEvent.change(screen.getByLabelText('Title in English'), { target: { value: 'New wipe' } })
    fireEvent.change(screen.getByLabelText('Ссылка внутри сайта'), { target: { value: '/wipes' } })
    fireEvent.click(screen.getByRole('button', { name: 'Опубликовать' }))
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/cms/notifications/announcements', {
      method: 'POST',
      body: { category: 'update', titleRu: 'Новый вайп', bodyRu: '', titleEn: 'New wipe', bodyEn: '', href: '/wipes' },
    }))
    expect(await screen.findByText('Уведомление опубликовано. Оно появится в центре уведомлений пользователей.')).toBeInTheDocument()
  })
})

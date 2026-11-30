import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hasGrantedScopes, login } from '../auth/auth'
import { MODIFY_SCOPES } from '../config'
import { PlaylistActionSheet } from './PlaylistActionSheet'

vi.mock('../auth/auth', () => ({
  hasGrantedScopes: vi.fn(),
  login: vi.fn(),
}))

type SheetProps = Parameters<typeof PlaylistActionSheet>[0]

function renderSheet(props: Partial<SheetProps> = {}) {
  const onConfirm = vi.fn()
  const onClose = vi.fn()
  const allProps: SheetProps = {
    playlistName: 'My Mix',
    removableCount: 3,
    unremovableCount: 0,
    uriCount: 3,
    hidesFilteredAlbums: false,
    collaborative: false,
    pending: false,
    progress: null,
    onConfirm,
    onClose,
    ...props,
  }
  const result = render(<PlaylistActionSheet {...allProps} />)
  return {
    ...result,
    onConfirm,
    onClose,
    rerenderWith: (next: Partial<SheetProps>) =>
      result.rerender(<PlaylistActionSheet {...allProps} {...next} />),
  }
}

function dialog(): HTMLElement {
  return screen.getByRole('dialog')
}

async function goToConfirm() {
  await userEvent.click(
    within(dialog()).getByRole('button', { name: 'Remove all items' }),
  )
}

beforeEach(() => {
  vi.mocked(hasGrantedScopes).mockReset()
  vi.mocked(hasGrantedScopes).mockReturnValue(true)
  vi.mocked(login).mockReset()
  vi.mocked(login).mockResolvedValue()
})

describe('PlaylistActionSheet', () => {
  it('shows the playlist name as a modal dialog', () => {
    renderSheet()
    const sheet = screen.getByRole('dialog', { name: 'My Mix' })
    expect(sheet).toHaveAttribute('aria-modal', 'true')
    expect(
      within(sheet).getByRole('button', { name: 'Remove all items' }),
    ).toHaveFocus()
  })

  it('confirms and then removes', async () => {
    const { onConfirm, onClose } = renderSheet()
    await goToConfirm()

    const sheet = screen.getByRole('dialog', {
      name: 'Remove all items from “My Mix”?',
    })
    expect(sheet).toHaveAccessibleDescription(
      "3 items will be removed from this playlist. This can't be undone.",
    )
    expect(within(sheet).getByRole('button', { name: 'Cancel' })).toHaveFocus()
    expect(hasGrantedScopes).toHaveBeenCalledWith(MODIFY_SCOPES)

    await userEvent.click(
      within(sheet).getByRole('button', { name: 'Remove all' }),
    )

    expect(onConfirm).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('shows every optional line in order', async () => {
    renderSheet({
      removableCount: 1,
      unremovableCount: 2,
      hidesFilteredAlbums: true,
      collaborative: true,
    })
    await goToConfirm()
    expect(dialog()).toHaveAccessibleDescription(
      [
        '1 item will be removed from this playlist.',
        "2 items can't be removed by this app and will stay.",
        'This includes albums hidden by Following only.',
        'Items added by other people will be removed too.',
        "This can't be undone.",
      ].join(' '),
    )
  })

  it.each([
    [
      'unremovable items',
      { unremovableCount: 1 },
      "1 item can't be removed by this app and will stay.",
    ],
    [
      'albums hidden by the follow filter',
      { hidesFilteredAlbums: true },
      'This includes albums hidden by Following only.',
    ],
    [
      'a collaborative playlist',
      { collaborative: true },
      'Items added by other people will be removed too.',
    ],
  ])('adds a line only for %s', async (_label, props, line) => {
    renderSheet(props)
    await goToConfirm()
    expect(dialog()).toHaveAccessibleDescription(
      `3 items will be removed from this playlist. ${line} This can't be undone.`,
    )
  })

  it('closes with Cancel from the menu', async () => {
    const { onClose, onConfirm } = renderSheet()
    await userEvent.click(
      within(dialog()).getByRole('button', { name: 'Cancel' }),
    )
    expect(onClose).toHaveBeenCalledOnce()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('closes with Cancel from the confirmation', async () => {
    const { onClose, onConfirm } = renderSheet()
    await goToConfirm()
    await userEvent.click(
      within(dialog()).getByRole('button', { name: 'Cancel' }),
    )
    expect(onClose).toHaveBeenCalledOnce()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('closes with Escape and on backdrop tap', async () => {
    const { onClose } = renderSheet()
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledOnce()

    await userEvent.click(screen.getByTestId('sheet-backdrop'))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('cannot be closed while removing', async () => {
    const { onClose, onConfirm, rerenderWith } = renderSheet()
    await goToConfirm()
    rerenderWith({ pending: true })

    const sheet = dialog()
    const removing = within(sheet).getByRole('button', { name: 'Removing…' })
    expect(removing).toBeDisabled()
    expect(within(sheet).getByRole('button', { name: 'Cancel' })).toBeDisabled()

    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByTestId('sheet-backdrop'))
    await userEvent.click(removing)

    expect(onClose).not.toHaveBeenCalled()
    expect(onConfirm).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('shows only “Removing…” for a single chunk', async () => {
    const { rerenderWith } = renderSheet({
      removableCount: 120,
      uriCount: 100,
    })
    await goToConfirm()
    rerenderWith({ pending: true, progress: { removed: 0, total: 100 } })
    expect(
      within(dialog()).getByRole('button', { name: 'Removing…' }),
    ).toBeInTheDocument()
  })

  it('shows the percentage of URIs sent for several chunks', async () => {
    const { rerenderWith } = renderSheet({
      removableCount: 200,
      uriCount: 150,
    })
    await goToConfirm()

    rerenderWith({ pending: true, progress: null })
    expect(
      within(dialog()).getByRole('button', { name: 'Removing… 0%' }),
    ).toBeInTheDocument()

    rerenderWith({ pending: true, progress: { removed: 100, total: 150 } })
    expect(
      within(dialog()).getByRole('button', { name: 'Removing… 66%' }),
    ).toBeInTheDocument()
  })

  it('asks to log in again instead of removing without the scopes', async () => {
    vi.mocked(hasGrantedScopes).mockReturnValue(false)
    const { onConfirm } = renderSheet()
    await goToConfirm()

    const sheet = screen.getByRole('dialog', {
      name: 'Editing playlists needs extra permission',
    })
    const loginButton = within(sheet).getByRole('button', {
      name: 'Log in again',
    })
    expect(loginButton).toHaveFocus()
    expect(
      within(sheet).queryByRole('button', { name: 'Remove all' }),
    ).not.toBeInTheDocument()

    await userEvent.click(loginButton)

    expect(login).toHaveBeenCalledOnce()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('disables removal when nothing can be removed', async () => {
    const { onConfirm } = renderSheet({
      removableCount: 0,
      unremovableCount: 2,
      uriCount: 0,
    })
    const item = within(dialog()).getByRole('button', {
      name: 'Remove all items',
    })
    expect(item).toBeDisabled()
    expect(item).toHaveAccessibleDescription('Nothing this app can remove')
    expect(
      within(dialog()).getByRole('button', { name: 'Cancel' }),
    ).toHaveFocus()

    await userEvent.click(item)

    expect(hasGrantedScopes).not.toHaveBeenCalled()
    expect(onConfirm).not.toHaveBeenCalled()
  })
})

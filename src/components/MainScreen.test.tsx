import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hasGrantedScopes, logout } from '../auth/auth'
import {
  ApiError,
  ForbiddenError,
  PartialRemovalError,
  QuotaExceededError,
} from '../errors'
import type { PlaylistContents } from '../domain/types'
import { createQueryClient } from '../hooks/queryClient'
import {
  checkLibraryContains,
  getMe,
  getMyPlaylists,
  getPlaylistItems,
  removePlaylistItems,
} from '../spotify/endpoints'
import type {
  SpotifyPlaylistItem,
  SpotifySimplifiedPlaylist,
} from '../spotify/types'
import { MainScreen } from './MainScreen'
import { OFFLINE_MESSAGE } from './states/describeError'

vi.mock('../auth/auth', () => ({
  hasGrantedScopes: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
}))

vi.mock('../spotify/endpoints', () => ({
  REMOVE_ITEMS_CHUNK_SIZE: 100,
  getMe: vi.fn(),
  getMyPlaylists: vi.fn(),
  getPlaylistItems: vi.fn(),
  checkLibraryContains: vi.fn(),
  removePlaylistItems: vi.fn(),
}))

function playlist(
  id: string,
  name: string,
  ownerId: string,
  collaborative = false,
): SpotifySimplifiedPlaylist {
  return {
    id,
    name,
    uri: `spotify:playlist:${id}`,
    collaborative,
    owner: { id: ownerId, display_name: ownerId },
    images: [],
    items: { href: '', total: 3 },
  }
}

function entry(
  albumId: string,
  albumName: string,
  trackId: string,
): SpotifyPlaylistItem {
  return {
    is_local: false,
    item: {
      type: 'track',
      uri: `spotify:track:${trackId}`,
      album: {
        id: albumId,
        name: albumName,
        uri: `spotify:album:${albumId}`,
        images: [],
        artists: [{ id: `art-${albumId}`, name: `Artist ${albumId}` }],
        total_tracks: 10,
      },
    },
  }
}

const PLAYLISTS = [
  playlist('mine', 'My Mix', 'me'),
  playlist('collab', 'Shared Collab', 'friend', true),
]

const MINE_ITEMS = [
  entry('albA', 'Album A', 't1'),
  entry('albB', 'Album B', 't2'),
  entry('albA', 'Album A', 't3'),
]

const COLLAB_ITEMS = [
  entry('albA', 'Album A', 't1'),
  entry('albC', 'Album C', 't4'),
]

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

let queryClient: QueryClient

function renderMain(search = '?playlist=mine') {
  history.replaceState(null, '', `/${search}`)
  queryClient = createQueryClient(logout)
  return render(
    <QueryClientProvider client={queryClient}>
      <MainScreen />
    </QueryClientProvider>,
  )
}

function navigate(search: string) {
  act(() => {
    history.pushState(null, '', `/${search}`)
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
}

function actionsButton(albumName: string): HTMLElement {
  return screen.getByRole('button', { name: `More actions for ${albumName}` })
}

async function waitForList() {
  await screen.findAllByRole('img', { name: 'Not saved' })
  await waitFor(() => expect(actionsButton('Album A')).toBeEnabled())
}

async function openSheet(albumName: string): Promise<HTMLElement> {
  await userEvent.click(actionsButton(albumName))
  return screen.getByRole('dialog', { name: albumName })
}

async function openConfirm(albumName: string): Promise<HTMLElement> {
  const sheet = await openSheet(albumName)
  await userEvent.click(
    within(sheet).getByRole('button', { name: 'Remove album from playlist' }),
  )
  return screen.getByRole('dialog')
}

async function removeAlbum(albumName: string) {
  const sheet = await openConfirm(albumName)
  await userEvent.click(within(sheet).getByRole('button', { name: 'Remove' }))
}

const SUCCESS_TEXT = /^Removed \d+ tracks? from “.+”$/

async function findSuccessBanner(): Promise<HTMLElement> {
  const text = await screen.findByText(SUCCESS_TEXT)
  const banner = text.closest<HTMLElement>('[role="status"]')
  expect(banner).not.toBeNull()
  return banner!
}

async function findAlertBanner(text: string | RegExp): Promise<HTMLElement> {
  const element = await screen.findByText(text)
  const banner = element.closest<HTMLElement>('[role="alert"]')
  expect(banner).not.toBeNull()
  return banner!
}

function querySuccessBanner(): HTMLElement | null {
  return screen.queryByText(SUCCESS_TEXT)
}

function albumLinks(): string[] {
  return screen
    .queryAllByRole('link')
    .map((link) => link.getAttribute('href') ?? '')
}

function albumCount(): HTMLElement {
  return screen.getByText(
    (_, element) =>
      element?.tagName === 'P' &&
      /^\d+ \/ \d+ albums$/.test(element.textContent ?? ''),
  )
}

function moreButton(): HTMLElement {
  return screen.getByRole('button', { name: 'More' })
}

async function waitForMore() {
  await waitFor(() => expect(moreButton()).toBeEnabled())
}

async function openPlaylistSheet(): Promise<HTMLElement> {
  await userEvent.click(moreButton())
  return screen.getByRole('dialog')
}

async function openRemoveAll(): Promise<HTMLElement> {
  const sheet = await openPlaylistSheet()
  await userEvent.click(
    within(sheet).getByRole('button', { name: 'Remove all items' }),
  )
  return screen.getByRole('dialog', { name: /^Remove all items from “.+”\?$/ })
}

async function removeAll() {
  const sheet = await openRemoveAll()
  await userEvent.click(
    within(sheet).getByRole('button', { name: 'Remove all' }),
  )
}

function episode(id: string): SpotifyPlaylistItem {
  return {
    is_local: false,
    item: { type: 'episode', uri: `spotify:episode:${id}` },
  }
}

function localFile(name: string): SpotifyPlaylistItem {
  return {
    is_local: true,
    item: { type: 'track', uri: `spotify:local:::${name}:100`, is_local: true },
  }
}

function manyTracks(count: number, prefix = 'big'): SpotifyPlaylistItem[] {
  return Array.from({ length: count }, (_, i) =>
    entry('albBig', 'Big Album', `${prefix}${i}`),
  )
}

function followArtists(...ids: string[]) {
  vi.mocked(checkLibraryContains).mockImplementation(async (uris) =>
    uris.map((uri) => ids.some((id) => uri === `spotify:artist:${id}`)),
  )
}

function artistChecks(): (readonly string[])[] {
  return vi
    .mocked(checkLibraryContains)
    .mock.calls.map(([uris]) => uris)
    .filter((uris) => uris.some((uri) => uri.startsWith('spotify:artist:')))
}

async function turnOnFollowFilter(count: RegExp) {
  await userEvent.click(screen.getByRole('button', { name: 'Following only' }))
  await waitFor(() => expect(albumCount()).toHaveTextContent(count))
}

type RemovalCall = {
  uris: readonly string[]
  onProgress?: (removed: number, total: number) => void
  done: Deferred<void>
}

function controlRemovals(): RemovalCall[] {
  const calls: RemovalCall[] = []
  vi.mocked(removePlaylistItems).mockImplementation((_id, uris, options) => {
    const done = deferred<void>()
    calls.push({ uris, onProgress: options?.onProgress, done })
    return done.promise
  })
  return calls
}

beforeEach(() => {
  vi.mocked(logout).mockReset()
  vi.mocked(hasGrantedScopes).mockReturnValue(true)
  vi.mocked(getMe).mockResolvedValue({
    id: 'me',
    display_name: 'Me',
    uri: 'spotify:user:me',
  })
  vi.mocked(getMyPlaylists).mockResolvedValue(PLAYLISTS)
  vi.mocked(getPlaylistItems).mockReset()
  vi.mocked(getPlaylistItems).mockImplementation(async (id) =>
    id === 'collab' ? COLLAB_ITEMS : MINE_ITEMS,
  )
  vi.mocked(checkLibraryContains).mockReset()
  vi.mocked(checkLibraryContains).mockImplementation(async (uris) =>
    uris.map(() => false),
  )
  vi.mocked(removePlaylistItems).mockReset()
  vi.mocked(removePlaylistItems).mockResolvedValue()
})

afterEach(() => {
  queryClient.clear()
  history.replaceState(null, '', '/')
  Reflect.deleteProperty(navigator, 'onLine')
})

function setOnline(value: boolean) {
  act(() => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => value,
    })
    window.dispatchEvent(new Event(value ? 'online' : 'offline'))
  })
}

describe('follow filter', () => {
  it('checks the artists of each playlist separately', async () => {
    followArtists('art-albA', 'art-albC')
    renderMain()
    await waitForList()
    await turnOnFollowFilter(/^1 \/ 2/)

    navigate('?playlist=collab')

    await waitFor(() =>
      expect(albumLinks()).toEqual([
        'https://open.spotify.com/album/albA',
        'https://open.spotify.com/album/albC',
      ]),
    )
    await waitFor(() =>
      expect(artistChecks()).toEqual([
        ['spotify:artist:art-albA', 'spotify:artist:art-albB'],
        ['spotify:artist:art-albA', 'spotify:artist:art-albC'],
      ]),
    )
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Following only' }),
      ).toHaveAttribute('aria-busy', 'false'),
    )
    expect(albumCount()).toHaveTextContent(/^2 \/ 2/)
  })

  it('does not check again after removing an album', async () => {
    followArtists('art-albA')
    renderMain()
    await waitForList()
    await turnOnFollowFilter(/^1 \/ 2/)

    await removeAlbum('Album A')

    await findSuccessBanner()
    expect(
      screen.getByText('No albums by artists you follow'),
    ).toBeInTheDocument()
    expect(artistChecks()).toHaveLength(1)
  })

  it('keeps filtering while a reload checks the artists again', async () => {
    followArtists('art-albA')
    renderMain()
    await waitForList()
    await turnOnFollowFilter(/^1 \/ 2/)
    const recheck = deferred<boolean[]>()
    vi.mocked(checkLibraryContains).mockImplementation((uris) =>
      uris[0].startsWith('spotify:artist:')
        ? recheck.promise
        : Promise.resolve(uris.map(() => false)),
    )

    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))

    await waitFor(() => expect(artistChecks()).toHaveLength(2))
    expect(albumLinks()).toEqual(['https://open.spotify.com/album/albA'])

    await act(async () => recheck.resolve([false, true]))

    await waitFor(() =>
      expect(albumLinks()).toEqual(['https://open.spotify.com/album/albB']),
    )
    expect(artistChecks()).toHaveLength(2)
  })

  it('shows an error and retries when the check fails', async () => {
    renderMain()
    await waitForList()
    vi.mocked(checkLibraryContains).mockRejectedValueOnce(new ApiError(500))
    await userEvent.click(
      screen.getByRole('button', { name: 'Following only' }),
    )
    const retry = await screen.findByRole('button', { name: 'Retry' })
    followArtists('art-albB')

    await userEvent.click(retry)

    await waitFor(() =>
      expect(albumLinks()).toEqual(['https://open.spotify.com/album/albB']),
    )
  })
})

describe('removing an album', () => {
  it('removes the album from the shown playlist only', async () => {
    renderMain()
    await waitForList()
    expect(checkLibraryContains).toHaveBeenCalledOnce()

    await removeAlbum('Album A')

    const status = await findSuccessBanner()
    expect(status).toHaveTextContent('Removed 2 tracks from “My Mix”')
    expect(removePlaylistItems).toHaveBeenCalledOnce()
    expect(removePlaylistItems).toHaveBeenCalledWith(
      'mine',
      ['spotify:track:t1', 'spotify:track:t3'],
      { onProgress: undefined },
    )
    expect(
      queryClient.getQueryData<PlaylistContents>(['playlistAlbums', 'mine']),
    ).toEqual({
      albums: [expect.objectContaining({ id: 'albB' })],
      removableItemUris: ['spotify:track:t2'],
      unremovableCount: 0,
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(albumLinks()).toEqual(['https://open.spotify.com/album/albB'])
    expect(albumCount()).toHaveTextContent(/^1 \/ 1 albums$/)
    expect(getPlaylistItems).toHaveBeenCalledOnce()
    expect(checkLibraryContains).toHaveBeenCalledOnce()
    expect(screen.getByRole('main')).toHaveFocus()
  })

  it('sends a single removal when Remove is tapped twice quickly', async () => {
    const removal = deferred<void>()
    vi.mocked(removePlaylistItems).mockReturnValue(removal.promise)
    renderMain()
    await waitForList()
    const sheet = await openConfirm('Album A')
    const remove = within(sheet).getByRole('button', { name: 'Remove' })

    act(() => {
      remove.click()
      remove.click()
    })
    await act(async () => removal.resolve())

    await findSuccessBanner()
    expect(removePlaylistItems).toHaveBeenCalledOnce()
  })

  it('allows another removal after a failed one', async () => {
    vi.mocked(removePlaylistItems).mockRejectedValueOnce(new ApiError(400))
    renderMain()
    await waitForList()
    await removeAlbum('Album A')
    await findAlertBanner(/^Couldn't remove the album/)

    await removeAlbum('Album A')

    await findSuccessBanner()
    expect(removePlaylistItems).toHaveBeenCalledTimes(2)
  })

  it('inserts the message into a live region that was already mounted', async () => {
    renderMain()
    await waitForList()
    const status = screen.getByRole('status')
    expect(status).toBeEmptyDOMElement()
    expect(
      screen.queryByRole('button', { name: 'Dismiss' }),
    ).not.toBeInTheDocument()

    await removeAlbum('Album A')

    expect(await findSuccessBanner()).toBe(status)
  })

  it('shows the banner after removing the last album', async () => {
    vi.mocked(getPlaylistItems).mockResolvedValue([
      entry('albA', 'Album A', 't1'),
    ])
    renderMain()
    await waitForList()

    await removeAlbum('Album A')

    expect(
      await screen.findByText('This playlist has no albums to show'),
    ).toBeInTheDocument()
    expect(screen.getByText('Removed 1 track from “My Mix”')).toBeVisible()
  })

  it('does not send a removal when the playlist changes with the sheet open', async () => {
    renderMain()
    await waitForList()
    await openConfirm('Album A')

    navigate('?playlist=collab')

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await screen.findByRole('link', { name: /Album C/ })
    expect(removePlaylistItems).not.toHaveBeenCalled()
  })

  it('shows neither the sheet nor the banner after A → B → A', async () => {
    renderMain()
    await waitForList()
    await openConfirm('Album A')

    navigate('?playlist=collab')
    navigate('?playlist=mine')

    await screen.findByRole('link', { name: /Album A/ })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(removePlaylistItems).not.toHaveBeenCalled()

    await waitFor(() => expect(actionsButton('Album B')).toBeEnabled())
    await removeAlbum('Album B')
    await findSuccessBanner()

    navigate('?playlist=collab')
    expect(querySuccessBanner()).not.toBeInTheDocument()
    navigate('?playlist=mine')
    expect(querySuccessBanner()).not.toBeInTheDocument()
  })

  it('keeps the success off another playlist but updates the original cache', async () => {
    const removal = deferred<void>()
    vi.mocked(removePlaylistItems).mockReturnValue(removal.promise)
    renderMain()
    await waitForList()
    await removeAlbum('Album A')
    expect(removePlaylistItems).toHaveBeenCalledWith(
      'mine',
      expect.anything(),
      expect.anything(),
    )

    navigate('?playlist=collab')
    await screen.findByRole('link', { name: /Album C/ })
    await act(async () => removal.resolve())

    expect(querySuccessBanner()).not.toBeInTheDocument()
    expect(albumLinks()).toEqual([
      'https://open.spotify.com/album/albA',
      'https://open.spotify.com/album/albC',
    ])
    expect(
      queryClient
        .getQueryData<PlaylistContents>(['playlistAlbums', 'mine'])
        ?.albums.map((album) => album.id),
    ).toEqual(['albB'])
    expect(
      queryClient
        .getQueryData<PlaylistContents>(['playlistAlbums', 'collab'])
        ?.albums.map((album) => album.id),
    ).toEqual(['albA', 'albC'])

    navigate('?playlist=mine')
    await waitFor(() =>
      expect(albumLinks()).toEqual(['https://open.spotify.com/album/albB']),
    )
    expect(querySuccessBanner()).not.toBeInTheDocument()

    vi.mocked(removePlaylistItems).mockResolvedValue()
    await removeAlbum('Album B')
    await findSuccessBanner()
    expect(removePlaylistItems).toHaveBeenCalledTimes(2)
  })

  it('disables the actions while the playlist is refetching', async () => {
    renderMain()
    await waitForList()
    const refetch = deferred<SpotifyPlaylistItem[]>()
    vi.mocked(getPlaylistItems).mockReturnValue(refetch.promise)

    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))

    await waitFor(() => expect(actionsButton('Album A')).toBeDisabled())
    expect(actionsButton('Album B')).toBeDisabled()

    await act(async () => refetch.resolve(MINE_ITEMS))
    await waitFor(() => expect(actionsButton('Album A')).toBeEnabled())
  })

  it('cancels a refetch that started before the removal', async () => {
    renderMain()
    await waitForList()
    const sheet = await openConfirm('Album A')
    const refetch = deferred<SpotifyPlaylistItem[]>()
    vi.mocked(getPlaylistItems).mockReturnValue(refetch.promise)
    act(() => {
      void queryClient.invalidateQueries({
        queryKey: ['playlistAlbums', 'mine'],
      })
    })

    await userEvent.click(within(sheet).getByRole('button', { name: 'Remove' }))
    await findSuccessBanner()
    await act(async () => refetch.resolve(MINE_ITEMS))

    expect(albumLinks()).toEqual(['https://open.spotify.com/album/albB'])
  })

  it('cancels a refetch that started during the removal', async () => {
    const removal = deferred<void>()
    vi.mocked(removePlaylistItems).mockReturnValue(removal.promise)
    renderMain()
    await waitForList()
    await removeAlbum('Album A')
    const refetch = deferred<SpotifyPlaylistItem[]>()
    vi.mocked(getPlaylistItems).mockReturnValue(refetch.promise)
    act(() => {
      void queryClient.invalidateQueries({
        queryKey: ['playlistAlbums', 'mine'],
      })
    })

    await act(async () => removal.resolve())
    await findSuccessBanner()
    await act(async () => refetch.resolve(MINE_ITEMS))

    expect(albumLinks()).toEqual(['https://open.spotify.com/album/albB'])
  })

  it('reports a forbidden playlist without refetching', async () => {
    vi.mocked(removePlaylistItems).mockRejectedValue(
      new ForbiddenError('resource'),
    )
    renderMain()
    await waitForList()

    await removeAlbum('Album A')

    await findAlertBanner("You can't edit this playlist")
    expect(
      screen.queryByRole('button', { name: 'Log in again' }),
    ).not.toBeInTheDocument()
    expect(getPlaylistItems).toHaveBeenCalledOnce()
    expect(albumLinks()).toHaveLength(2)
  })

  it.each([
    ['a client error', new ApiError(400), false],
    ['the quota running out', new QuotaExceededError(), false],
    ['a server error', new ApiError(502), true],
    ['broken JSON on success', new ApiError(200), true],
    ['an unknown error', new Error('boom'), true],
  ])('handles %s', async (_label, error, refetches) => {
    vi.mocked(removePlaylistItems).mockRejectedValue(error)
    renderMain()
    await waitForList()

    await removeAlbum('Album A')

    await findAlertBanner(
      refetches
        ? /^The removal may not have completed \(.+\)$/
        : /^Couldn't remove the album \(.+\)$/,
    )
    if (refetches) {
      await waitFor(() => expect(getPlaylistItems).toHaveBeenCalledTimes(2))
    } else {
      expect(getPlaylistItems).toHaveBeenCalledOnce()
    }
  })

  it('reports a partial removal and refetches', async () => {
    vi.mocked(removePlaylistItems).mockRejectedValue(
      new PartialRemovalError(1, undefined, { cause: new ApiError(500) }),
    )
    renderMain()
    await waitForList()

    await removeAlbum('Album A')

    await findAlertBanner(
      "Only some tracks were removed (Couldn't load data from Spotify)",
    )
    await waitFor(() => expect(getPlaylistItems).toHaveBeenCalledTimes(2))
  })

  it('moves focus to the main area when the refetch disables the button', async () => {
    vi.mocked(removePlaylistItems).mockRejectedValue(new ApiError(502))
    renderMain()
    await waitForList()
    const refetch = deferred<SpotifyPlaylistItem[]>()
    vi.mocked(getPlaylistItems).mockReturnValue(refetch.promise)

    await removeAlbum('Album A')

    await findAlertBanner(/^The removal may not have completed/)
    expect(actionsButton('Album A')).toBeDisabled()
    expect(screen.getByRole('main')).toHaveFocus()
    await act(async () => refetch.resolve(MINE_ITEMS))
  })

  it('returns focus to the actions button when the sheet is canceled', async () => {
    renderMain()
    await waitForList()
    const sheet = await openSheet('Album B')

    await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(actionsButton('Album B')).toHaveFocus()
  })

  it('dismisses the banner with its button', async () => {
    renderMain()
    await waitForList()
    await removeAlbum('Album A')
    const status = await findSuccessBanner()

    await userEvent.click(
      within(status).getByRole('button', { name: 'Dismiss' }),
    )

    expect(querySuccessBanner()).not.toBeInTheDocument()
  })

  it('dismisses the banner on reload', async () => {
    renderMain()
    await waitForList()
    await removeAlbum('Album A')
    await findSuccessBanner()

    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))

    expect(querySuccessBanner()).not.toBeInTheDocument()
  })

  it('offers the actions on a collaborative playlist', async () => {
    renderMain('?playlist=collab')
    await screen.findByRole('link', { name: /Album C/ })
    expect(actionsButton('Album C')).toBeInTheDocument()
  })

  it('hides the actions when the playlist is not in the list', async () => {
    renderMain('?playlist=unknown')
    await screen.findAllByRole('img', { name: 'Not saved' })
    expect(albumLinks()).toHaveLength(2)
    expect(
      screen.queryByRole('button', { name: /^More actions for/ }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'More' }),
    ).not.toBeInTheDocument()
  })
})

describe('removing all items', () => {
  it('empties the playlist, then refetches only its items', async () => {
    renderMain()
    await waitForList()
    const refetch = deferred<SpotifyPlaylistItem[]>()
    vi.mocked(getPlaylistItems).mockReturnValue(refetch.promise)

    await removeAll()

    const status = await screen.findByText('Removed 3 items from “My Mix”')
    expect(status.closest('[role="status"]')).not.toBeNull()
    expect(removePlaylistItems).toHaveBeenCalledOnce()
    expect(removePlaylistItems).toHaveBeenCalledWith(
      'mine',
      ['spotify:track:t1', 'spotify:track:t2', 'spotify:track:t3'],
      { onProgress: expect.any(Function) },
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveFocus()
    expect(
      queryClient.getQueryData<PlaylistContents>(['playlistAlbums', 'mine']),
    ).toEqual({ albums: [], removableItemUris: [], unremovableCount: 0 })
    expect(albumLinks()).toEqual([])
    await waitFor(() => expect(getPlaylistItems).toHaveBeenCalledTimes(2))
    expect(moreButton()).toBeDisabled()

    await act(async () => refetch.resolve([]))

    expect(
      await screen.findByText('This playlist has no albums to show'),
    ).toBeInTheDocument()
    expect(getPlaylistItems).toHaveBeenCalledTimes(2)
    expect(getMyPlaylists).toHaveBeenCalledOnce()
    expect(screen.getByText('Removed 3 items from “My Mix”')).toBeVisible()
  })

  it('keeps the banner and offers Retry when the refetch fails', async () => {
    renderMain()
    await waitForList()
    const refetch = deferred<SpotifyPlaylistItem[]>()
    vi.mocked(getPlaylistItems).mockReturnValue(refetch.promise)

    await removeAll()
    await screen.findByText('Removed 3 items from “My Mix”')
    await act(async () => refetch.reject(new ApiError(500)))

    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(screen.getByText('Removed 3 items from “My Mix”')).toBeVisible()

    vi.mocked(getPlaylistItems).mockResolvedValue([])
    await userEvent.click(retry)

    expect(
      await screen.findByText('This playlist has no albums to show'),
    ).toBeInTheDocument()
    expect(getPlaylistItems).toHaveBeenCalledTimes(3)
  })

  it('sends the deduplicated URIs snapshotted when the sheet opened', async () => {
    vi.mocked(getPlaylistItems).mockResolvedValue([
      entry('albA', 'Album A', 't1'),
      entry('albB', 'Album B', 't2'),
      entry('albA', 'Album A', 't1'),
    ])
    renderMain()
    await waitForMore()
    const sheet = await openRemoveAll()
    expect(sheet).toHaveAccessibleDescription(
      "3 items will be removed from this playlist. This can't be undone.",
    )
    act(() => {
      queryClient.setQueryData<PlaylistContents>(['playlistAlbums', 'mine'], {
        albums: [],
        removableItemUris: ['spotify:track:other'],
        unremovableCount: 0,
      })
    })

    await userEvent.click(
      within(sheet).getByRole('button', { name: 'Remove all' }),
    )

    await screen.findByText('Removed 3 items from “My Mix”')
    expect(removePlaylistItems).toHaveBeenCalledWith(
      'mine',
      ['spotify:track:t1', 'spotify:track:t2'],
      expect.anything(),
    )
  })

  it('mentions the follow filter and other people on a shared playlist', async () => {
    renderMain('?playlist=collab')
    await screen.findByRole('link', { name: /Album C/ })
    await waitForMore()
    await userEvent.click(
      screen.getByRole('button', { name: 'Following only' }),
    )
    await screen.findByText('No albums by artists you follow')

    const sheet = await openRemoveAll()

    expect(sheet).toHaveAccessibleDescription(
      [
        '2 items will be removed from this playlist.',
        'This includes albums hidden by Following only.',
        'Items added by other people will be removed too.',
        "This can't be undone.",
      ].join(' '),
    )
  })

  it('warns the owner of a collaborative playlist about other people', async () => {
    vi.mocked(getMyPlaylists).mockResolvedValue([
      ...PLAYLISTS,
      playlist('ownCollab', 'Own Collab', 'me', true),
    ])
    renderMain('?playlist=ownCollab')
    await waitForMore()

    const sheet = await openRemoveAll()

    expect(sheet).toHaveAccessibleDescription(
      [
        '3 items will be removed from this playlist.',
        'Items added by other people will be removed too.',
        "This can't be undone.",
      ].join(' '),
    )
  })

  it('does not mention the follow filter when it hides nothing', async () => {
    followArtists('art-albA', 'art-albB')
    renderMain()
    await waitForList()
    await userEvent.click(
      screen.getByRole('button', { name: 'Following only' }),
    )
    await waitFor(() => expect(albumCount()).toHaveTextContent(/^2 \/ 2/))
    await waitForMore()

    const sheet = await openRemoveAll()

    expect(sheet).toHaveAccessibleDescription(
      "3 items will be removed from this playlist. This can't be undone.",
    )
  })

  it('mentions the follow filter when it hides albums', async () => {
    followArtists('art-albA')
    renderMain()
    await waitForList()
    await userEvent.click(
      screen.getByRole('button', { name: 'Following only' }),
    )
    await waitFor(() => expect(albumCount()).toHaveTextContent(/^1 \/ 2/))
    await waitForMore()

    const sheet = await openRemoveAll()

    expect(sheet).toHaveAccessibleDescription(
      [
        '3 items will be removed from this playlist.',
        'This includes albums hidden by Following only.',
        "This can't be undone.",
      ].join(' '),
    )
  })

  it('disables More while offline', async () => {
    renderMain()
    await waitForList()

    setOnline(false)

    expect(await screen.findByText(OFFLINE_MESSAGE)).toBeInTheDocument()
    expect(moreButton()).toBeDisabled()

    setOnline(true)

    await waitForList()
    expect(moreButton()).toBeEnabled()
  })

  it('disables More when reloading the playlist fails', async () => {
    renderMain()
    await waitForList()
    vi.mocked(getPlaylistItems).mockRejectedValue(new ApiError(500))

    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))

    await screen.findByRole('button', { name: 'Retry' })
    expect(moreButton()).toBeDisabled()

    vi.mocked(getPlaylistItems).mockResolvedValue(MINE_ITEMS)
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))

    await waitForList()
    expect(moreButton()).toBeEnabled()
  })

  it('sends a single removal when Remove all is tapped twice quickly', async () => {
    const removal = deferred<void>()
    vi.mocked(removePlaylistItems).mockReturnValue(removal.promise)
    renderMain()
    await waitForList()
    const sheet = await openRemoveAll()
    const remove = within(sheet).getByRole('button', { name: 'Remove all' })

    act(() => {
      remove.click()
      remove.click()
    })
    await act(async () => removal.resolve())

    await screen.findByText('Removed 3 items from “My Mix”')
    expect(removePlaylistItems).toHaveBeenCalledOnce()
  })

  it('disables More while the playlist is refetching', async () => {
    renderMain()
    await waitForList()
    expect(moreButton()).toHaveAttribute('aria-haspopup', 'dialog')
    const refetch = deferred<SpotifyPlaylistItem[]>()
    vi.mocked(getPlaylistItems).mockReturnValue(refetch.promise)

    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))

    await waitFor(() => expect(moreButton()).toBeDisabled())
    await act(async () => refetch.resolve(MINE_ITEMS))
    await waitForMore()
  })

  it('removes an episodes-only playlist', async () => {
    vi.mocked(getPlaylistItems).mockResolvedValue([
      episode('e1'),
      episode('e2'),
    ])
    renderMain()
    expect(
      await screen.findByText('This playlist has no albums to show'),
    ).toBeInTheDocument()
    expect(
      screen.queryByText(/can't be shown or removed/),
    ).not.toBeInTheDocument()
    await waitForMore()

    await removeAll()

    await screen.findByText('Removed 2 items from “My Mix”')
    expect(removePlaylistItems).toHaveBeenCalledWith(
      'mine',
      ['spotify:episode:e1', 'spotify:episode:e2'],
      expect.anything(),
    )
  })

  it('explains a playlist with nothing this app can remove', async () => {
    vi.mocked(getPlaylistItems).mockResolvedValue([
      localFile('a'),
      localFile('b'),
    ])
    renderMain()
    expect(
      await screen.findByText('This playlist has no albums to show'),
    ).toBeInTheDocument()
    expect(
      screen.getByText("2 items can't be shown or removed by this app"),
    ).toBeInTheDocument()
    await waitForMore()

    const sheet = await openPlaylistSheet()
    const item = within(sheet).getByRole('button', {
      name: 'Remove all items',
    })
    expect(item).toBeDisabled()
    expect(item).toHaveAccessibleDescription('Nothing this app can remove')
  })

  it('sends only the remaining URIs after removing an album', async () => {
    renderMain()
    await waitForList()
    await removeAlbum('Album A')
    await findSuccessBanner()
    await waitForMore()

    const sheet = await openRemoveAll()
    expect(sheet).toHaveAccessibleDescription(
      "1 item will be removed from this playlist. This can't be undone.",
    )
    await userEvent.click(
      within(sheet).getByRole('button', { name: 'Remove all' }),
    )

    await screen.findByText('Removed 1 item from “My Mix”')
    expect(removePlaylistItems).toHaveBeenLastCalledWith(
      'mine',
      ['spotify:track:t2'],
      expect.anything(),
    )
  })

  it('shows a global success banner after navigating away', async () => {
    const removal = deferred<void>()
    vi.mocked(removePlaylistItems).mockReturnValue(removal.promise)
    renderMain()
    await waitForList()
    await removeAll()

    navigate('?playlist=collab')
    await screen.findByRole('link', { name: /Album C/ })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    const focused = document.activeElement
    await act(async () => removal.resolve())

    const text = await screen.findByText('Removed 3 items from “My Mix”')
    expect(text.closest('[role="status"]')).not.toBeNull()
    expect(document.activeElement).toBe(focused)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(
      queryClient.getQueryData<PlaylistContents>(['playlistAlbums', 'mine'])
        ?.albums,
    ).toEqual([])
    expect(albumLinks()).toEqual([
      'https://open.spotify.com/album/albA',
      'https://open.spotify.com/album/albC',
    ])
  })

  it('shows a global failure banner after navigating away', async () => {
    const removal = deferred<void>()
    vi.mocked(removePlaylistItems).mockReturnValue(removal.promise)
    renderMain()
    await waitForList()
    await removeAll()

    navigate('?playlist=collab')
    await screen.findByRole('link', { name: /Album C/ })
    const focused = document.activeElement
    await act(async () => removal.reject(new ApiError(400)))

    await findAlertBanner(/^Couldn't remove the items from “My Mix” \(.+\)$/)
    expect(document.activeElement).toBe(focused)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows a single-chunk removal without a percentage', async () => {
    const calls = controlRemovals()
    renderMain()
    await waitForList()
    await removeAll()

    expect(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Removing…',
      }),
    ).toBeDisabled()
    await act(async () => calls[0].done.resolve())
  })

  it('shows the percentage of URIs sent and resets it for the next run', async () => {
    const items = [...manyTracks(150), ...manyTracks(50)]
    vi.mocked(getPlaylistItems).mockResolvedValue(items)
    const calls = controlRemovals()
    renderMain()
    await waitForMore()

    const sheet = await openRemoveAll()
    expect(sheet).toHaveAccessibleDescription(
      "200 items will be removed from this playlist. This can't be undone.",
    )
    await userEvent.click(
      within(sheet).getByRole('button', { name: 'Remove all' }),
    )
    expect(calls[0].uris).toHaveLength(150)
    expect(
      within(sheet).getByRole('button', { name: 'Removing… 0%' }),
    ).toBeInTheDocument()

    act(() => calls[0].onProgress?.(100, 150))
    expect(
      within(sheet).getByRole('button', { name: 'Removing… 66%' }),
    ).toBeInTheDocument()

    await act(async () =>
      calls[0].done.reject(
        new PartialRemovalError(1, undefined, { cause: new ApiError(500) }),
      ),
    )
    await findAlertBanner(
      "Only some items were removed (Couldn't load data from Spotify)",
    )
    await waitForMore()

    const again = await openRemoveAll()
    await userEvent.click(
      within(again).getByRole('button', { name: 'Remove all' }),
    )
    expect(
      within(again).getByRole('button', { name: 'Removing… 0%' }),
    ).toBeInTheDocument()
    await act(async () => calls[1].done.resolve())
  })

  it('returns focus to More when the sheet is canceled', async () => {
    renderMain()
    await waitForList()
    const sheet = await openPlaylistSheet()

    await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(moreButton()).toHaveFocus()
  })

  it('clears the banner when the sheet opens', async () => {
    renderMain()
    await waitForList()
    await removeAlbum('Album A')
    await findSuccessBanner()
    await waitForMore()

    await openPlaylistSheet()

    expect(querySuccessBanner()).not.toBeInTheDocument()
  })

  it('reports a forbidden playlist without refetching', async () => {
    vi.mocked(removePlaylistItems).mockRejectedValue(
      new ForbiddenError('resource'),
    )
    renderMain()
    await waitForList()

    await removeAll()

    await findAlertBanner("You can't edit this playlist")
    expect(getPlaylistItems).toHaveBeenCalledOnce()
    expect(moreButton()).toHaveFocus()
  })

  it.each([
    ['a client error', new ApiError(400), false],
    ['the quota running out', new QuotaExceededError(), false],
    ['a server error', new ApiError(502), true],
    ['an unknown error', new Error('boom'), true],
  ])('handles %s', async (_label, error, refetches) => {
    vi.mocked(removePlaylistItems).mockRejectedValue(error)
    renderMain()
    await waitForList()

    await removeAll()

    await findAlertBanner(
      refetches
        ? /^The removal may not have completed \(.+\)$/
        : /^Couldn't remove the items \(.+\)$/,
    )
    if (refetches) {
      await waitFor(() => expect(getPlaylistItems).toHaveBeenCalledTimes(2))
    } else {
      expect(getPlaylistItems).toHaveBeenCalledOnce()
    }
  })

  it('reports a partial removal and refetches', async () => {
    vi.mocked(removePlaylistItems).mockRejectedValue(
      new PartialRemovalError(1, undefined, { cause: new ApiError(500) }),
    )
    renderMain()
    await waitForList()

    await removeAll()

    await findAlertBanner(
      "Only some items were removed (Couldn't load data from Spotify)",
    )
    await waitFor(() => expect(getPlaylistItems).toHaveBeenCalledTimes(2))
  })
})

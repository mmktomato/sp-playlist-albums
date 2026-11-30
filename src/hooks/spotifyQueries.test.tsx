import {
  QueryClientProvider,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlaylistContents } from '../domain/types'
import { getPlaylistItems, removePlaylistItems } from '../spotify/endpoints'
import type { SpotifyPlaylistItem } from '../spotify/types'
import { createQueryClient } from './queryClient'
import { usePlaylistContents, useRemoveFromPlaylist } from './spotifyQueries'

vi.mock('../spotify/endpoints', () => ({
  getPlaylistItems: vi.fn(),
  removePlaylistItems: vi.fn(),
}))

function entry(albumId: string, trackId: string): SpotifyPlaylistItem {
  return {
    is_local: false,
    item: {
      type: 'track',
      uri: `spotify:track:${trackId}`,
      album: {
        id: albumId,
        name: albumId,
        uri: `spotify:album:${albumId}`,
        images: [],
        artists: [],
        total_tracks: 10,
      },
    },
  }
}

const LOCAL_ENTRY: SpotifyPlaylistItem = {
  is_local: true,
  item: { type: 'track', uri: 'spotify:local:a:b:c:1', album: null },
}

const ITEMS = [entry('albA', 't1'), entry('albB', 't2'), LOCAL_ENTRY]
const KEY: QueryKey = ['playlistAlbums', 'p']

let queryClient: QueryClient

function renderHooks() {
  queryClient = createQueryClient(() => {})
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  return renderHook(
    () => ({
      contents: usePlaylistContents('p', true),
      remove: useRemoveFromPlaylist(),
    }),
    { wrapper },
  )
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

beforeEach(() => {
  vi.mocked(getPlaylistItems).mockReset()
  vi.mocked(getPlaylistItems).mockResolvedValue(ITEMS)
  vi.mocked(removePlaylistItems).mockReset()
  vi.mocked(removePlaylistItems).mockResolvedValue()
})

afterEach(() => {
  queryClient.clear()
})

describe('useRemoveFromPlaylist', () => {
  it('removes an album from the cache without refetching', async () => {
    const { result } = renderHooks()
    await waitFor(() =>
      expect(result.current.contents.query.isSuccess).toBe(true),
    )
    const updatedAt = queryClient.getQueryState(KEY)?.dataUpdatedAt
    const album = result.current.contents.query.data!.albums[0]

    await act(() =>
      result.current.remove.mutateAsync({
        playlistId: 'p',
        target: { kind: 'album', album },
      }),
    )

    expect(removePlaylistItems).toHaveBeenCalledWith(
      'p',
      ['spotify:track:t1'],
      {
        onProgress: undefined,
      },
    )
    expect(queryClient.getQueryData<PlaylistContents>(KEY)).toEqual({
      albums: [expect.objectContaining({ id: 'albB' })],
      removableItemUris: ['spotify:track:t2'],
      unremovableCount: 1,
    })
    expect(queryClient.getQueryState(KEY)?.dataUpdatedAt).toBe(updatedAt)
    expect(getPlaylistItems).toHaveBeenCalledOnce()
  })

  it('empties the cache and refetches without waiting for the refetch', async () => {
    const { result } = renderHooks()
    await waitFor(() =>
      expect(result.current.contents.query.isSuccess).toBe(true),
    )
    const updatedAt = queryClient.getQueryState(KEY)?.dataUpdatedAt
    const refetch = deferred<SpotifyPlaylistItem[]>()
    vi.mocked(getPlaylistItems).mockReturnValue(refetch.promise)
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const onProgress = vi.fn()
    const uris = ['spotify:track:t1', 'spotify:track:t2']

    await act(() =>
      result.current.remove.mutateAsync({
        playlistId: 'p',
        target: { kind: 'all', uris },
        onProgress,
      }),
    )

    expect(removePlaylistItems).toHaveBeenCalledWith('p', uris, { onProgress })
    expect(result.current.remove.isSuccess).toBe(true)
    expect(queryClient.getQueryData<PlaylistContents>(KEY)).toEqual({
      albums: [],
      removableItemUris: [],
      unremovableCount: 1,
    })
    expect(queryClient.getQueryState(KEY)?.dataUpdatedAt).toBe(updatedAt)
    expect(invalidate).toHaveBeenCalledOnce()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: KEY })
    expect(getPlaylistItems).toHaveBeenCalledTimes(2)
    expect(result.current.contents.query.isFetching).toBe(true)

    await act(async () => refetch.resolve([LOCAL_ENTRY, entry('albC', 't3')]))

    await waitFor(() =>
      expect(
        result.current.contents.query.data?.albums.map((album) => album.id),
      ).toEqual(['albC']),
    )
  })
})

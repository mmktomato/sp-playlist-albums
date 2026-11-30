import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query'
import { useState } from 'react'
import {
  aggregatePlaylist,
  withoutAlbum,
  withoutRemovableItems,
} from '../domain/playlistContents'
import { classifyPlaylists } from '../domain/playlists'
import type { Album, PlaylistContents } from '../domain/types'
import {
  ApiError,
  AuthError,
  ForbiddenError,
  PartialRemovalError,
  QuotaExceededError,
} from '../errors'
import {
  checkLibraryContains,
  getFollowedArtistIds,
  getMe,
  getMyPlaylists,
  getPlaylistItems,
  removePlaylistItems,
} from '../spotify/endpoints'

export const queryKeys = {
  me: ['me'] as const,
  playlists: (meId: string | undefined) => ['playlists', meId] as const,
  playlistAlbums: (playlistId: string | null) =>
    ['playlistAlbums', playlistId] as const,
  savedAlbums: (playlistId: string | null, albumsUpdatedAt: number) =>
    ['savedAlbums', playlistId, albumsUpdatedAt] as const,
  followedArtists: ['followedArtists'] as const,
}

export function useMe() {
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: ({ signal }) => getMe(signal),
  })
}

export function usePlaylists(meId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.playlists(meId),
    queryFn: async ({ signal }) =>
      classifyPlaylists(await getMyPlaylists(signal), meId ?? ''),
    enabled: meId !== undefined,
  })
}

export type LoadProgress = { loaded: number; total: number }

export function usePlaylistContents(
  playlistId: string | null,
  enabled: boolean,
) {
  const [progress, setProgress] = useState<{
    playlistId: string
    value: LoadProgress | null
  } | null>(null)

  const query = useQuery({
    queryKey: queryKeys.playlistAlbums(playlistId),
    queryFn: async ({ signal }): Promise<PlaylistContents> => {
      const id = playlistId ?? ''
      setProgress({ playlistId: id, value: null })
      const items = await getPlaylistItems(id, {
        signal,
        onProgress: (loaded, total) =>
          setProgress({ playlistId: id, value: { loaded, total } }),
      })
      return aggregatePlaylist(items)
    },
    enabled: enabled && playlistId !== null,
  })

  return {
    query,
    progress: progress?.playlistId === playlistId ? progress.value : null,
  }
}

export function useSavedAlbums(
  playlistId: string | null,
  albums: readonly Album[] | undefined,
  albumsUpdatedAt: number,
) {
  return useQuery({
    queryKey: queryKeys.savedAlbums(playlistId, albumsUpdatedAt),
    queryFn: async ({ signal }) => {
      const list = albums ?? []
      const flags = await checkLibraryContains(
        list.map((album) => album.uri),
        signal,
      )
      return new Map(list.map((album, i) => [album.id, flags[i]]))
    },
    enabled: albums !== undefined && albums.length > 0,
  })
}

export function useFollowedArtists(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.followedArtists,
    queryFn: ({ signal }) => getFollowedArtistIds(signal),
    enabled,
    staleTime: Infinity,
    gcTime: Infinity,
  })
}

export type RemoveTarget =
  { kind: 'album'; album: Album } | { kind: 'all'; uris: readonly string[] }

export type RemoveVariables = {
  playlistId: string
  target: RemoveTarget
  onProgress?: (removed: number, total: number) => void
}

export function isNothingRemoved(error: unknown): boolean {
  if (error instanceof PartialRemovalError) return false
  if (
    error instanceof ForbiddenError ||
    error instanceof QuotaExceededError ||
    error instanceof AuthError
  ) {
    return true
  }
  return error instanceof ApiError && error.status >= 400 && error.status <= 499
}

export function useRemoveFromPlaylist() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ playlistId, target, onProgress }: RemoveVariables) =>
      removePlaylistItems(
        playlistId,
        target.kind === 'album' ? target.album.trackUris : target.uris,
        { onProgress },
      ),
    onMutate: async ({ playlistId }) => {
      await queryClient.cancelQueries({
        queryKey: queryKeys.playlistAlbums(playlistId),
      })
    },
    onSuccess: async (_data, { playlistId, target }) => {
      const queryKey = queryKeys.playlistAlbums(playlistId)
      await queryClient.cancelQueries({ queryKey })
      const updatedAt = queryClient.getQueryState(queryKey)?.dataUpdatedAt
      if (target.kind === 'album') {
        queryClient.setQueryData<PlaylistContents>(
          queryKey,
          (contents) => contents && withoutAlbum(contents, target.album),
          { updatedAt },
        )
        return
      }
      queryClient.setQueryData<PlaylistContents>(
        queryKey,
        (contents) => contents && withoutRemovableItems(contents),
        { updatedAt },
      )
      void queryClient.invalidateQueries({ queryKey })
    },
    onError: (error, { playlistId }) => {
      if (isNothingRemoved(error)) return
      void queryClient.invalidateQueries({
        queryKey: queryKeys.playlistAlbums(playlistId),
      })
    },
  })
}

export function reloadSpotifyData(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (query) => query.queryKey[0] !== 'savedAlbums',
  })
}

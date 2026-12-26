import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { logout } from '../auth/auth'
import { filterByFollowedAlbumArtists } from '../domain/filter'
import { uniqueUris } from '../domain/playlistContents'
import { canModify, isAccessible } from '../domain/playlists'
import type { Album } from '../domain/types'
import { ForbiddenError, PartialRemovalError } from '../errors'
import {
  isNothingRemoved,
  queryKeys,
  reloadSpotifyData,
  useFollowedArtists,
  useMe,
  usePlaylistContents,
  usePlaylists,
  useRemoveFromPlaylist,
  useSavedAlbums,
} from '../hooks/spotifyQueries'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { useSelectedPlaylistId } from '../hooks/useSelectedPlaylistId'
import { AlbumActionSheet } from './AlbumActionSheet'
import type { SavedState } from './AlbumCard'
import { AlbumList } from './AlbumList'
import { Banner } from './Banner'
import { formatItems, formatTracks } from './formatTracks'
import { Header } from './Header'
import { PlaylistActionSheet } from './PlaylistActionSheet'
import { PlaylistDrawer, type DrawerStatus } from './PlaylistDrawer'
import { OFFLINE_MESSAGE, describeError } from './states/describeError'
import { ErrorState } from './states/ErrorState'
import { LoadingState } from './states/LoadingState'
import { ActionButton, StatusMessage } from './states/StatusMessage'

const APP_TITLE = 'Playlist Albums for Spotify'

type SheetState =
  | {
      kind: 'album'
      playlistId: string
      playlistName: string
      album: Album
    }
  | {
      kind: 'playlist'
      playlistId: string
      playlistName: string
      uris: string[]
      removableCount: number
      unremovableCount: number
      collaborative: boolean
      hidesFilteredAlbums: boolean
    }

type BannerState = {
  playlistId: string
  global: boolean
  role: 'status' | 'alert'
  message: string
}

type RemovalProgressState = {
  playlistId: string
  removed: number
  total: number
}

type RemovalNoun = 'album' | 'items'

function removalErrorMessage(
  error: unknown,
  noun: RemovalNoun,
  playlistName?: string,
): string {
  const from = playlistName === undefined ? '' : ` from “${playlistName}”`
  if (error instanceof ForbiddenError) {
    return playlistName === undefined
      ? "You can't edit this playlist"
      : `You can't edit “${playlistName}”`
  }
  if (error instanceof PartialRemovalError) {
    const parts = noun === 'album' ? 'tracks' : 'items'
    return `Only some ${parts} were removed${from} (${describeError(error.cause).title})`
  }
  if (!isNothingRemoved(error)) {
    return `The removal${from} may not have completed (${describeError(error).title})`
  }
  const what = noun === 'album' ? 'the album' : 'the items'
  return `Couldn't remove ${what}${from} (${describeError(error).title})`
}

export function MainScreen() {
  const queryClient = useQueryClient()
  const online = useOnlineStatus()
  const drawerId = useId()
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const mainRef = useRef<HTMLElement>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [followOnly, setFollowOnly] = useState(false)
  const [selectedId, selectPlaylist] = useSelectedPlaylistId()
  const [sheet, setSheet] = useState<SheetState | null>(null)
  const [banner, setBanner] = useState<BannerState | null>(null)
  const [prevSelectedId, setPrevSelectedId] = useState(selectedId)
  if (prevSelectedId !== selectedId) {
    setPrevSelectedId(selectedId)
    setSheet(null)
    setBanner(null)
  }
  const sheetRef = useRef(sheet)
  useEffect(() => {
    sheetRef.current = sheet
  }, [sheet])
  const removeMutation = useRemoveFromPlaylist()
  const submittingRef = useRef(false)
  const [removalProgress, setRemovalProgress] =
    useState<RemovalProgressState | null>(null)

  const me = useMe()
  const meId = me.data?.id
  const playlists = usePlaylists(meId)
  const selected = useMemo(() => {
    const all = [
      ...(playlists.data?.owned ?? []),
      ...(playlists.data?.saved ?? []),
    ]
    return all.find((playlist) => playlist.id === selectedId)
  }, [playlists.data, selectedId])
  const selectedRestricted =
    selected !== undefined &&
    meId !== undefined &&
    !isAccessible(selected, meId)

  const { query: contentsQuery, progress } = usePlaylistContents(
    selectedId,
    playlists.isSuccess && !selectedRestricted,
  )
  const contents = contentsQuery.data
  const albums = contents?.albums
  const savedQuery = useSavedAlbums(
    selectedId,
    albums,
    contentsQuery.dataUpdatedAt,
  )
  const followedQuery = useFollowedArtists(
    selectedId,
    albums,
    contentsQuery.dataUpdatedAt,
    followOnly,
  )

  const visibleAlbums = useMemo(() => {
    if (!albums || !followOnly || !followedQuery.data) return albums
    return filterByFollowedAlbumArtists(albums, followedQuery.data)
  }, [albums, followOnly, followedQuery.data])

  const getSavedState = useCallback(
    (album: Album): SavedState => {
      if (savedQuery.isError) return 'unknown'
      const flag = savedQuery.data?.get(album.id)
      if (flag === undefined) return 'loading'
      return flag ? 'saved' : 'unsaved'
    },
    [savedQuery.data, savedQuery.isError],
  )

  const reload = useCallback(() => {
    setBanner(null)
    void reloadSpotifyData(queryClient)
  }, [queryClient])

  const closeDrawer = useCallback(() => setDrawerOpen(false), [])

  const showActions =
    selected !== undefined && meId !== undefined && canModify(selected, meId)
  const actionsDisabled = removeMutation.isPending || contentsQuery.isFetching

  const openActions = useCallback(
    (album: Album) => {
      if (!selectedId || !selected) return
      setBanner(null)
      setSheet({
        kind: 'album',
        playlistId: selectedId,
        playlistName: selected.name,
        album,
      })
    },
    [selectedId, selected],
  )

  const showMore = showActions && contents !== undefined
  const moreDisabled = actionsDisabled || !online || contentsQuery.isError

  const openPlaylistActions = () => {
    if (!selectedId || !selected || !contents) return
    setBanner(null)
    setSheet({
      kind: 'playlist',
      playlistId: selectedId,
      playlistName: selected.name,
      uris: uniqueUris(contents.removableItemUris),
      removableCount: contents.removableItemUris.length,
      unremovableCount: contents.unremovableCount,
      collaborative: selected.collaborative,
      hidesFilteredAlbums:
        followOnly &&
        visibleAlbums !== undefined &&
        visibleAlbums.length < contents.albums.length,
    })
  }

  const closeSheet = useCallback(() => setSheet(null), [])

  const confirmRemoval = () => {
    const snapshot = sheet
    if (!snapshot || submittingRef.current || removeMutation.isPending) return
    submittingRef.current = true
    setRemovalProgress(null)
    const { playlistId, playlistName } = snapshot
    const isAlbum = snapshot.kind === 'album'
    const noun: RemovalNoun = isAlbum ? 'album' : 'items'
    const successMessage = `Removed ${
      isAlbum
        ? formatTracks(snapshot.album.trackCount)
        : formatItems(snapshot.removableCount)
    } from “${playlistName}”`
    removeMutation.mutate(
      {
        playlistId,
        target: isAlbum
          ? { kind: 'album', album: snapshot.album }
          : { kind: 'all', uris: snapshot.uris },
        onProgress: isAlbum
          ? undefined
          : (removed, total) =>
              setRemovalProgress({ playlistId, removed, total }),
      },
      {
        onSuccess: () => {
          if (sheetRef.current !== snapshot) {
            if (!isAlbum) {
              setBanner({
                playlistId,
                global: true,
                role: 'status',
                message: successMessage,
              })
            }
            return
          }
          setSheet(null)
          setBanner({
            playlistId,
            global: false,
            role: 'status',
            message: successMessage,
          })
          mainRef.current?.focus()
        },
        onError: (error) => {
          if (sheetRef.current !== snapshot) {
            if (!isAlbum) {
              setBanner({
                playlistId,
                global: true,
                role: 'alert',
                message: removalErrorMessage(error, noun, playlistName),
              })
            }
            return
          }
          const refetching =
            queryClient.isFetching({
              queryKey: queryKeys.playlistAlbums(playlistId),
            }) > 0
          if (refetching) mainRef.current?.focus()
          setSheet(null)
          setBanner({
            playlistId,
            global: false,
            role: 'alert',
            message: removalErrorMessage(error, noun),
          })
        },
        onSettled: () => {
          submittingRef.current = false
        },
      },
    )
  }

  const handleSelect = useCallback(
    (playlistId: string) => {
      selectPlaylist(playlistId)
      setDrawerOpen(false)
    },
    [selectPlaylist],
  )

  const drawerStatus: DrawerStatus = playlists.isSuccess
    ? 'ready'
    : me.isError || playlists.isError
      ? 'error'
      : 'loading'

  const visibleBanner =
    banner && (banner.global || banner.playlistId === selectedId)
      ? banner
      : null

  const title =
    selected?.name ??
    (selectedId && drawerStatus === 'loading' ? '' : APP_TITLE)

  const renderContent = () => {
    if (!online) {
      return (
        <StatusMessage role="alert" title={OFFLINE_MESSAGE}>
          <ActionButton onClick={reload}>Retry</ActionButton>
        </StatusMessage>
      )
    }
    const listError = me.error ?? playlists.error
    if (listError) {
      return <ErrorState error={listError} onRetry={reload} onLogout={logout} />
    }
    if (!playlists.isSuccess) return <LoadingState />
    if (!selectedId) {
      return <StatusMessage title="Choose a playlist from the menu" />
    }
    if (selectedRestricted) {
      return (
        <StatusMessage
          role="alert"
          title="Unavailable due to Spotify restrictions"
          detail="Tracks in playlists owned by other users can't be loaded."
        />
      )
    }
    if (contentsQuery.isError) {
      return (
        <ErrorState
          error={contentsQuery.error}
          source="playlist-items"
          onRetry={reload}
        />
      )
    }
    if (!albums || !visibleAlbums) return <LoadingState progress={progress} />
    if (albums.length === 0) {
      const unremovable = contents?.unremovableCount ?? 0
      return (
        <StatusMessage
          title="This playlist has no albums to show"
          detail={
            unremovable > 0
              ? `${formatItems(unremovable)} can't be shown or removed by this app`
              : undefined
          }
        />
      )
    }
    if (followOnly && followedQuery.isError) {
      return (
        <ErrorState
          error={followedQuery.error}
          onRetry={() => void followedQuery.refetch()}
        />
      )
    }
    return (
      <>
        {savedQuery.isError && (
          <p
            role="alert"
            className="mx-3 mt-3 rounded-md bg-amber-100 px-3 py-2 text-sm text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
          >
            Couldn't check your library ({describeError(savedQuery.error).title}
            )
          </p>
        )}
        {visibleAlbums.length === 0 ? (
          <StatusMessage title="No albums by artists you follow" />
        ) : (
          <AlbumList
            albums={visibleAlbums}
            getSavedState={getSavedState}
            showActions={showActions}
            actionsDisabled={actionsDisabled}
            onOpenActions={openActions}
          />
        )}
      </>
    )
  }

  return (
    <div className="min-h-dvh">
      <Header
        title={title}
        count={
          albums && visibleAlbums && albums.length > 0
            ? { shown: visibleAlbums.length, total: albums.length }
            : undefined
        }
        menuOpen={drawerOpen}
        menuButtonRef={menuButtonRef}
        drawerId={drawerId}
        onMenuClick={() => setDrawerOpen(true)}
        followOnly={followOnly}
        followLoading={followOnly && followedQuery.isFetching}
        followDisabled={!albums || albums.length === 0}
        onFollowToggle={() => setFollowOnly((value) => !value)}
        reloading={contentsQuery.isFetching || playlists.isFetching}
        onReload={reload}
        onMoreClick={showMore ? openPlaylistActions : undefined}
        moreDisabled={moreDisabled}
      />
      <main
        ref={mainRef}
        tabIndex={-1}
        className={`pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] outline-none ${
          visibleBanner
            ? 'pb-[calc(env(safe-area-inset-bottom)+8rem)]'
            : 'pb-[env(safe-area-inset-bottom)]'
        }`}
      >
        {renderContent()}
      </main>
      <Banner banner={visibleBanner} onDismiss={() => setBanner(null)} />
      {sheet?.kind === 'album' && sheet.playlistId === selectedId && (
        <AlbumActionSheet
          album={sheet.album}
          playlistName={sheet.playlistName}
          pending={removeMutation.isPending}
          onConfirm={confirmRemoval}
          onClose={closeSheet}
          fallbackFocusRef={mainRef}
        />
      )}
      {sheet?.kind === 'playlist' && sheet.playlistId === selectedId && (
        <PlaylistActionSheet
          playlistName={sheet.playlistName}
          removableCount={sheet.removableCount}
          unremovableCount={sheet.unremovableCount}
          uriCount={sheet.uris.length}
          hidesFilteredAlbums={sheet.hidesFilteredAlbums}
          collaborative={sheet.collaborative}
          pending={removeMutation.isPending}
          progress={
            removalProgress?.playlistId === sheet.playlistId
              ? removalProgress
              : null
          }
          onConfirm={confirmRemoval}
          onClose={closeSheet}
          fallbackFocusRef={mainRef}
        />
      )}
      <PlaylistDrawer
        id={drawerId}
        open={drawerOpen}
        onClose={closeDrawer}
        returnFocusRef={menuButtonRef}
        status={drawerStatus}
        owned={playlists.data?.owned ?? []}
        saved={playlists.data?.saved ?? []}
        meId={meId ?? ''}
        selectedId={selectedId}
        onSelect={handleSelect}
        onLogout={logout}
      />
    </div>
  )
}

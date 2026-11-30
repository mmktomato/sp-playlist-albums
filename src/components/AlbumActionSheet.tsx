import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { hasGrantedScopes } from '../auth/auth'
import { MODIFY_SCOPES } from '../config'
import type { Album } from '../domain/types'
import { BottomSheet } from './BottomSheet'
import { formatTracks } from './formatTracks'
import { PermissionStep } from './PermissionStep'
import { primaryButton, sheetButton } from './sheetStyles'

type Step = 'menu' | 'permission' | 'confirm'

type AlbumActionSheetProps = {
  album: Album
  playlistName: string
  pending: boolean
  onConfirm: () => void
  onClose: () => void
  fallbackFocusRef?: RefObject<HTMLElement | null>
}

function confirmMessage(trackCount: number, albumName: string): string {
  return trackCount === 1
    ? `1 track from “${albumName}” will be removed from this playlist.`
    : `All ${formatTracks(trackCount)} from “${albumName}” will be removed from this playlist.`
}

export function AlbumActionSheet({
  album,
  playlistName,
  pending,
  onConfirm,
  onClose,
  fallbackFocusRef,
}: AlbumActionSheetProps) {
  const [step, setStep] = useState<Step>('menu')
  const cancelRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const detailId = useId()
  const reasonId = useId()

  useEffect(() => {
    if (step === 'confirm') cancelRef.current?.focus()
  }, [step])

  const artistNames = album.artists.map((artist) => artist.name).join(', ')

  const handleRemoveItem = () => {
    setStep(hasGrantedScopes(MODIFY_SCOPES) ? 'confirm' : 'permission')
  }

  return (
    <BottomSheet
      titleId={titleId}
      describedById={step === 'confirm' ? detailId : undefined}
      pending={pending}
      onClose={onClose}
      fallbackFocusRef={fallbackFocusRef}
    >
      {step === 'menu' && (
        <>
          <h2 id={titleId} className="truncate text-base font-semibold">
            {album.name}
          </h2>
          {artistNames && (
            <p className="truncate text-sm text-neutral-600 dark:text-neutral-400">
              {artistNames}
            </p>
          )}
          <div className="mt-3 flex flex-col">
            <button
              type="button"
              disabled={!album.removable}
              aria-describedby={album.removable ? undefined : reasonId}
              onClick={handleRemoveItem}
              className={`${sheetButton} text-left text-red-600 dark:text-red-400`}
            >
              Remove album from playlist
            </button>
            {!album.removable && (
              <p
                id={reasonId}
                className="px-4 pb-2 text-xs text-neutral-600 dark:text-neutral-400"
              >
                Some tracks can't be removed by this app
              </p>
            )}
            <button
              type="button"
              onClick={onClose}
              className={`${sheetButton} text-left`}
            >
              Cancel
            </button>
          </div>
        </>
      )}
      {step === 'permission' && (
        <PermissionStep titleId={titleId} onClose={onClose} />
      )}
      {step === 'confirm' && (
        <>
          <h2 id={titleId} className="text-base font-semibold">
            Remove from “{playlistName}”?
          </h2>
          <p
            id={detailId}
            className="text-sm text-neutral-600 dark:text-neutral-400"
          >
            {confirmMessage(album.trackCount, album.name)}
          </p>
          <div className="mt-3 flex flex-col gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={onConfirm}
              className={`${primaryButton} bg-red-600 text-white hover:bg-red-500`}
            >
              {pending ? 'Removing…' : 'Remove'}
            </button>
            <button
              ref={cancelRef}
              type="button"
              disabled={pending}
              onClick={onClose}
              className={`${sheetButton} text-center`}
            >
              Cancel
            </button>
          </div>
        </>
      )}
    </BottomSheet>
  )
}

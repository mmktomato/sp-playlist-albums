import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { hasGrantedScopes } from '../auth/auth'
import { MODIFY_SCOPES } from '../config'
import { REMOVE_ITEMS_CHUNK_SIZE } from '../spotify/endpoints'
import { BottomSheet } from './BottomSheet'
import { formatItems } from './formatTracks'
import { PermissionStep } from './PermissionStep'
import { primaryButton, sheetButton } from './sheetStyles'

type Step = 'menu' | 'permission' | 'confirm'

export type RemovalProgress = { removed: number; total: number }

type PlaylistActionSheetProps = {
  playlistName: string
  removableCount: number
  unremovableCount: number
  uriCount: number
  hidesFilteredAlbums: boolean
  collaborative: boolean
  pending: boolean
  progress: RemovalProgress | null
  onConfirm: () => void
  onClose: () => void
  fallbackFocusRef?: RefObject<HTMLElement | null>
}

function pendingLabel(
  uriCount: number,
  progress: RemovalProgress | null,
): string {
  if (uriCount <= REMOVE_ITEMS_CHUNK_SIZE) return 'Removing…'
  const percent =
    progress && progress.total > 0
      ? Math.floor((progress.removed / progress.total) * 100)
      : 0
  return `Removing… ${percent}%`
}

export function PlaylistActionSheet({
  playlistName,
  removableCount,
  unremovableCount,
  uriCount,
  hidesFilteredAlbums,
  collaborative,
  pending,
  progress,
  onConfirm,
  onClose,
  fallbackFocusRef,
}: PlaylistActionSheetProps) {
  const [step, setStep] = useState<Step>('menu')
  const cancelRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const detailId = useId()
  const reasonId = useId()

  useEffect(() => {
    if (step === 'confirm') cancelRef.current?.focus()
  }, [step])

  const removable = removableCount > 0

  const handleRemoveAll = () => {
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
            {playlistName}
          </h2>
          <div className="mt-3 flex flex-col">
            <button
              type="button"
              disabled={!removable}
              aria-describedby={removable ? undefined : reasonId}
              onClick={handleRemoveAll}
              className={`${sheetButton} text-left text-red-600 dark:text-red-400`}
            >
              Remove all items
            </button>
            {!removable && (
              <p
                id={reasonId}
                className="px-4 pb-2 text-xs text-neutral-600 dark:text-neutral-400"
              >
                Nothing this app can remove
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
            Remove all items from “{playlistName}”?
          </h2>
          <div
            id={detailId}
            className="flex flex-col gap-1 text-sm text-neutral-600 dark:text-neutral-400"
          >
            <p>
              {formatItems(removableCount)} will be removed from this playlist.
            </p>
            {unremovableCount > 0 && (
              <p>
                {formatItems(unremovableCount)} can't be removed by this app and
                will stay.
              </p>
            )}
            {hidesFilteredAlbums && (
              <p>This includes albums hidden by Following only.</p>
            )}
            {collaborative && (
              <p>Items added by other people will be removed too.</p>
            )}
            <p>This can't be undone.</p>
          </div>
          <div className="mt-3 flex flex-col gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={onConfirm}
              className={`${primaryButton} bg-red-600 text-white hover:bg-red-500`}
            >
              {pending ? pendingLabel(uriCount, progress) : 'Remove all'}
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

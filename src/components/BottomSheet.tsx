import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
import { useModalFocus } from '../hooks/useModalFocus'

type BottomSheetProps = {
  titleId: string
  describedById?: string
  pending: boolean
  onClose: () => void
  fallbackFocusRef?: RefObject<HTMLElement | null>
  children: ReactNode
}

export function BottomSheet({
  titleId,
  describedById,
  pending,
  onClose,
  fallbackFocusRef,
  children,
}: BottomSheetProps) {
  const panelRef = useRef<HTMLDivElement>(null)

  useModalFocus({
    open: true,
    containerRef: panelRef,
    onClose,
    fallbackFocusRef,
    dismissible: !pending,
  })

  useEffect(() => {
    if (pending) panelRef.current?.focus()
  }, [pending])

  return (
    <div className="fixed inset-0 z-50">
      <div
        data-testid="sheet-backdrop"
        aria-hidden="true"
        className="absolute inset-0 bg-black/50"
        onClick={() => {
          if (!pending) onClose()
        }}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedById}
        aria-busy={pending}
        tabIndex={-1}
        className="absolute inset-x-0 bottom-0 mx-auto max-w-lg rounded-t-2xl bg-white pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] shadow-xl outline-none dark:bg-neutral-900"
      >
        <div className="flex flex-col gap-1 p-4">{children}</div>
      </div>
    </div>
  )
}

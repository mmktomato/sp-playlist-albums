import { useEffect, useRef } from 'react'
import { login } from '../auth/auth'
import { primaryButton, sheetButton } from './sheetStyles'

type PermissionStepProps = {
  titleId: string
  onClose: () => void
}

export function PermissionStep({ titleId, onClose }: PermissionStepProps) {
  const loginRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    loginRef.current?.focus()
  }, [])

  const handleLogin = () => {
    login().catch((error: unknown) => console.error(error))
  }

  return (
    <>
      <h2 id={titleId} className="text-base font-semibold">
        Editing playlists needs extra permission
      </h2>
      <div className="mt-3 flex flex-col gap-2">
        <button
          ref={loginRef}
          type="button"
          onClick={handleLogin}
          className={`${primaryButton} bg-green-600 text-white hover:bg-green-500`}
        >
          Log in again
        </button>
        <button
          type="button"
          onClick={onClose}
          className={`${sheetButton} text-center`}
        >
          Cancel
        </button>
      </div>
    </>
  )
}

'use client'

// After a parent's form became a student (#146): tell the parent (optional), the next form, or done.

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

export default function FormAddedSheet({ name, one, note, url, hasNumber, left, onClose }: {
  name: string
  one: string              // "Student"
  note: string             // something that didn't save; '' = all saved
  url: string              // WhatsApp link with the message ready
  hasNumber: boolean
  left: number | null      // forms still waiting; null = couldn't be counted
  onClose: () => void
}) {
  const router = useRouter()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const btn = 'flex items-center justify-center w-full min-h-[48px] rounded-xl text-sm font-semibold'
  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end justify-center">
      <div role="dialog" aria-modal="true" aria-label={`${one} added`} data-testid="form-added"
        className="w-full max-w-lg bg-gray-900 border-t border-gray-700 rounded-t-2xl px-4 pt-5 pb-6 space-y-3">
        <p role="status" className="text-base font-semibold text-white">{one} added ✓ {name}</p>
        {note && <p role="alert" className="text-sm text-amber-300">{note}</p>}
        <a href={url} target="_blank" rel="noopener noreferrer" data-testid="form-added-whatsapp" className={`${btn} bg-green-600 hover:bg-green-700 text-white`}>
          Tell them on WhatsApp
        </a>
        {!hasNumber && <p className="text-xs text-gray-400 text-center">No WhatsApp number saved: pick the chat in WhatsApp</p>}
        {left !== 0 && (
          <button type="button" onClick={() => router.push('/company/parent-form')} data-testid="form-next" className={`${btn} border border-gray-700 text-gray-200`}>
            {left === null ? 'Back to the forms' : `Next form (${left} waiting)`}
          </button>
        )}
        <button type="button" onClick={onClose} data-testid="form-added-done" className={`${btn} text-gray-300`}>Done</button>
      </div>
    </div>
  )
}

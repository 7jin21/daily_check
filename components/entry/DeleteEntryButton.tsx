'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { getSupabaseClient } from '@/lib/supabase'

// 日記エントリーの削除（RLS により自分の行しか消せない）。
// Notion に同期済みのページはこのアプリからは消さない（明示的にユーザーへ伝える）。
// その日のできごとは日記とは別に残る（できごとの一覧から消せる）ので、そのことも伝える。

interface Props {
  entryId: string
  notionSynced: boolean
  /** その日のできごとの数（日記を消しても残る） */
  eventCount?: number
}

export default function DeleteEntryButton({ entryId, notionSynced, eventCount = 0 }: Props) {
  const router = useRouter()
  const [isDeleting, setIsDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleDelete = async () => {
    const notes = [
      notionSynced ? '（Notion に同期済みのページは残ります。必要なら Notion 側で削除してください）' : null,
      eventCount > 0 ? `（この日のできごと ${eventCount} 件は残ります。消すときは、できごとの一覧から削除してください）` : null,
    ].filter(Boolean)
    const message = ['この日記を削除しますか？この操作は取り消せません。', ...notes].join('\n')
    if (!window.confirm(message)) return

    setIsDeleting(true)
    setError(null)
    try {
      const supabase = getSupabaseClient()
      const { error: dbError } = await supabase
        .from('diary_entries')
        .delete()
        .eq('id', entryId)
      if (dbError) throw dbError
      router.push('/entries')
      router.refresh()
    } catch (err) {
      console.error('削除エラー:', err)
      setError('削除に失敗しました。時間をおいて再試行してください。')
      setIsDeleting(false)
    }
  }

  return (
    <div className="mt-10 text-center">
      <button type="button" onClick={handleDelete} disabled={isDeleting} className="btn-quiet" data-tone="danger">
        {isDeleting ? '削除しています…' : 'この日記を削除する'}
      </button>
      {error && (
        <p className="mt-2 text-xs text-[var(--danger)]" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

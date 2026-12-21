'use client'

// できごとの追加・編集・削除（ブラウザから Supabase へ。RLS で自分の行しか読み書きできない）
import { getSupabaseClient } from '@/lib/supabase'
import { currentUserId, toError } from '@/lib/entry-save'
import { manualEventKey, type DayEventInsert } from '@/lib/event-candidates'
import { newUuid, type EventFields } from '@/lib/event-form'
import { isMissingTableError } from '@/lib/events-query'

/**
 * 夜の記録で選んだできごとを、まとめて一覧に残す。
 * 同じ鍵（dedupe_key）のできごとがすでにあれば、そのままにする（保存のやり直し・同じ日の追記で二重にしない。
 * 一覧で題名やカテゴリを直したあとでも、上書きしない）
 */
export async function saveCandidateEvents(rows: DayEventInsert[]): Promise<void> {
  if (rows.length === 0) return
  const userId = await currentUserId()
  const { error } = await getSupabaseClient()
    .from('day_events')
    .upsert(
      rows.map((r) => ({ ...r, user_id: userId })),
      { onConflict: 'user_id,dedupe_key', ignoreDuplicates: true }
    )
  if (error) throw toError(error)
}

/** その日に登録済みのできごとの題名（候補から重なるものを除くため）。テーブルがまだ無い（マイグレーション前）ときは null */
export async function fetchDayEventTitles(date: string): Promise<string[] | null> {
  const { data, error } = await getSupabaseClient().from('day_events').select('title').eq('event_date', date).limit(500)
  if (error) {
    if (isMissingTableError(error)) return null
    throw toError(error)
  }
  return (data ?? []).map((r: { title: string }) => r.title)
}

/** 手でできごとを追加する */
export async function createDayEvent(fields: EventFields): Promise<void> {
  const userId = await currentUserId()
  const { error } = await getSupabaseClient()
    .from('day_events')
    .insert({ ...fields, user_id: userId, source: 'manual', dedupe_key: manualEventKey(newUuid()), ord: 0 })
  if (error) throw toError(error)
}

/** できごとを書き換える。見つからない（別の画面で消した）ときは、その旨のエラーにする */
export async function updateDayEvent(id: string, fields: EventFields): Promise<void> {
  const { data, error } = await getSupabaseClient().from('day_events').update(fields).eq('id', id).select('id')
  if (error) throw toError(error)
  if (!data || data.length === 0) throw new Error('このできごとは見つかりませんでした（別の画面で削除された可能性があります）')
}

/** できごとを削除する（すでに無くてもエラーにしない） */
export async function deleteDayEvent(id: string): Promise<void> {
  const { error } = await getSupabaseClient().from('day_events').delete().eq('id', id)
  if (error) throw toError(error)
}

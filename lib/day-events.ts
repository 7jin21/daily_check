'use client'

// できごとの追加・編集・削除（ブラウザから Supabase へ。RLS で自分の行しか読み書きできない）
import { getSupabaseClient } from '@/lib/supabase'
import { currentUserId, toError } from '@/lib/entry-save'
import { manualEventKey } from '@/lib/event-candidates'
import { newUuid, type EventFields } from '@/lib/event-form'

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

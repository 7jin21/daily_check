// 一覧の検索語を、PostgREST の検索条件に安全に入れられる形にする（日記一覧・できごと一覧で共通）。
// or() はカンマ・括弧が構文になるため取り除き、ilike のワイルドカード（% と _）と \ はエスケープする。

/** 検索語の最大文字数 */
export const SEARCH_QUERY_MAX = 50

export function sanitizeSearchQuery(raw: string): string {
  // 長さを切ってからエスケープする（先にエスケープすると、切った位置で「\」だけが末尾に残り、後ろの % を打ち消すことがある）
  return raw.replace(/[,()]/g, ' ').trim().slice(0, SEARCH_QUERY_MAX).trim().replace(/[%_\\]/g, '\\$&')
}

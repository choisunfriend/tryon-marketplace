// (2026-12-17) 서버 쪽 UGC 검사 — 목록 응답과 업로드 라우트에서 한 줄씩 불러 씁니다.
//
// ① 미용실 스타일 목록 · 단건 응답(/api/salons/styles…)에서 숨긴 것 · 정지된 미용실 · 금칙어 빼기:
//      const rows = await filterVisibleStyles(db, rows)
// ② 업로드(/api/admin/salons/…/styles 등)에서:
//      const bad = await checkUpload(db, storeId, { name, description, tags })
//      if (bad) return fail(bad, 400)
import type { D1Database } from "@/lib/products-db"
import { findBlocked } from "@/lib/ugc-filter"
import { bi } from "@/i18n/l"

interface StyleRow { id: string; salon_id?: string | null; name?: string | null; description?: string | null; tags?: string | null }

export async function filterVisibleStyles<T extends StyleRow>(db: D1Database, rows: T[]): Promise<T[]> {
  if (!rows.length) return rows
  let hidden = new Set<string>(), suspended = new Set<string>()
  try {
    const h = await db.prepare(`SELECT target_type, target_id FROM ugc_hidden`).all<{ target_type: string; target_id: string }>()
    hidden = new Set((h.results ?? []).map((r) => r.target_type + ":" + r.target_id))
    const s = await db.prepare(`SELECT id FROM stores WHERE status = 'suspended'`).all<{ id: string }>()
    suspended = new Set((s.results ?? []).map((r) => r.id))
  } catch { /* 마이그레이션 전이면 금칙어만 거름 */ }
  return rows.filter((r) => {
    const sid = r.salon_id ?? ""
    if (hidden.has("salon_style:" + r.id) || (sid && (hidden.has("salon:" + sid) || suspended.has(sid)))) return false
    return findBlocked(r.name, r.description, r.tags) === null
  })
}

export async function checkUpload(db: D1Database, storeId: string, f: { name?: string | null; description?: string | null; tags?: string | null }) {
  try {
    const s = await db.prepare(`SELECT status FROM stores WHERE id = ?`).bind(storeId).first<{ status: string }>()
    if (s?.status === "suspended") return bi("운영 정책 위반으로 업로드가 정지된 계정입니다", "This account is suspended for violating our content rules")
  } catch { /* 마이그레이션 전 */ }
  if (findBlocked(f.name, f.description, f.tags)) {
    return bi("사용할 수 없는 표현이 들어 있습니다. 이름과 설명을 고쳐 주세요", "The name or description contains words that aren't allowed")
  }
  return null
}

// ----------------------------------------------------------------------------
// (2026-12-18) 신고 대상 — 헤어(미용실 스타일) · 미용실 · 의상(상품)
//   숨김은 그 줄의 status 를 'hidden' 으로 바꿔서 합니다.
//   지도·메뉴판·앱 API(/api/salons/*, /api/shops/*)가 이미 status = 'active' 만 보여 주므로
//   앱과 웹에서 함께 사라집니다. ugc_hidden 에는 왜 숨겼는지(auto_reports | admin)를 남깁니다.
// ----------------------------------------------------------------------------
export const REPORT_TARGETS = ["salon_style", "salon", "product"] as const
export type ReportTarget = (typeof REPORT_TARGETS)[number]

const TARGET_SQL: Record<ReportTarget, { owner: string; table: string; idCol: string }> = {
  salon_style: {
    owner: `SELECT sa.store_id AS store_id, sa.id AS salon_id FROM salon_styles ss JOIN salons sa ON sa.id = ss.salon_id WHERE ss.id = ?`,
    table: "salon_styles",
    idCol: "id",
  },
  salon: { owner: `SELECT store_id, id AS salon_id FROM salons WHERE id = ?`, table: "salons", idCol: "id" },
  product: { owner: `SELECT store_id, NULL AS salon_id FROM products WHERE CAST(id AS TEXT) = ?`, table: "products", idCol: "CAST(id AS TEXT)" },
}

/** 신고 대상이 있으면 그것을 올린 입점사 · 미용실 id, 없으면 null */
export async function resolveTarget(db: D1Database, type: ReportTarget, id: string) {
  const row = await db.prepare(TARGET_SQL[type].owner).bind(id).first<{ store_id: string | null; salon_id: string | null }>()
  return row ? { storeId: row.store_id ?? null, salonId: row.salon_id ?? null } : null
}

/** 대상을 숨기거나(hidden) 다시 보이게(active) 함. 상품 표에 status 컬럼이 없으면 ugc_hidden 기록만 남김 */
export async function setTargetStatus(db: D1Database, type: ReportTarget, id: string, status: "hidden" | "active") {
  const t = TARGET_SQL[type]
  if (type === "product") {
    const cols = await db.prepare(`PRAGMA table_info(products)`).all<{ name: string }>()
    if (!(cols.results ?? []).some((c) => c.name === "status")) return
  }
  await db.prepare(`UPDATE ${t.table} SET status = ? WHERE ${t.idCol} = ?`).bind(status, id).run()
}

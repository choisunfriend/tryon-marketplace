// /api/admin/reports  (2026-12-17) 신고 처리 — 플랫폼 운영자 전용
//   GET   ?status=open|all   → { success, reports: [...], hidden: [...] }
//   PATCH body { id, action }
//     action: "dismiss"  → 문제없음, 자동 숨김이 걸려 있었으면 풀기
//             "remove"   → 콘텐츠 숨김(목록·앱에서 빠짐)
//             "warn"     → 콘텐츠 숨김 + 그 미용실 경고 1회 (3회면 자동 정지)
//             "suspend"  → 콘텐츠 숨김 + 그 미용실 정지(모든 스타일 비공개, 업로드 금지)
//             "unsuspend"→ 정지 해제
//   목표: 접수 후 24시간 안에 처리
import { NextResponse } from "next/server"
import { fail, noStore, requireAdmin } from "@/lib/admin-guard"
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"

const ACTIONS = ["dismiss", "remove", "warn", "suspend", "unsuspend"] as const
const WARN_LIMIT = 3

async function platform(request: Request) {
  const g = await requireAdmin(request)
  if ("err" in g) return { err: g.err }
  if (g.session.role !== "platform") return { err: fail(bi("플랫폼 운영자만 볼 수 있습니다", "Platform operators only"), 403) }
  return { db: g.db, who: String(g.session.sid ?? "platform") }
}

async function handleGET(request: Request) {
  const p = await platform(request)
  if ("err" in p) return p.err
  const all = new URL(request.url).searchParams.get("status") === "all"
  try {
    const reports = await p.db.prepare(
      `SELECT r.*, (SELECT COUNT(DISTINCT reporter) FROM ugc_reports x WHERE x.target_type = r.target_type AND x.target_id = r.target_id) AS report_count,
              EXISTS(SELECT 1 FROM ugc_hidden h WHERE h.target_type = r.target_type AND h.target_id = r.target_id) AS hidden
         FROM ugc_reports r ${all ? "" : "WHERE r.status = 'open'"} ORDER BY r.created_at ASC LIMIT 500`
    ).all()
    return NextResponse.json({ success: true, reports: reports.results ?? [] }, { headers: noStore })
  } catch {
    return fail(bi("migrations/0010_ugc_safety.sql 을 실행하세요", "Run migrations/0010_ugc_safety.sql"), 500)
  }
}

async function handlePATCH(request: Request) {
  const p = await platform(request)
  if ("err" in p) return p.err
  const body = await request.json().catch(() => null) as { id?: unknown; action?: unknown } | null
  const action = String(body?.action ?? "") as (typeof ACTIONS)[number]
  if (!body || typeof body.id !== "string" || !ACTIONS.includes(action)) return fail(bi("요청이 올바르지 않습니다", "Invalid request"))

  const r = await p.db.prepare(`SELECT * FROM ugc_reports WHERE id = ?`).bind(body.id)
    .first<{ target_type: string; target_id: string; salon_id: string | null }>()
  if (!r) return fail(bi("신고를 찾을 수 없습니다", "Report not found"), 404)

  const stmts = []
  const closeAll = (status: string) => p.db.prepare(
    `UPDATE ugc_reports SET status = ?, resolved_at = datetime('now'), resolved_by = ? WHERE target_type = ? AND target_id = ? AND status = 'open'`
  ).bind(status, p.who, r.target_type, r.target_id)
  const hide = () => p.db.prepare(
    `INSERT INTO ugc_hidden (target_type, target_id, reason) VALUES (?, ?, 'admin')
     ON CONFLICT(target_type, target_id) DO UPDATE SET reason = 'admin'`
  ).bind(r.target_type, r.target_id)

  if (action === "dismiss") {
    stmts.push(closeAll("dismissed"))
    stmts.push(p.db.prepare(`DELETE FROM ugc_hidden WHERE target_type = ? AND target_id = ? AND reason = 'auto_reports'`).bind(r.target_type, r.target_id))
  } else if (action === "unsuspend") {
    if (!r.salon_id) return fail(bi("미용실 정보가 없는 신고입니다", "No salon on this report"))
    stmts.push(p.db.prepare(`UPDATE stores SET suspended = 0 WHERE id = ?`).bind(r.salon_id))
  } else {
    stmts.push(hide(), closeAll("removed"))
    if (r.salon_id && action === "warn") {
      stmts.push(p.db.prepare(`UPDATE stores SET warnings = warnings + 1, suspended = CASE WHEN warnings + 1 >= ? THEN 1 ELSE suspended END WHERE id = ?`).bind(WARN_LIMIT, r.salon_id))
    }
    if (r.salon_id && action === "suspend") stmts.push(p.db.prepare(`UPDATE stores SET suspended = 1 WHERE id = ?`).bind(r.salon_id))
  }
  await p.db.batch(stmts)
  return NextResponse.json({ success: true }, { headers: noStore })
}

export const GET = withLang(handleGET)
export const PATCH = withLang(handlePATCH)

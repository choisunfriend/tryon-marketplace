// /api/admin/reports  (2026-12-17) 신고 처리 — 플랫폼 운영자 전용
//   GET   ?status=open|all   → { success, reports: [...], hidden: [...] }
//   PATCH body { id, action }
//     action: "dismiss"  → 문제없음, 자동 숨김이 걸려 있었으면 풀기
//             "remove"   → 콘텐츠 숨김(목록·앱에서 빠짐)
//             "warn"     → 콘텐츠 숨김 + 올린 입점사 경고 1회 (3회면 자동 정지)
//             "suspend"  → 콘텐츠 숨김 + 올린 입점사 정지(stores.status = suspended → 모든 헤어·의상 비공개)
//   (2026-12-18) 대상: salon_style · salon · product(의상). 숨김은 그 줄의 status = hidden
//             "unsuspend"→ 정지 해제
//   목표: 접수 후 24시간 안에 처리
import { NextResponse } from "next/server"
import { fail, noStore, requireAdmin } from "@/lib/admin-guard"
import { withLang } from "@/i18n/api"
import { bi } from "@/i18n/l"
import { REPORT_TARGETS, resolveTarget, setTargetStatus, type ReportTarget } from "@/lib/ugc-server"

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
    .first<{ target_type: string; target_id: string; store_id: string | null }>()
  if (!r) return fail(bi("신고를 찾을 수 없습니다", "Report not found"), 404)
  const type = r.target_type as ReportTarget
  if (!REPORT_TARGETS.includes(type)) return fail(bi("알 수 없는 신고 대상입니다", "Unknown target"))
  // (2026-12-18) 경고·정지는 콘텐츠를 올린 입점사(stores)에 겁니다. 예전 신고는 store_id 가 비어 있어 지금 찾음
  const storeId = r.store_id ?? (await resolveTarget(p.db, type, r.target_id))?.storeId ?? null
  if ((action === "warn" || action === "suspend" || action === "unsuspend") && !storeId) {
    return fail(bi("입점사 정보가 없는 신고입니다", "No store on this report"))
  }

  const closeAll = (status: string) => p.db.prepare(
    `UPDATE ugc_reports SET status = ?, resolved_at = datetime('now'), resolved_by = ? WHERE target_type = ? AND target_id = ? AND status = 'open'`
  ).bind(status, p.who, r.target_type, r.target_id).run()

  if (action === "dismiss") {
    await closeAll("dismissed")
    // 신고 누적으로 자동 숨김된 것만 다시 보이게 (운영자가 직접 지운 것은 그대로)
    const auto = await p.db.prepare(`SELECT 1 AS x FROM ugc_hidden WHERE target_type = ? AND target_id = ? AND reason = 'auto_reports'`)
      .bind(r.target_type, r.target_id).first()
    if (auto) {
      await p.db.prepare(`DELETE FROM ugc_hidden WHERE target_type = ? AND target_id = ?`).bind(r.target_type, r.target_id).run()
      await setTargetStatus(p.db, type, r.target_id, "active")
    }
  } else if (action === "unsuspend") {
    await p.db.prepare(`UPDATE stores SET status = 'active', suspended = 0 WHERE id = ? AND status = 'suspended'`).bind(storeId).run()
  } else {
    await p.db.prepare(
      `INSERT INTO ugc_hidden (target_type, target_id, reason) VALUES (?, ?, 'admin')
       ON CONFLICT(target_type, target_id) DO UPDATE SET reason = 'admin'`
    ).bind(r.target_type, r.target_id).run()
    await setTargetStatus(p.db, type, r.target_id, "hidden")
    await closeAll("removed")
    if (action === "warn") {
      await p.db.prepare(
        `UPDATE stores SET warnings = warnings + 1,
                status = CASE WHEN warnings + 1 >= ? THEN 'suspended' ELSE status END
          WHERE id = ?`
      ).bind(WARN_LIMIT, storeId).run()
    }
    if (action === "suspend") await p.db.prepare(`UPDATE stores SET status = 'suspended' WHERE id = ?`).bind(storeId).run()
  }
  return NextResponse.json({ success: true }, { headers: noStore })
}

export const GET = withLang(handleGET)
export const PATCH = withLang(handlePATCH)

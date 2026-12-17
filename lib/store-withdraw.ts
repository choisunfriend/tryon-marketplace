// ============================================================================
// (2026-12-08) 판매자(입점사) 탈퇴 — 앱스토어 5.1.1(v): 앱에서 만든 계정은 앱 안에서 지울 수 있어야 함
// ============================================================================
//   · 직원(staff) 계정 → 그 계정과 그 계정의 푸시 기기만 지움 (입점사는 그대로)
//   · 대표(owner) 계정 → 입점사 통째로 탈퇴
//       ① 앞으로의 예약은 미용실 쪽 취소로 바꿈(손님 예약 내역에는 "취소됨"으로 남음)
//       ② 미용실·헤어스타일·매장 숨김, 상품은 보관(archived) — 지도·쇼핑몰에서 바로 사라짐
//       ③ 푸시 기기 · 이 입점사의 모든 로그인 계정(대표·직원) 삭제 → 다시 로그인 불가, 같은 이메일로 새로 가입 가능
//       ④ 입점사 줄은 남기고(지난 주문·정산 기록이 이 id 를 가리킴) 상태를 정지 + 연락처를 지움
//          판매·정산 기록(ledger_entries·payouts)이 있으면 사업자 정보·정산 계좌는 법정 보관을 위해 남김
//          (전자상거래법 거래 기록 5년) · 기록이 없으면 그것도 지움
//   지운 계정의 세션 토큰은 다음 요청에서 바로 막힘 — admin-guard·seller/push 가 매번 store_users 를 다시 봄
// ============================================================================
import type { D1Database } from "@/lib/products-db"

async function run(db: D1Database, sql: string, ...args: unknown[]): Promise<void> {
  try {
    await db.prepare(sql).bind(...args).run()
  } catch (e) {
    // 아직 마이그레이션을 안 한 테이블(예약·매장 등)은 지울 것도 없음 — 그 밖의 오류만 알림
    const msg = String((e as Error)?.message || e)
    if (!/no such (table|column)/i.test(msg)) throw e
  }
}

async function hasMoneyRecords(db: D1Database, storeId: string): Promise<boolean> {
  for (const t of ["ledger_entries", "payouts"]) {
    try {
      const r = await db.prepare(`SELECT 1 AS x FROM ${t} WHERE store_id = ? LIMIT 1`).bind(storeId).first<{ x: number }>()
      if (r) return true
    } catch { /* 테이블 없음 */ }
  }
  return false
}

export async function deleteStaffUser(db: D1Database, userId: string): Promise<void> {
  await run(db, `DELETE FROM push_devices WHERE user_id = ?`, userId)
  await run(db, `DELETE FROM store_users WHERE id = ? AND role = 'staff'`, userId)
}

export async function withdrawStore(db: D1Database, storeId: string): Promise<{ keptBusinessRecords: boolean }> {
  const now = new Date().toISOString()
  const today = now.slice(0, 10)

  // ① 앞으로의 예약 취소 (미용실 쪽 취소)
  await run(
    db,
    `UPDATE salon_bookings SET status = 'cancelled', cancelled_by = 'salon', updated_at = ?
      WHERE date >= ? AND status IN ('requested','confirmed')
        AND salon_id IN (SELECT id FROM salons WHERE store_id = ?)`,
    now, today, storeId
  )
  // ② 공개 화면에서 내림
  await run(db, `UPDATE salon_styles SET status = 'hidden' WHERE salon_id IN (SELECT id FROM salons WHERE store_id = ?)`, storeId)
  await run(db, `UPDATE salons SET status = 'hidden' WHERE store_id = ?`, storeId)
  await run(db, `UPDATE shops SET status = 'hidden' WHERE store_id = ?`, storeId)
  await run(db, `UPDATE products SET status = 'archived' WHERE store_id = ?`, storeId)
  // ③ 기기·계정
  await run(db, `DELETE FROM push_devices WHERE store_id = ?`, storeId)
  await run(db, `DELETE FROM store_users WHERE store_id = ?`, storeId)
  // ④ 입점사 줄 — 정지 + 개인 연락처 지움
  const keep = await hasMoneyRecords(db, storeId)
  await run(
    db,
    `UPDATE stores SET status = 'suspended', review_note = ?, contact_email = NULL, contact_name = NULL, contact_phone = NULL,
            updated_at = ?${keep ? "" : ", business_info = NULL, payout_account = NULL, payout_ref = NULL, payout_status = 'not_connected'"}
      WHERE id = ?`,
    "탈퇴 / Withdrawn", now, storeId
  )
  await run(db, `UPDATE stores SET withdrawn_at = ? WHERE id = ?`, now, storeId) // 0017 마이그레이션 전이면 건너뜀
  return { keptBusinessRecords: keep }
}

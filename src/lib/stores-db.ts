import { countryOf } from "@/lib/countries"
import type { D1Database } from "@/lib/products-db"
import { bi } from "@/i18n/l"
import { hashPassword, type AdminRole } from "@/lib/security"

// ============================================================================
// (2026-11-01) 입점사(stores) · 관리 계정(store_users) — D1
// 테이블은 migrations/0001_multi_store.sql 로 만듭니다.
// ============================================================================

export type StoreStatus = "pending" | "active" | "suspended"
export const STORE_STATUSES: StoreStatus[] = ["pending", "active", "suspended"]

export interface StoreRow {
  id: string
  slug: string
  name: string
  status: StoreStatus
  commission_rate: number
  contact_email: string | null
  created_at: string
  updated_at: string
  // 0002
  country: string
  currency: string
  review_status: "pending" | "approved" | "rejected"
  review_note: string | null
  applied_at: string | null
  reviewed_at: string | null
  contact_name: string | null
  contact_phone: string | null
  business_info: string | null
  payout_provider: string | null
  payout_status: string
  payout_ref: string | null
  payout_account: string | null
  // 0011 — 1 = 샘플 입점사(상품 구매 불가 표시)
  is_demo?: number
}

export type ReviewStatus = StoreRow["review_status"]

export interface StoreUserRow {
  id: string
  store_id: string | null
  email: string
  password_hash: string
  role: AdminRole
  disabled: number
}

// slug: 영문 소문자·숫자·- , 2~30자, 앞뒤 - 없음, "--" 없음 (R2 폴더 "{slug}--..." 앞머리로 씀)
export const SLUG_RE = /^(?!.*--)[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$/
export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/

export async function findUserByEmail(db: D1Database, email: string) {
  return db
    .prepare(`SELECT id, store_id, email, password_hash, role, disabled FROM store_users WHERE email = ? COLLATE NOCASE`)
    .bind(email.trim())
    .first<StoreUserRow>()
}

export async function touchLogin(db: D1Database, userId: string) {
  await db.prepare(`UPDATE store_users SET last_login_at = ? WHERE id = ?`).bind(new Date().toISOString(), userId).run()
}

export async function getStore(db: D1Database, id: string) {
  return db.prepare(`SELECT * FROM stores WHERE id = ?`).bind(id).first<StoreRow>()
}

/** (2026-11-30) 상품이 샘플 입점사 것인지 — 상품 페이지의 「구매하기 / 샘플 상품」 버튼을 정함
 *  모르면(입점사 없음·DB 없음·0011 마이그레이션 전) 안전하게 샘플로 봄 */
export async function isSampleProduct(db: D1Database | null, productId: string): Promise<boolean> {
  if (!db) return true
  try {
    const row = await db
      .prepare(`SELECT s.is_demo AS is_demo FROM products p JOIN stores s ON s.id = p.store_id WHERE p.id = ?`)
      .bind(productId)
      .first<{ is_demo: number | null }>()
    return !row || row.is_demo !== 0
  } catch {
    return true
  }
}

export async function listStores(db: D1Database) {
  const r = await db
    .prepare(
      `SELECT s.*,
              (SELECT COUNT(*) FROM products p WHERE p.store_id = s.id) AS product_count,
              (SELECT GROUP_CONCAT(email, ', ') FROM store_users u WHERE u.store_id = s.id AND u.role = 'owner') AS owner_emails
         FROM stores s ORDER BY s.created_at DESC`
    )
    .all<StoreRow & { product_count: number; owner_emails: string | null }>()
  return r.results ?? []
}

// 입점사 + 대표 계정을 한 번에 만듦
export async function createStoreWithOwner(
  db: D1Database,
  input: { slug: string; name: string; ownerEmail: string; ownerPassword: string; status?: StoreStatus; country?: string }
) {
  const now = new Date().toISOString()
  const storeId = crypto.randomUUID()
  const userId = crypto.randomUUID()
  const hash = await hashPassword(input.ownerPassword)
  const status = input.status ?? "active"
  const country = countryOf(input.country) ?? countryOf("KR")!

  if (await db.prepare(`SELECT 1 FROM stores WHERE slug = ?`).bind(input.slug).first()) {
    throw new Error(bi("이미 쓰는 slug 입니다", "That slug is already in use"))
  }
  if (await findUserByEmail(db, input.ownerEmail)) throw new Error(bi("이미 가입된 이메일입니다", "That email is already registered"))

  await db
    .prepare(
      `INSERT INTO stores (id, slug, name, status, contact_email, country, currency, review_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?)`
    )
    .bind(storeId, input.slug, input.name, status, input.ownerEmail, country.code, country.currency, now, now)
    .run()
  try {
    await db
      .prepare(
        `INSERT INTO store_users (id, store_id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'owner', ?)`
      )
      .bind(userId, storeId, input.ownerEmail.trim(), hash, now)
      .run()
  } catch (e) {
    await db.prepare(`DELETE FROM stores WHERE id = ?`).bind(storeId).run() // 계정이 실패하면 스토어도 되돌림
    throw e
  }
  return getStore(db, storeId)
}

export async function updateStore(
  db: D1Database,
  id: string,
  input: { name?: string; status?: StoreStatus; commission_rate?: number; is_demo?: boolean }
) {
  const sets: string[] = []
  const vals: unknown[] = []
  const add = (col: string, v: unknown) => {
    sets.push(`${col} = ?`)
    vals.push(v)
  }
  if (input.name !== undefined) add("name", input.name)
  if (input.status !== undefined) add("status", input.status)
  // 운영자가 직접 영업 시작시키면 심사도 승인으로 봄
  if (input.status === "active") add("review_status", "approved")
  if (input.commission_rate !== undefined) add("commission_rate", input.commission_rate)
  if (input.is_demo !== undefined) add("is_demo", input.is_demo ? 1 : 0)
  if (!sets.length) throw new Error(bi("바꿀 값이 없습니다", "Nothing to update"))
  sets.push("updated_at = ?")
  vals.push(new Date().toISOString())
  const r = await db.prepare(`UPDATE stores SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, id).run()
  if (!r.meta?.changes) return null
  return getStore(db, id)
}

// 입점사에 계정 추가 (owner 또는 staff)
export async function addStoreUser(
  db: D1Database,
  input: { storeId: string; email: string; password: string; role: "owner" | "staff" }
) {
  if (await findUserByEmail(db, input.email)) throw new Error(bi("이미 가입된 이메일입니다", "That email is already registered"))
  const id = crypto.randomUUID()
  await db
    .prepare(`INSERT INTO store_users (id, store_id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(id, input.storeId, input.email.trim(), await hashPassword(input.password), input.role, new Date().toISOString())
    .run()
  return { id, email: input.email.trim(), role: input.role }
}

// ----------------------------------------------------------------------------
// 입점 신청 (공개) — 심사 중(status=pending · review_status=pending) 입점사 + 대표 계정
// ----------------------------------------------------------------------------
export interface Application {
  country: string
  slug: string
  name: string
  contactName: string
  contactPhone: string
  email: string
  password: string
  business: Record<string, string>
  payoutAccount: Record<string, string> | null
}

export async function createApplication(db: D1Database, a: Application) {
  const country = countryOf(a.country)
  if (!country) throw new Error(bi("지원하지 않는 나라입니다", "That country isn't supported"))
  if (await db.prepare(`SELECT 1 FROM stores WHERE slug = ?`).bind(a.slug).first()) throw new Error(bi("이미 쓰는 주소(slug)입니다", "That address (slug) is already in use"))
  if (await findUserByEmail(db, a.email)) throw new Error(bi("이미 가입된 이메일입니다. 거절된 신청이라면 판매자 로그인 화면에서 신청 정보를 지운 뒤 다시 신청해 주세요", "That email is already registered. If your application was rejected, erase it from the seller sign-in page and apply again"))

  const now = new Date().toISOString()
  const storeId = crypto.randomUUID()
  const hash = await hashPassword(a.password)
  await db
    .prepare(
      `INSERT INTO stores (id, slug, name, status, contact_email, country, currency, review_status, applied_at,
                           contact_name, contact_phone, business_info, payout_provider, payout_account, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      storeId, a.slug, a.name, a.email, country.code, country.currency, now,
      a.contactName, a.contactPhone, JSON.stringify(a.business), country.payoutProvider,
      a.payoutAccount ? JSON.stringify(a.payoutAccount) : null, now, now
    )
    .run()
  try {
    await db
      .prepare(`INSERT INTO store_users (id, store_id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'owner', ?)`)
      .bind(crypto.randomUUID(), storeId, a.email.trim(), hash, now)
      .run()
  } catch (e) {
    await db.prepare(`DELETE FROM stores WHERE id = ?`).bind(storeId).run()
    throw e
  }
  return storeId
}

// 심사: 승인 → 영업 시작(active) / 거절 → 사유 남김(로그인 때 신청자에게 보임)
export async function reviewStore(db: D1Database, id: string, decision: "approve" | "reject", note: string | null) {
  const now = new Date().toISOString()
  const r =
    decision === "approve"
      ? await db
          .prepare(`UPDATE stores SET review_status = 'approved', status = 'active', review_note = ?, reviewed_at = ?, updated_at = ? WHERE id = ? AND review_status <> 'approved'`)
          .bind(note, now, now, id)
          .run()
      : await db
          .prepare(`UPDATE stores SET review_status = 'rejected', status = 'pending', review_note = ?, reviewed_at = ?, updated_at = ? WHERE id = ? AND review_status = 'pending'`)
          .bind(note, now, now, id)
          .run()
  if (!r.meta?.changes) return null
  return getStore(db, id)
}

// ----------------------------------------------------------------------------
// (2026-12-26) 계정 목록·중지 — 입점사 계정(대표·직원)
// ----------------------------------------------------------------------------
export interface StoreUserItem {
  id: string
  email: string
  role: AdminRole
  disabled: number
  created_at: string
  last_login_at: string | null
}

export async function listStoreUsers(db: D1Database, storeId: string) {
  const r = await db
    .prepare(`SELECT id, email, role, disabled, created_at, last_login_at FROM store_users WHERE store_id = ? ORDER BY role, created_at`)
    .bind(storeId)
    .all<StoreUserItem>()
  return r.results ?? []
}

export async function getStoreUser(db: D1Database, storeId: string, userId: string) {
  return db
    .prepare(`SELECT id, store_id, email, password_hash, role, disabled FROM store_users WHERE id = ? AND store_id = ?`)
    .bind(userId, storeId)
    .first<StoreUserRow>()
}

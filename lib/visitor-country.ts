// ============================================================================
// (2026-12-02) 접속 국가별 쇼핑몰 — 접속한 나라(Cloudflare CF-IPCountry)의 입점사 상품만 목록에 보임
//   · 개인 위치(GPS)가 아니라 접속 IP 의 "나라"만 씀 — IP 는 저장하지 않음
//   · 나라를 모르면(로컬 개발·빌드·XX·T1) 거르지 않고 전체를 보여 줌
//   · 상품 상세 페이지(주소로 직접·지도에서 들어옴)는 나라와 상관없이 열림 — 목록에서만 거름
//   · 다른 나라 쇼핑몰로 옮겨 가는 기능은 아직 없음(지도에서 다른 나라 매장으로 이동)
// ============================================================================

import { headers } from "next/headers"
import { getProductsDb, PRODUCTS_TABLE } from "@/lib/products-db"

export async function visitorCountry(): Promise<string | null> {
  try {
    const h = await headers()
    const c = (h.get("cf-ipcountry") ?? "").toUpperCase()
    return /^[A-Z]{2}$/.test(c) && c !== "XX" && c !== "T1" ? c : null
  } catch {
    return null // 요청 밖(빌드·정적 생성) — 거르지 않음
  }
}

const CACHE_MS = 60_000
const idCache = new Map<string, { at: number; ids: Set<string> }>()

/** 접속 국가 입점사의 상품 id 묶음 — null 이면 거르지 않음(나라 모름·DB 없음·오류) */
export async function productIdsForVisitor(): Promise<Set<string> | null> {
  const country = await visitorCountry()
  if (!country) return null
  const hit = idCache.get(country)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.ids
  try {
    const db = await getProductsDb()
    if (!db) return null
    // store_id 가 없는 예전 상품은 기본 입점사(default) 것으로 봄
    const r = await db
      .prepare(
        `SELECT p.id AS id FROM ${PRODUCTS_TABLE} p
           JOIN stores s ON s.id = COALESCE(p.store_id, 'default')
          WHERE s.country = ?`
      )
      .bind(country)
      .all<{ id: string }>()
    const ids = new Set((r.results ?? []).map((x) => String(x.id)))
    idCache.set(country, { at: Date.now(), ids })
    return ids
  } catch (e) {
    console.warn("[visitor-country] 나라별 상품을 못 골라 전체를 보여 줍니다:", e)
    return null
  }
}

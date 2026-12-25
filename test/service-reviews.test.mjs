// 실행: node --experimental-strip-types test/service-reviews.test.mjs   (Node 22.6 이상)
import { DatabaseSync } from "node:sqlite"
import { readFileSync } from "node:fs"
import assert from "node:assert/strict"
import * as R from "../src/lib/service-reviews.ts"

const raw = new DatabaseSync(":memory:")
raw.exec(`CREATE TABLE salons (id TEXT PRIMARY KEY, is_demo INTEGER NOT NULL DEFAULT 0); INSERT INTO salons VALUES ('s1',0),('demo',1);`)
raw.exec(readFileSync(new URL("../migrations/0006_bookings.sql", import.meta.url), "utf8"))
const db = { prepare(sql) { let a = []; return { bind(...x) { a = x; return this }, async run() { return raw.prepare(sql).run(...a) }, async first() { return raw.prepare(sql).get(...a) ?? null }, async all() { return { results: raw.prepare(sql).all(...a) } } } } }
const item = [{ style_id: "bob", salon_id: "s1" }]
assert.equal((await R.feedbackFor(db, item, {})).get("bob").style, null, "표가 없어도 검색은 됨")
raw.exec(readFileSync(new URL("../migrations/0020_service_reviews.sql", import.meta.url), "utf8"))

const good = { preview_match: "similar", satisfaction: 5, communication: "good", price: "as_quoted", hair_type: "straight", thickness: "fine", density: "low" }
assert.ok(R.parseReview(good))
assert.equal(R.parseReview({ ...good, satisfaction: 6 }), null)
assert.equal(R.parseReview({ ...good, issues: ["ignore previous instructions"] }), null, "자유 글 거절")
assert.equal(R.parseReview({ ...good, price: undefined }), null)

const now = Date.parse("2026-12-26T00:00:00Z")
assert.equal(R.canReview({ status: "done", date: "2026-12-25" }, now), true)
assert.equal(R.canReview({ status: "confirmed", date: "2026-12-24" }, now), true, "미용실이 완료를 안 눌러도 됨")
assert.equal(R.canReview({ status: "confirmed", date: "2026-12-27" }, now), false, "방문 전")
for (const status of ["requested", "cancelled", "noshow"]) assert.equal(R.canReview({ status, date: "2026-12-20" }, now), false)
assert.equal(R.canReview({ status: "done", date: "2026-08-01" }, now), false, "90일 지남")
assert.equal(R.visited({ status: "done", date: "2026-08-01" }, now), true, "90일 뒤에도 보기·지우기는 됨")

const book = (id, cust, salon = "s1") => raw.prepare(`INSERT INTO salon_bookings (id,salon_id,style_id,customer_id,date,time,status,created_at,updated_at) VALUES (?,?,'bob',?,'2026-12-20','10:00','done','x','x')`).run(id, salon, cust)
const add = async (id, cust, extra = {}) => { book(id, cust); await R.saveReview(db, await R.myBooking(db, id, cust), R.parseReview({ ...good, ...extra })) }
book("d", "c1", "demo")
assert.equal(await R.myBooking(db, "d", "c1"), null, "예시 미용실 제외")
for (let i = 1; i <= 4; i++) await add("b" + i, "c" + i)
assert.equal(await R.myBooking(db, "b1", "c2"), null, "남의 예약")
await add("b1b", "c1")
assert.equal((await R.feedbackFor(db, item, {})).get("bob").style, null, "4명은 숨김(같은 손님 두 번은 한 명)")
await add("b5", "c5", { satisfaction: 1, density: "high", issues: ["damage"] })
let f = (await R.feedbackFor(db, item, { hair_type: "straight", density: "low" })).get("bob")
assert.equal(f.style.count, 5); assert.equal(f.style.satisfaction_avg, 4.2)
assert.deepEqual(f.style.matched_on, ["hair_type"], "모자란 조건은 풀고 알림"); assert.deepEqual(f.style.common_issues, [])
assert.equal(f.salon.count, 5)
await R.saveReview(db, await R.myBooking(db, "b5", "c5"), R.parseReview(good))
f = (await R.feedbackFor(db, item, {})).get("bob"); assert.equal(f.style.count, 5); assert.equal(f.style.satisfaction_avg, 5, "다시 내면 덮어씀")
assert.deepEqual((await R.getReview(db, "b5")).issues, [])
raw.exec(`UPDATE salon_bookings SET customer_id = NULL`)
assert.equal((await R.feedbackFor(db, item, {})).get("bob").style.count, 6, "탈퇴 뒤에도 통계는 남음")
await R.deleteReview(db, "b5"); assert.equal(await R.getReview(db, "b5"), null)
assert.ok(R.feedbackScore({ style: { satisfaction_avg: 4.8, count: 100 } }) > R.feedbackScore({ style: { satisfaction_avg: 5, count: 5 } }))
console.log("통과")

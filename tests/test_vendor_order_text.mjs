import test from "node:test";
import assert from "node:assert/strict";
import {parseKakaoOrder} from "../static/workhub-vendor-orders.js";

test("Kakao headers, models, pack sizes and units", () => {
  const text = [
    "--------------- 2026년 12월 24일 목요일 ---------------",
    "[발주 담당] [오후 1:23] 1. 스텐 찜솥 28cm (10입) 2박스",
    "양면도마 대 3개, 무쇠팬 28cm + 뒤집개 5개입 x 4BOX",
    "2026년 12월 24일 오전 9:30, 담당 : 제품 B 1,000EA 부탁드립니다!",
  ].join("\r\n");
  assert.deepEqual(parseKakaoOrder(text), [
    {line: 2, name: "스텐 찜솥 28cm", incoming: "10", count: "2", unit: "box"},
    {line: 3, name: "양면도마 대", incoming: "", count: "3", unit: "ea"},
    {line: 3, name: "무쇠팬 28cm + 뒤집개", incoming: "5", count: "4", unit: "box"},
    {line: 4, name: "제품 B", incoming: "", count: "1000", unit: "ea"},
  ]);
});

test("table columns are explicit; no invented units for bare numbers", () => {
  assert.deepEqual(parseKakaoOrder("상품명\t입수량\t박스\n찜솥 28cm\t12\t3")[0],
    {line: 2, name: "찜솥 28cm", incoming: "12", count: "3", unit: "box"});
  assert.equal(parseKakaoOrder("도마 5")[0].unit, "");
});

test("non-orders, ambiguous quantities and totals require review, not silent omission", () => {
  for (const line of ["연락처 010-0000-0000", "도마 2박스 취소", "취소 도마 3개", "주소: 테스트로 2",
                      "총 5박스", "냄비 28cm", "도마 -2개", "냄비 1.5박스", "냄비 2박스 3개", "칼 0개"]) {
    const rows = parseKakaoOrder(line);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].count, "", line);
  }
  assert.throws(() => parseKakaoOrder("도마 2개\n".repeat(51)), /50행/);
  assert.throws(() => parseKakaoOrder("가".repeat(20001)), /20,000/);
  assert.throws(() => parseKakaoOrder("  "), /발주/);
});

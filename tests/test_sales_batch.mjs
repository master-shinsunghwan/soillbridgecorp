import assert from "node:assert/strict";
import test from "node:test";
import {groupDownloads} from "../static/workhub-sales-batch.js";

const now = Date.now();
const start = now - 50000;
function set(time, suffix = "") {
  return ["Good", "Sales_Seller", "Sales_Suppler"].map((kind, i) => ({
    name: "Statistics_" + kind + "_2026-12-21" + suffix + ".xls",
    size: 11, lastModified: time + i * 1000,
  }));
}
const scan = files => groupDownloads(files, start, now);

test("ignore historical, in-progress and unrelated files", () => {
  const files = set(start);
  assert.deepEqual(scan([...set(start - 3000), ...files.slice(0, 2),
    {...files[2], name: files[2].name + ".crdownload"}, {...files[2], size: 0},
    {...files[2], lastModified: now - 500}, {...files[2], name: "other.xls"}]),
    {batches: [], count: 2});
});

test("two same-day exports are ordered, with a stable id per set", () => {
  const first = set(start);
  const second = set(start + 6000, " (1)");
  second[2].name = second[2].name.replace("Suppler", "Supplier");
  const result = scan([...second, ...first].reverse());
  assert.equal(result.batches.length, 2);
  assert.equal(result.batches[0].id, scan(first).batches[0].id);
  assert.notEqual(result.batches[0].id, result.batches[1].id);
  assert.deepEqual(result.batches[1].items, [second[1], second[2], second[0]]);
});

test("reject stale partial groups and mismatched download days", () => {
  const a = set(start);
  const b = set(start + 9000);
  b[2].name = b[2].name.replace("12-21", "12-22");
  assert.equal(scan([a[0], a[1], b[2]]).batches.length, 0);
  const old = start - 1800000;
  assert.equal(groupDownloads([...set(old).slice(0, 2), a[2]], old, now).batches.length, 0);
});

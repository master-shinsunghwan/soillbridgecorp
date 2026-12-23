const names = /^Statistics_(Good|Sales_Seller|Sales_Suppl(?:er|ier))_(\d{4}-\d{2}-\d{2})(?: ?\(\d+\))?\.xlsx?$/i;
const labels = {seller: "판매사별", supplier: "공급사별", product: "상품별"};
const endpoint = "/api/sales-report-batch";
const day = 86400000;

function metadata({name, size, lastModified}) {
  return {name, size, lastModified};
}

export function groupDownloads(files, since, now = Date.now()) {
  const batches = [];
  let partial = {};
  let start = 0;
  let stamp = "";
  for (const file of files.filter(f => f.size && f.lastModified >= since && f.lastModified <= now - 2000)
      .sort((a, b) => a.lastModified - b.lastModified || a.name.localeCompare(b.name))) {
    const match = names.exec(file.name);
    if (!match) continue;
    const code = match[1].toLowerCase();
    const kind = code === "good" ? "product" : code === "sales_seller" ? "seller" : "supplier";
    if (match[2] !== stamp || file.lastModified - start > 20 * 60000 || partial[kind]) {
      partial = {};
      start = file.lastModified;
      stamp = match[2];
    }
    partial[kind] = file;
    if (Object.keys(partial).length === 3) {
      const items = Object.keys(labels).map(k => partial[k]);
      batches.push({items, id: JSON.stringify(items.map(metadata)), time: file.lastModified});
      partial = {};
    }
  }
  return {batches, count: Object.keys(partial).length};
}

// FileSystemDirectoryHandle is structured-cloneable, not serializable to localStorage.
async function directory(key, handle) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("workhub-sales", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("folders");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("folders", handle === undefined ? "readonly" : "readwrite");
      const table = tx.objectStore("folders");
      const request = handle === undefined ? table.get(key) : handle ? table.put(handle, key) : table.delete(key);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function native(action, items) {
  const result = await window.pywebview.api.salesFolder(action, items?.map(metadata) || null);
  if (!result.ok) throw new Error(result.message);
  return result;
}

async function getFiles(folder, since) {
  if (folder === "desktop") return (await native("list")).files;
  if (await folder.queryPermission({mode: "read"}) !== "granted") return null;
  const files = [];
  for await (const entry of folder.values()) {
    if (entry.kind !== "file" || !names.test(entry.name)) continue;
    try {
      const file = await entry.getFile();
      if (file.lastModified >= since) files.push({...metadata(file), entry});
    } catch (error) {
      if (error.name !== "NotFoundError") throw error;
    }
  }
  return files;
}

async function uploadBatch(folder, batch, date) {
  if (batch.items.reduce((total, item) => total + item.size, 0) >= 30 * 1024 * 1024) {
    throw new Error("매출표 합계 용량이 30MB 이상입니다.");
  }
  const form = new FormData();
  form.append("report_date", date);
  const encoded = folder === "desktop" ? (await native("read", batch.items)).content : null;
  for (const [i, kind] of Object.keys(labels).entries()) {
    const item = batch.items[i];
    const file = encoded ? new Blob([Uint8Array.from(atob(encoded[i]), c => c.charCodeAt(0))]) : await item.entry.getFile();
    if (item.size !== file.size || (!encoded && item.lastModified !== file.lastModified)) {
      throw new Error("확인 중 매출표가 변경됐습니다. 다시 확인해 주세요.");
    }
    form.append(kind, file, item.name);
  }
  const response = await fetch(endpoint, {method: "POST", body: form});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "매출 반영에 실패했습니다.");
  return result;
}

export function watchSalesReports({userId, active, runUploadWithProgress, refresh}) {
  const el = name => document.getElementById("salesBatch" + name);
  const bar = el("Bar");
  if (!bar) return;
  const dialog = el("Dialog");
  const date = el("Date");
  const key = "balju-exports-v1-" + userId;
  const status = text => { el("Status").textContent = text; };
  const desktop = () => Boolean(window.pywebview?.api?.salesFolder);
  let folder, config, pending, options;
  let busy = false, scanning = false, paused = false;
  let deferred = "";
  bar.hidden = false;
  document.body.append(dialog);

  function settings() {
    return JSON.parse(localStorage.getItem(key) || "null");
  }
  function markDone(batch) {
    config.done = [...new Set([...(settings()?.done || []), batch.id])].slice(-120);
    localStorage.setItem(key, JSON.stringify(config));
    deferred = "";
    pending = null;
    badge(0);
  }
  function badge(count) {
    el("Review").hidden = !count;
    el("Badge").hidden = !count;
    el("Badge").textContent = String(count);
    el("Review").textContent = "매출일 확인 (" + count + ")";
  }
  function validate() {
    const message = !date.value ? "매출일을 선택해 주세요." :
      date.value > options.max_date ? "오늘 이전의 매출일을 선택해 주세요." :
      options.occupied.includes(date.value) ? "이미 매출표가 있는 날짜입니다." : "";
    el("Error").textContent = message;
    dialog.querySelector('[type="submit"]').disabled = !!message;
  }
  async function review() {
    if (!pending || busy || dialog.open) return;
    busy = true;
    try {
      const response = await fetch(endpoint, {cache: "no-store"});
      options = await response.json();
      if (!response.ok) throw new Error(options.error || "매출일을 조회하지 못했습니다.");
      el("Time").textContent = "다운로드 완료 · " + new Date(pending.time).toLocaleString("ko-KR");
      el("Files").replaceChildren(...pending.items.map((item, i) => {
        const li = document.createElement("li");
        const label = document.createElement("b");
        label.textContent = Object.values(labels)[i];
        li.append(label, item.name);
        return li;
      }));
      date.max = options.max_date;
      date.value = options.missing[0] || "";
      el("Dates").replaceChildren(...options.missing.slice(0, 4).map(value => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = value.slice(5).replace("-", "/");
        button.title = value + " 미반영";
        button.onclick = () => { date.value = value; validate(); };
        return button;
      }));
      validate();
      if (active()) dialog.showModal();
    } catch (error) {
      deferred = pending.id;
      status(error.message);
    } finally {
      busy = false;
    }
  }
  async function scan() {
    if (!folder || busy || scanning || dialog.open || document.hidden || paused) return;
    if (settings()?.connectedAt !== config.connectedAt) {
      folder = config = pending = null;
      controls();
      return;
    }
    scanning = true;
    try {
      const since = Math.max(config.since, Date.now() - 31 * day);
      const files = await getFiles(folder, since);
      if (!files) {
        paused = true;
        el("Connect").textContent = "폴더 접근 허용";
        status("폴더 접근 권한이 필요합니다.");
        return;
      }
      const {batches, count} = groupDownloads(files, since);
      const done = new Set(settings()?.done || []);
      const waiting = batches.filter(batch => !done.has(batch.id));
      pending = waiting[0];
      badge(waiting.length);
      status(config.name + " · " + (pending ? "매출표 3종 감지" : "감지 중 " + count + "/3"));
      if (pending && pending.id !== deferred && active() && !document.querySelector("dialog[open], #importProgressDialog.open")) {
        await review();
      }
    } catch (error) {
      status(error.message || "폴더를 확인해 주세요.");
    } finally {
      scanning = false;
    }
  }

  function controls() {
    el("Connect").textContent = folder ? "폴더 변경" : "다운로드 폴더 연결";
    el("Forget").hidden = !config;
    badge(0);
    status(folder ? "매출표 확인 중" : desktop() ? "연결 안 됨" : "연결 안 됨 · 매출 전용 하위 폴더");
  }
  el("Connect").onclick = async () => {
    if (busy || scanning) return;
    busy = true;
    try {
      if (paused && folder && folder !== "desktop") {
        if (await folder.requestPermission({mode: "read"}) === "granted") {
          paused = false;
          controls();
          return;
        }
        paused = false;
        folder = null;
        controls();
        status("폴더 권한이 거부됐습니다. 다른 폴더를 연결해 주세요.");
        return;
      }
      let name;
      if (desktop()) {
        const result = await native("choose");
        if (result.cancelled) return;
        folder = "desktop";
        name = result.folder;
      } else {
        if (!window.showDirectoryPicker) throw new Error("최신 PC 앱 또는 Chrome·Edge에서 연결해 주세요.");
        const handle = await window.showDirectoryPicker({id: "balju-sales", startIn: "downloads", mode: "read"});
        await directory(key, handle);
        folder = handle;
        name = handle.name;
      }
      const since = new Date().setHours(0, 0, 0, 0);
      config = {since, connectedAt: Date.now(), name, native: folder === "desktop", done: config?.done || []};
      localStorage.setItem(key, JSON.stringify(config));
      paused = false;
      deferred = "";
      controls();
    } catch (error) {
      if (error.name !== "AbortError") status(error.message);
    } finally {
      busy = false;
      scan();
    }
  };
  el("Forget").onclick = async () => {
    if (busy || scanning) return;
    busy = true;
    try {
      if (config.native) await native("forget");
      else await directory(key, null);
      localStorage.removeItem(key);
      folder = config = pending = null;
      paused = false;
      controls();
    } catch (error) {
      status(error.message);
    } finally {
      busy = false;
    }
  };
  el("Review").onclick = () => {
    if (scanning) {
      deferred = "";
      return;
    }
    review();
  };
  el("Skip").onclick = () => { markDone(pending); dialog.close(); scan(); };
  el("Later").onclick = () => { deferred = pending.id; dialog.close(); };
  dialog.oncancel = () => { deferred = pending.id; };
  date.oninput = validate;
  dialog.querySelector("form").onsubmit = async event => {
    event.preventDefault();
    if (busy || !date.checkValidity() || options.occupied.includes(date.value)) return;
    const latest = settings();
    if (!latest || latest.connectedAt !== config.connectedAt || latest.done.includes(pending.id)) {
      dialog.close();
      scan();
      return;
    }
    busy = true;
    const batch = pending;
    const day = date.value;
    deferred = batch.id;
    dialog.close();
    try {
      const result = await runUploadWithProgress({
        title: "발주모아 매출표 3종", fileName: batch.items.map(item => item.name).join(", "),
        modeText: "매출일: " + day, savingMessage: "세 매출표의 수량·금액과 중복 여부를 확인하고 있습니다.",
        doneMessage: day + " 매출표 3종을 반영했습니다.",
        request: () => uploadBatch(folder, batch, day),
      });
      markDone(batch);
      await refresh(result);
    } catch (error) {
      status(error.message);
    } finally {
      busy = false;
      scan();
    }
  };
  async function start() {
    try {
      config = settings();
      if (config) folder = config.native ? "desktop" : await directory(key);
      controls();
      await scan();
    } catch (error) {
      status(error.message);
    }
  }
  if (navigator.userAgent.includes("SoilbridgeWorkhubDesktop") && !window.pywebview?.api) {
    window.addEventListener("pywebviewready", start, {once: true});
  } else start();
  window.addEventListener("focus", scan);
  document.addEventListener("visibilitychange", scan);
  setInterval(scan, 10000);
  return {scan};
}

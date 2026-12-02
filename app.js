(() => {
  "use strict";
  const KEY = "csfield-demo-v1";
  const SESSION_CS = "csfield-demo-cs";
  const SESSION_ADMIN = "csfield-demo-admin";
  const AUTHOR_KEY = "csfield-demo-author";
  const PHOTO_DB = "csfield-demo-photos";
  const DAY = 864e5;
  const OFFLINE_AFTER = 12e3;
  const HEARTBEAT_MS = 3e3;
  const RING_MS = 3e3;
  const POLL_MS = 15e3;
  const MAX_PHOTOS = 6;
  const bc = "BroadcastChannel" in window ? new BroadcastChannel("csfield-demo") : null;
  const embedded = (() => {
    try {
      return window.self !== window.top;
    } catch (e) {
      return true;
    }
  })();
  let storageOk = true;
  let memoryState = null;
  function readRaw() {
    if (!storageOk) return memoryState;
    try {
      const raw = localStorage.getItem(KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      storageOk = false;
      return memoryState;
    }
  }
  function valid(s) {
    return !!(s && s.v === 1 && Array.isArray(s.requests) && Array.isArray(s.devices) && s.settings && s.settings.results);
  }
  function get() {
    let s = readRaw();
    if (!valid(s)) {
      s = seed();
      write(s, false);
    }
    return s;
  }
  function write(s, notify = true) {
    memoryState = s;
    if (storageOk) {
      try {
        localStorage.setItem(KEY, JSON.stringify(s));
      } catch (e) {
        storageOk = false;
      }
    }
    if (notify && bc) bc.postMessage({ kind: "changed" });
    if (notify) queueUpdate();
  }
  const NOCHANGE = Symbol("nochange");
  let mutateChain = Promise.resolve();
  function mutate(fn) {
    const run = () => {
      const s = get();
      const out = fn(s);
      if (out === NOCHANGE) return void 0;
      write(s);
      return out;
    };
    const locked = () => navigator.locks && navigator.locks.request ? navigator.locks.request("csfield-demo-state", run) : run();
    const p = mutateChain.then(locked);
    mutateChain = p.catch(() => {
    });
    return p;
  }
  function now(s) {
    return Date.now() + ((s || readRaw() || {}).clockOffset || 0);
  }
  const HB = `${KEY}:hb:`;
  const memHb = {};
  function hbOf(d) {
    if (!d) return { lastSeen: 0 };
    let stored = null;
    if (storageOk) {
      try {
        const raw = localStorage.getItem(HB + d.id);
        if (raw) stored = JSON.parse(raw);
      } catch (e) {
      }
    }
    const mem = memHb[d.id];
    if (mem && (!stored || mem.lastSeen >= stored.lastSeen)) return mem;
    return stored || { lastSeen: 0 };
  }
  function writeHb(id, data) {
    memHb[id] = data;
    if (storageOk) {
      try {
        localStorage.setItem(HB + id, JSON.stringify(data));
      } catch (e) {
      }
    }
    if (bc) bc.postMessage({ kind: "hb" });
  }
  function clearHb(id) {
    delete memHb[id];
    try {
      localStorage.removeItem(HB + id);
    } catch (e) {
    }
  }
  const photoUrlCache = new Map();
  function idb() {
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) {
        reject(new Error("no idb"));
        return;
      }
      const req = indexedDB.open(PHOTO_DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("p");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function putPhoto(id, blob) {
    photoUrlCache.set(id, URL.createObjectURL(blob));
    try {
      const db = await idb();
      await new Promise((res, rej) => {
        const tx = db.transaction("p", "readwrite");
        tx.objectStore("p").put(blob, id);
        tx.oncomplete = res;
        tx.onerror = () => rej(tx.error);
      });
      return true;
    } catch (e) {
      return false;
    }
  }
  async function photoUrl(src) {
    if (!src.startsWith("idb:")) return src;
    const id = src.slice(4);
    if (photoUrlCache.has(id)) return photoUrlCache.get(id);
    try {
      const db = await idb();
      const blob = await new Promise((res, rej) => {
        const r = db.transaction("p").objectStore("p").get(id);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      if (!blob) return "";
      const url = URL.createObjectURL(blob);
      photoUrlCache.set(id, url);
      return url;
    } catch (e) {
      return "";
    }
  }
  async function clearPhotos(keepGen) {
    photoUrlCache.clear();
    const older = (key) => {
      const m = /^g(\d+)-/.exec(String(key));
      return !m || Number(m[1]) < keepGen;
    };
    try {
      const db = await idb();
      await new Promise((res) => {
        const tx = db.transaction("p", "readwrite");
        const store = tx.objectStore("p");
        const req = store.openCursor();
        req.onsuccess = () => {
          const c = req.result;
          if (!c) return;
          if (older(c.key)) c.delete();
          c.continue();
        };
        tx.oncomplete = res;
        tx.onerror = res;
        tx.onabort = res;
      });
    } catch (e) {
    }
  }
  function hydratePhotos(root) {
    root.querySelectorAll("img[data-src]").forEach(async (img) => {
      const src = img.dataset.src;
      img.removeAttribute("data-src");
      const url = await photoUrl(src);
      if (url) img.src = url;
      else {
        const t = img.closest(".thumb");
        if (t) t.classList.add("missing");
      }
    });
  }
  function newSlug() {
    const a = new Uint8Array(12);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(a);
    else for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    return Array.from(a, (b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");
  }
  function seed() {
    const t = Date.now();
    const devices = [
      { id: "dA", name: "1공장 검수대 태블릿", kind: "현장", slug: "f1a7kq3m9xw2", revoked: false, everUnlocked: false, issuedAt: t - 40 * DAY },
      { id: "dB", name: "물류처 출고 PC", kind: "물류처", slug: "b8n4tz6pr5hc", revoked: false, everUnlocked: false, issuedAt: t - 40 * DAY }
    ];
    const results = {
      defect: [
        { code: "D1", label: "불량 맞음 · 교환 진행" },
        { code: "D2", label: "불량 아님 · 사용 안내" },
        { code: "D3", label: "사진 추가 필요" }
      ],
      shipping: [
        { code: "S1", label: "안내한 날 도착 예정" },
        { code: "S2", label: "출고 지연 · 메모 확인" },
        { code: "S3", label: "재발송 필요" }
      ]
    };
    const ans = (code, memo, deviceId, at, type) => ({ code, label: results[type].find((r) => r.code === code).label, memo, deviceId, at });
    const requests = [
      {
        id: "q1",
        no: "R-0101",
        type: "shipping",
        vendorId: "v1",
        author: "박상담",
        deviceId: "dB",
        orderNo: "DEMO-1028-114",
        waybill: "5528-0000-1141",
        waybillDate: day(t - 36 * DAY),
        promisedDate: day(t - 34 * DAY),
        inquiry: "안내드린 날짜에 안 왔다고 하십니다.",
        customerName: null,
        customerPhone: null,
        createdAt: t - 35 * DAY,
        shownAt: t - 35 * DAY + 420,
        ackedAt: t - 35 * DAY + 6e4,
        answers: [ans("S1", "오늘 오후 배송 출발 확인", "dB", t - 35 * DAY + 18e4, "shipping")],
        escalation: 0,
        realertAt: 0,
        purgedAt: t - 4 * DAY,
        csSeenAnswers: 1
      },
      {
        id: "q2",
        no: "R-0187",
        type: "defect",
        vendorId: "v1",
        author: "이상담",
        deviceId: "dA",
        title: "뚜껑 테두리 금",
        symptom: "받자마자 뚜껑 테두리에 금이 가 있었다고 하십니다. 물이 샌다고 합니다.",
        photos: [{ src: "assets/sample-lid-crack.webp", w: 1200, h: 900 }, { src: "assets/sample-lid-closeup.webp", w: 1200, h: 900 }],
        createdAt: t - 2 * DAY,
        shownAt: t - 2 * DAY + 380,
        ackedAt: t - 2 * DAY + 45e3,
        answers: [ans("D1", "사출 불량 맞음. 교환품 오늘 출고", "dA", t - 2 * DAY + 24e4, "defect")],
        escalation: 0,
        realertAt: 0,
        purgedAt: null,
        csSeenAnswers: 1
      },
      {
        id: "q3",
        no: "R-0192",
        type: "shipping",
        vendorId: "v1",
        author: "박상담",
        deviceId: "dB",
        orderNo: "DEMO-1130-207",
        waybill: "5528-0000-2071",
        waybillDate: day(t - 2 * DAY),
        promisedDate: day(t - 1 * DAY),
        inquiry: "운송장은 나왔는데 이틀째 집하 전이라고 하십니다.",
        customerName: "김가상",
        customerPhone: "010-0000-1201",
        createdAt: t - 1 * DAY,
        shownAt: t - 1 * DAY + 510,
        ackedAt: t - 1 * DAY + 9e4,
        answers: [
          ans("S1", "", "dB", t - 1 * DAY + 3e5, "shipping"),
          ans("S2", "택배사 집하 누락. 내일 오전 재집하", "dB", t - 1 * DAY + 15e5, "shipping")
        ],
        escalation: 0,
        realertAt: 0,
        purgedAt: null,
        csSeenAnswers: 2
      },
      {
        id: "q4",
        no: "R-0195",
        type: "defect",
        vendorId: "v1",
        author: "이상담",
        deviceId: "dA",
        title: "몸통 찍힘",
        symptom: "옆면이 눌려 있다고 하십니다. 포장 상자도 찌그러져 있었다고 합니다.",
        photos: [{ src: "assets/sample-body-dent.webp", w: 1200, h: 900 }, { src: "assets/sample-box-damage.webp", w: 1200, h: 900 }],
        createdAt: t - 5 * 36e5,
        shownAt: t - 5 * 36e5 + 450,
        ackedAt: t - 5 * 36e5 + 3e4,
        answers: [ans("D2", "배송 중 파손. 택배사 접수 후 교환 안내", "dA", t - 5 * 36e5 + 6e5, "defect")],
        escalation: 0,
        realertAt: 0,
        purgedAt: null,
        csSeenAnswers: 1
      }
    ];
    return {
      v: 1,
      clockOffset: 0,
      seq: 196,
      vendors: [{ id: "v1", name: "가상 CS 1팀" }],
      cs: [{ id: "cs1", login: "cs-team1", vendorId: "v1", blocked: false, issuedAt: t - 40 * DAY }],
      devices,
      settings: { escalateSec: { defect: 40, shipping: 60 }, repeatSec: 30, maxRepeats: 3, results },
      requests,
      alerts: [],
      audit: [
        { at: t - 4 * DAY, actor: "자동 정리", text: "완료 30일 지난 1건의 고객 성함·연락처 삭제(R-0101)" },
        { at: t - 40 * DAY, actor: "관리자", text: "현장 기기 주소 발급: 물류처 출고 PC" },
        { at: t - 40 * DAY, actor: "관리자", text: "현장 기기 주소 발급: 1공장 검수대 태블릿" },
        { at: t - 40 * DAY, actor: "관리자", text: "외주 CS ID cs-team1 발급" }
      ]
    };
  }
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }
  function day(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function when(ms) {
    if (!ms) return "";
    const d = new Date(ms);
    return `${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
  function ago(ms, s) {
    const diff = Math.max(0, now(s) - ms);
    if (diff < 6e4) return `${Math.floor(diff / 1e3)}초 전`;
    if (diff < 36e5) return `${Math.floor(diff / 6e4)}분 전`;
    if (diff < DAY) return `${Math.floor(diff / 36e5)}시간 전`;
    return `${Math.floor(diff / DAY)}일 전`;
  }
  function secs(ms) {
    return (Math.max(0, ms) / 1e3).toFixed(ms < 1e4 ? 2 : 0);
  }
  function maskPhone(p) {
    return p ? String(p).replace(/^(\d{2,3})-?(\d{3,4})-?(\d{4})$/, "$1-****-$3") : "";
  }
  function typeLabel(t) {
    return t === "defect" ? "불량 판정" : "배송 일정";
  }
  function lastAnswer(r) {
    return r.answers && r.answers.length ? r.answers[r.answers.length - 1] : null;
  }
  function deviceOf(s, id) {
    return s.devices.find((d) => d.id === id);
  }
  function online(s, d) {
    const h = hbOf(d);
    const age = now(s) - h.lastSeen;
    return !!d && !d.revoked && h.lastSeen > 0 && age > -HEARTBEAT_MS && age < OFFLINE_AFTER;
  }
  function statusOf(r) {
    if (r.purgedAt) return { key: "purged", label: "정리됨" };
    const a = lastAnswer(r);
    if (a && r.answers.length > 1) return { key: "changed", label: "판정 변경" };
    if (a) return { key: "answered", label: "회신 완료" };
    if (r.escalation > 0) return { key: "late", label: `지연 ${r.escalation}회차` };
    if (r.ackedAt) return { key: "acked", label: "현장 확인" };
    if (r.shownAt) return { key: "shown", label: "현장 표시" };
    return { key: "sent", label: "보냄" };
  }
  function needsRing(r) {
    if (r.purgedAt || lastAnswer(r)) return false;
    return !r.ackedAt || r.realertAt > 0 && r.realertAt > r.ackedAt;
  }
  function deviceStatusText(s, d) {
    if (!d) return "";
    if (d.revoked) return "폐기된 주소";
    const h = hbOf(d);
    if (!h.lastSeen) return "아직 연결된 적 없음";
    if (!online(s, d)) return `확인 불가 · 마지막 보고 ${ago(h.lastSeen, s)}`;
    return `연결됨 · ${h.soundOn ? "소리 켜짐" : "소리 꺼짐"} · ${h.awake ? "화면 켜짐 유지" : "화면 꺼질 수 있음"}`;
  }
  function deviceTone(s, d) {
    if (!d || d.revoked || !online(s, d)) return "bad";
    if (!hbOf(d).soundOn) return "warn";
    return "ok";
  }
  function toast(msg, tone = "") {
    const region = document.getElementById("toast");
    const el = document.createElement("div");
    el.className = `toast ${tone}`;
    el.textContent = msg;
    region.appendChild(el);
    setTimeout(() => el.classList.add("out"), 3600);
    setTimeout(() => el.remove(), 4200);
  }
  function refreshDevStates(root, s) {
    if (!root) return;
    root.querySelectorAll("[data-devstate]").forEach((n) => {
      const d = s.devices.find((x) => x.id === n.dataset.devstate);
      if (!d) return;
      const text = deviceStatusText(s, d);
      if (n.textContent !== text) n.textContent = text;
      if (n.classList.contains("dev-state")) n.className = `dev-state ${deviceTone(s, d)}`;
    });
    root.querySelectorAll("[data-devtone]").forEach((n) => {
      const d = s.devices.find((x) => x.id === n.dataset.devtone);
      if (d) n.className = `tone ${deviceTone(s, d)}`;
    });
  }
  const FOCUS_KEYS = ["open", "openq", "edit", "block", "unblock", "revoke", "reissue", "copy", "filter", "tab", "mode", "act", "zoom"];
  function keepFocus(root, fn) {
    const a = document.activeElement;
    let sel = null;
    if (a && root && root.contains(a) && a !== root) {
      for (const k of FOCUS_KEYS) {
        if (a.dataset && a.dataset[k] != null) {
          sel = `[data-${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}="${CSS.escape(a.dataset[k])}"]`;
          break;
        }
      }
      if (!sel && a.id) sel = `#${CSS.escape(a.id)}`;
    }
    fn();
    if (sel && !root.contains(document.activeElement)) {
      const n = root.querySelector(sel);
      if (n) n.focus({ preventScroll: true });
    }
  }
  function audit(s, actor, text) {
    s.audit.unshift({ at: now(s), actor, text });
    s.audit = s.audit.slice(0, 200);
  }
  function base() {
    return location.href.split("#")[0];
  }
  function deviceUrl(d) {
    return `${base()}#/d/${d.slug}`;
  }
  let audioCtx = null;
  function audioUnlocked() {
    return !!audioCtx && audioCtx.state === "running";
  }
  async function unlockAudio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    if (!audioCtx) audioCtx = new AC();
    try {
      await audioCtx.resume();
    } catch (e) {
      return false;
    }
    return audioCtx.state === "running";
  }
  function chime(strong) {
    if (!audioUnlocked()) return false;
    const t0 = audioCtx.currentTime;
    const tones = strong ? [[880, 0], [1320, 0.18], [880, 0.36]] : [[1046, 0]];
    tones.forEach(([f, dt]) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(1e-4, t0 + dt);
      g.gain.exponentialRampToValueAtTime(0.35, t0 + dt + 0.02);
      g.gain.exponentialRampToValueAtTime(1e-4, t0 + dt + 0.16);
      o.connect(g).connect(audioCtx.destination);
      o.start(t0 + dt);
      o.stop(t0 + dt + 0.18);
    });
    if (strong && navigator.vibrate) {
      try {
        navigator.vibrate([180, 80, 180]);
      } catch (e) {
      }
    }
    return true;
  }
  let wakeLock = null;
  async function keepAwake() {
    if (!("wakeLock" in navigator)) return false;
    try {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => {
        wakeLock = null;
        queueUpdate();
      });
      return true;
    } catch (e) {
      return false;
    }
  }
  function screenAwake() {
    return !!wakeLock && document.visibilityState === "visible";
  }
  function schedulerTick() {
    const s0 = readRaw();
    if (!valid(s0)) return;
    if (!applySchedule(JSON.parse(JSON.stringify(s0)))) return;
    mutate((st) => applySchedule(st) ? void 0 : NOCHANGE);
  }
  function applySchedule(s) {
    const t = now(s);
    let changed = false;
    s.requests.forEach((r) => {
      if (r.purgedAt || lastAnswer(r)) return;
      const limit = (s.settings.escalateSec[r.type] || 60) * 1e3;
      const age = t - r.createdAt;
      if (age < limit) return;
      const level = Math.min(s.settings.maxRepeats, Math.floor((age - limit) / (s.settings.repeatSec * 1e3)) + 1);
      if (level > r.escalation) {
        r.escalation = level;
        r.realertAt = t;
        const d = deviceOf(s, r.deviceId);
        const devNote = d ? `${d.name}(${online(s, d) ? hbOf(d).soundOn ? "연결됨" : "소리 꺼짐" : "상태 확인 불가"})` : "";
        s.alerts.unshift({
          id: `a${t}${r.id}`,
          at: t,
          requestId: r.id,
          read: false,
          text: `${r.no} ${typeLabel(r.type)} · ${Math.floor(age / 1e3)}초째 회신 없음 · 현장 재알림 ${level}회차 · ${devNote}`
        });
        audit(s, "자동 점검", `${r.no} 미응답 → 현장 재알림 ${level}회차, 관리자 지연 경고`);
        changed = true;
      }
    });
    let purged = 0;
    s.requests.forEach((r) => {
      const done = r.answers && r.answers[0];
      if (!done || r.purgedAt) return;
      if (t - done.at >= 30 * DAY) {
        r.customerName = null;
        r.customerPhone = null;
        r.purgedAt = t;
        purged++;
      }
    });
    if (purged) {
      audit(s, "자동 정리", `완료 30일 지난 ${purged}건의 고객 성함·연락처 삭제`);
      changed = true;
    }
    return changed;
  }
  function startScheduler() {
    setInterval(() => {
      if (document.hidden) return;
      if (navigator.locks && navigator.locks.request) {
        navigator.locks.request("csfield-demo-scheduler", { ifAvailable: true }, (lock) => {
          if (lock) schedulerTick();
        }).catch(() => schedulerTick());
      } else schedulerTick();
    }, 1e3);
  }
  let app = document.getElementById("app");
  let view = null;
  let updateQueued = false;
  function queueUpdate() {
    if (updateQueued) return;
    updateQueued = true;
    requestAnimationFrame(() => {
      updateQueued = false;
      const s = get();
      if (view && view.update) view.update(s);
      renderBand(s);
    });
  }
  function parseRoute() {
    const h = (location.hash || "#/").slice(1);
    const parts = h.split("?")[0].split("/").filter(Boolean);
    if (!parts.length) return { name: "home" };
    if (parts[0] === "d") return { name: "device", slug: parts[1] || "" };
    return { name: parts[0] };
  }
  function mount() {
    const r = parseRoute();
    if (view && view.unmount) view.unmount();
    const views = { home: HomeView, split: SplitView, cs: CsView, admin: AdminView, device: DeviceView };
    const V = views[r.name] || HomeView;
    document.body.dataset.view = views[r.name] ? r.name : "home";
    document.body.classList.toggle("embedded", embedded);
    document.body.classList.remove("ringing");
    view = V(r);
    const fresh = app.cloneNode(false);
    app.replaceWith(fresh);
    app = fresh;
    const s = get();
    view.mount(app, s);
    renderBand(s);
    if (!embedded) window.scrollTo(0, 0);
  }
  function renderBand(s) {
    const band = document.getElementById("band");
    if (embedded) {
      band.hidden = true;
      return;
    }
    const r = parseRoute();
    const link = (href, label, on) => `<a href="${href}"${on ? ' aria-current="page"' : ""}>${label}</a>`;
    const unread = s.alerts.filter((a) => !a.read).length;
    band.innerHTML = `
      <div class="band-in">
        <a class="band-title" href="#/">시연판 <span>가상 데이터</span></a>
        <nav class="band-nav" aria-label="화면 바꾸기">
          ${link("#/split", "나란히 보기", r.name === "split")}
          ${link("#/cs", "외주 CS", r.name === "cs")}
          ${link(`#/d/${s.devices[0].slug}`, "현장 기기", r.name === "device")}
          ${link("#/admin", `관리자${unread ? ` <b class="dot" aria-label="읽지 않은 경고 ${unread}건">${unread}</b>` : ""}`, r.name === "admin")}
        </nav>
      </div>
      ${storageOk ? "" : '<p class="band-note">이 브라우저에서는 저장이 막혀 있어 화면끼리 연결되지 않고 새로 고치면 처음 상태로 돌아갑니다.</p>'}`;
  }
  function HomeView() {
    return {
      mount(el) {
        el.innerHTML = `
        <div class="home">
          <section class="home-hero">
            <p class="eyebrow">외주 CS → 제조 현장 실시간 회신</p>
            <h1>CS가 보낸 요청이 현장 화면에 뜨고, 확인할 때까지 소리가 납니다</h1>
            <p class="lead">외주 CS는 사진을 붙여 넣어 요청을 보내고, 현장은 버튼 하나와 한 줄 메모로 회신합니다. 회신이 늦으면 현장에 다시 알리고 본사 관리자에게 경고가 갑니다.</p>
            <div class="home-cta">
              <a class="btn primary big" href="#/split">두 화면 나란히 열기</a>
              <a class="btn big" href="#/admin">관리자 화면</a>
            </div>
            <p class="small">휴대폰에서는 화면이 위아래로 나뉩니다. 소리를 들으려면 현장 쪽의 <b>눌러서 소리 켜기</b>를 한 번 눌러 주세요.</p>
          </section>
          <section class="home-steps" aria-labelledby="try-title">
            <h2 id="try-title">이렇게 눌러 보세요</h2>
            <ol class="steps">
              <li><b>현장 쪽 소리 켜기</b><span>브라우저는 사람이 한 번 눌러야 소리를 냅니다. 실제 현장 화면도 처음 켤 때 한 번 누릅니다.</span></li>
              <li><b>CS 쪽에서 요청 보내기</b><span>제품 사진을 복사해 Ctrl+V로 붙여 넣거나 <i>예시로 채우기</i>를 누른 뒤 보냅니다. 현장 화면에 뜨기까지 걸린 시간이 CS 목록에 찍힙니다.</span></li>
              <li><b>현장에서 확인 → 결과 버튼</b><span>확인을 누를 때까지 3초마다 알림음이 납니다. 결과 버튼과 한 줄 메모를 저장하면 CS 화면에 바로 뜹니다.</span></li>
              <li><b>그냥 두어 보기</b><span>시연은 40초(불량 판정)가 지나면 현장에 다시 울리고 관리자 화면에 지연 경고가 뜹니다. 실제 기준 시간은 관리자 설정에서 정합니다.</span></li>
              <li><b>관리자에서 차단·폐기·30일 정리</b><span>CS ID를 차단하거나 기기 주소를 폐기하면 열려 있던 화면이 막힙니다. 시간을 30일 앞으로 돌리면 고객 성함·연락처가 지워지고 「정리됨」으로 바뀝니다.</span></li>
            </ol>
          </section>
          <section class="home-note" aria-labelledby="note-title">
            <h2 id="note-title">시연과 실제 시스템의 차이</h2>
            <ul>
              <li>시연은 서버 없이 이 브라우저 안의 탭끼리 연결됩니다. 표시 시간에 실제 인터넷 지연은 들어 있지 않습니다. 실제 시스템은 서버를 거쳐 다른 기기로 가며, 귀사 현장 기기와 와이파이로 20회 재서 1초 기준을 확인합니다.</li>
              <li>반복 알림음은 현장 화면이 켜져 있을 때 납니다. 화면이 꺼지거나 다른 앱으로 가면 브라우저가 페이지를 멈출 수 있어서, 기기마다 연결·소리·화면 상태를 보고하고 미응답 재알림과 관리자 경고로 빈틈을 메웁니다.</li>
              <li>모든 이름, 연락처, 주문번호, 사진은 가상입니다. 처음 상태로 되돌리려면 관리자 화면의 <i>처음 상태로</i>를 누릅니다.</li>
            </ul>
          </section>
        </div>`;
      }
    };
  }
  function SplitView() {
    return {
      mount(el, s) {
        const dev = s.devices[0];
        el.innerHTML = `
        <div class="split">
          <section class="pane" aria-label="외주 CS 화면">
            <div class="pane-head"><b>외주 CS</b><span>공용 ID로 로그인한 상담원</span><a href="#/cs" target="_blank" rel="noopener">새 탭</a></div>
            <iframe title="외주 CS 화면" src="${base()}#/cs" allow="autoplay; screen-wake-lock"></iframe>
          </section>
          <section class="pane" aria-label="현장 기기 화면">
            <div class="pane-head"><b>현장 기기</b><span>${esc(dev.name)}</span><a href="#/d/${dev.slug}" target="_blank" rel="noopener">새 탭</a></div>
            <iframe title="현장 기기 화면" src="${base()}#/d/${dev.slug}" allow="autoplay; screen-wake-lock"></iframe>
          </section>
        </div>`;
      }
    };
  }
  async function shrink(file) {
    const maxSide = 1600;
    let src;
    try {
      src = await createImageBitmap(file);
    } catch (e) {
      src = await new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res(img);
        img.onerror = rej;
        img.src = URL.createObjectURL(file);
      });
    }
    const w0 = src.width, h0 = src.height;
    const k = Math.min(1, maxSide / Math.max(w0, h0));
    const w = Math.round(w0 * k), h = Math.round(h0 * k);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(src, 0, 0, w, h);
    const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.82));
    const out = blob && blob.size < file.size ? blob : file;
    return { blob: out, w, h, before: file.size, after: out.size };
  }
  function kb(n) {
    return n >= 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`;
  }
  function CsView() {
    let mode = "defect";
    let detailId = null;
    let filter = "all";
    let pending = [];
    let knownAnswers = null;
    let el = null;
    let busy = false;
    let memSession = null;
    const session = () => {
      try {
        return JSON.parse(sessionStorage.getItem(SESSION_CS) || "null") || memSession;
      } catch (e) {
        return memSession;
      }
    };
    const setSession = (v) => {
      memSession = v;
      try {
        if (v) sessionStorage.setItem(SESSION_CS, JSON.stringify(v));
        else sessionStorage.removeItem(SESSION_CS);
      } catch (e) {
      }
    };
    const me = (s) => {
      const sess = session();
      return sess ? s.cs.find((a) => a.id === sess.account) || null : null;
    };
    function loginHtml(s, reason) {
      return `
      <div class="auth">
        <form class="auth-card" id="cs-login" novalidate>
          <p class="eyebrow">외주 CS</p>
          <h1>상담원 로그인</h1>
          ${reason ? `<p class="notice bad" role="alert">${esc(reason)}</p>` : ""}
          <label class="field"><span>공용 ID</span><input name="login" value="${esc(s.cs.filter((a) => !a.blocked).concat(s.cs)[0].login)}" autocomplete="username" required></label>
          <label class="field"><span>비밀번호</span><input name="pw" type="password" placeholder="시연에서는 비워 두어도 됩니다" autocomplete="current-password"></label>
          <button class="btn primary block" type="submit">로그인</button>
          <p class="small">요청을 등록할 때마다 상담원 이름을 따로 받습니다. 공용 ID라도 누가 보냈는지 남습니다.</p>
        </form>
      </div>`;
    }
    function shellHtml(s, acc) {
      const vendor = s.vendors.find((v) => v.id === acc.vendorId);
      return `
      <div class="cs">
        <header class="topbar">
          <div class="who"><b>${esc(vendor ? vendor.name : "외주 CS")}</b><span>${esc(acc.login)} · 공용 ID</span></div>
          <div class="top-actions">
            <span class="hint-perm">관리 메뉴와 전체 내려받기는 본사 관리자만 씁니다</span>
            <button class="btn ghost" data-act="logout" type="button">로그아웃</button>
          </div>
        </header>
        <div class="cs-grid">
          <section class="cs-panel" id="cs-panel" aria-label="요청 작성과 상세"></section>
          <section class="cs-list-wrap" aria-labelledby="cs-list-title">
            <div class="sec-head">
              <h2 id="cs-list-title">보낸 요청</h2>
              <div class="seg" role="group" aria-label="목록 거르기">
                <button type="button" data-filter="all" aria-pressed="true">전체</button>
                <button type="button" data-filter="open" aria-pressed="false">진행 중</button>
                <button type="button" data-filter="done" aria-pressed="false">회신</button>
              </div>
            </div>
            <div id="cs-list" class="req-list"></div>
          </section>
        </div>
      </div>`;
    }
    function formHtml(s) {
      let author = "";
      try {
        author = localStorage.getItem(AUTHOR_KEY) || "";
      } catch (e) {
      }
      const preferred = mode === "defect" ? "dA" : "dB";
      const live = s.devices.filter((d) => !d.revoked);
      const pick = live.some((d) => d.id === preferred) ? preferred : (live[0] || {}).id;
      const devOptions = live.map((d) => `<label class="dev-opt"><input type="radio" name="device" value="${d.id}" ${d.id === pick ? "checked" : ""}>
          <span class="dev-text"><span class="dev-name">${esc(d.name)}</span><span class="dev-state ${deviceTone(s, d)}" data-devstate="${d.id}">${esc(deviceStatusText(s, d))}</span></span></label>`).join("");
      const common = `
        <label class="field"><span>작성자(상담원 이름) <em>필수</em></span><input name="author" value="${esc(author)}" maxlength="20" required placeholder="예: 박상담"></label>
        <fieldset class="field"><legend>받을 현장 기기 <em>필수</em></legend><div class="dev-opts">${devOptions || '<p class="muted">쓸 수 있는 기기가 없습니다. 본사 관리자에게 문의하세요.</p>'}</div></fieldset>`;
      const defect = `
        <label class="field"><span>제목 <em>필수</em></span><input name="title" maxlength="40" required placeholder="예: 뚜껑 테두리 금"></label>
        <label class="field"><span>증상 <em>필수</em></span><textarea name="symptom" rows="3" maxlength="500" required placeholder="고객이 말한 증상을 적습니다"></textarea></label>
        <div class="field">
          <span id="photo-label">제품 사진 <em>필수 · 여러 장</em></span>
          <div class="paste" id="paste" tabindex="0" role="button" aria-labelledby="photo-label" aria-describedby="paste-hint">
            <b>여기를 누르고 Ctrl+V</b>
            <span id="paste-hint">스크린샷이나 복사한 사진을 붙여 넣습니다. 끌어다 놓거나 파일을 고를 수도 있습니다. 올리기 전에 브라우저에서 크기를 줄입니다.</span>
            <input type="file" id="file" accept="image/*" multiple hidden>
          </div>
          <div class="paste-actions"><button type="button" class="btn ghost" data-act="pick">파일 고르기</button></div>
          <div class="thumbs" id="thumbs"></div>
        </div>`;
      const shipping = `
        <div class="two">
          <label class="field"><span>고객 성함 <em>필수</em></span><input name="customerName" maxlength="20" required placeholder="예: 김가상"></label>
          <label class="field"><span>연락처 <em>필수</em></span><input name="customerPhone" inputmode="tel" maxlength="13" required placeholder="010-0000-0000"></label>
          <label class="field"><span>주문번호 <em>필수</em></span><input name="orderNo" maxlength="30" required></label>
          <label class="field"><span>운송장번호</span><input name="waybill" maxlength="30"></label>
          <label class="field"><span>운송장 등록일</span><input name="waybillDate" type="date"></label>
          <label class="field"><span>안내한 배송일</span><input name="promisedDate" type="date"></label>
        </div>
        <label class="field"><span>문의 내용 <em>필수</em></span><textarea name="inquiry" rows="3" maxlength="500" required></textarea></label>
        <p class="small">고객 성함·연락처는 회신 완료 30일 뒤 자동으로 지워집니다.</p>`;
      return `
        <div class="panel-head">
          <div class="seg big" role="tablist" aria-label="요청 종류">
            <button type="button" role="tab" data-mode="defect" aria-selected="${mode === "defect"}">불량 판정 요청</button>
            <button type="button" role="tab" data-mode="shipping" aria-selected="${mode === "shipping"}">배송 일정 확인</button>
          </div>
        </div>
        <form id="req-form" class="req-form" novalidate>
          ${common}
          ${mode === "defect" ? defect : shipping}
          <p class="form-error" id="form-error" role="alert" hidden></p>
          <div class="form-actions">
            <button type="button" class="btn" data-act="sample">예시로 채우기</button>
            <button type="submit" class="btn primary">현장으로 보내기</button>
          </div>
        </form>`;
    }
    function timeline(r) {
      const a = r.answers && r.answers[0];
      const steps = [
        ["보냄", r.createdAt, ""],
        ["현장 표시", r.shownAt, r.shownAt ? `${secs(r.shownAt - r.createdAt)}초` : ""],
        ["현장 확인", r.ackedAt, ""],
        ["회신", a ? a.at : 0, ""]
      ];
      return `<ol class="timeline">${steps.map(([k, t, x]) => `<li class="${t ? "on" : ""}"><b>${k}</b><span>${t ? when(t) : "대기"}</span>${x ? `<em>${x}</em>` : ""}</li>`).join("")}</ol>`;
    }
    function detailHtml(s, r) {
      const d = deviceOf(s, r.deviceId);
      const st = statusOf(r);
      const fields = r.type === "defect" ? [["제목", r.title], ["증상", r.symptom]] : [["고객 성함", r.purgedAt ? "정리됨" : r.customerName], ["연락처", r.purgedAt ? "정리됨" : r.customerPhone], ["주문번호", r.orderNo], ["운송장번호", r.waybill], ["운송장 등록일", r.waybillDate], ["안내한 배송일", r.promisedDate], ["문의 내용", r.inquiry]];
      const answers = (r.answers || []).map((a, i) => `
        <li class="${i === r.answers.length - 1 ? "latest" : "old"}">
          <b>${esc(a.label)}</b>${a.memo ? `<span>${esc(a.memo)}</span>` : ""}
          <small>${when(a.at)} · ${esc((deviceOf(s, a.deviceId) || {}).name || "")}${i < r.answers.length - 1 ? " · 이후 변경됨" : ""}</small>
        </li>`).join("");
      return `
        <div class="panel-head">
          <button type="button" class="btn ghost" data-act="new">← 새 요청 쓰기</button>
        </div>
        <article class="detail">
          <header>
            <span class="badge ${st.key}">${st.label}</span>
            <h2>${esc(r.no)} ${typeLabel(r.type)}</h2>
            <p class="meta">${esc(r.author)} · ${when(r.createdAt)} 등록 · 받은 기기 ${esc(d ? d.name : "")}</p>
          </header>
          ${timeline(r)}
          <dl class="kv">${fields.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v || "—")}</dd>`).join("")}</dl>
          ${r.photos && r.photos.length ? `<div class="thumbs big">${r.photos.map((p, i) => `<button type="button" class="thumb" data-zoom="${r.id}" data-i="${i}" aria-label="사진 ${i + 1} 크게 보기"><img alt="" data-src="${esc(p.src)}"></button>`).join("")}</div>` : ""}
          <h3>현장 회신</h3>
          ${answers ? `<ol class="answers">${answers}</ol>` : `<p class="muted">아직 회신 전입니다. 회신이 오면 이 화면과 목록에 바로 뜹니다.</p>`}
        </article>`;
    }
    function listHtml(s, acc) {
      const mine = s.requests.filter((r) => r.vendorId === acc.vendorId).filter((r) => filter === "all" || (filter === "open" ? !lastAnswer(r) && !r.purgedAt : !!lastAnswer(r))).sort((a, b) => b.createdAt - a.createdAt);
      if (!mine.length) return `<p class="empty">해당하는 요청이 없습니다.</p>`;
      return mine.map((r) => {
        const st = statusOf(r);
        const a = lastAnswer(r);
        const d = deviceOf(s, r.deviceId);
        const fresh = a && r.answers.length > (r.csSeenAnswers || 0);
        const head = r.type === "defect" ? r.title : `${r.orderNo}${r.purgedAt ? "" : ` · ${r.customerName}`}`;
        return `
        <button type="button" class="req ${fresh ? "fresh" : ""} ${detailId === r.id ? "on" : ""}" data-open="${r.id}">
          <span class="req-top"><span class="badge ${st.key}">${st.label}</span><span class="req-no">${esc(r.no)} · ${typeLabel(r.type)}</span><span class="req-time">${ago(r.createdAt, s)}</span></span>
          <span class="req-title">${esc(head)}</span>
          <span class="req-sub">${a ? `<b>${esc(a.label)}</b>${a.memo ? ` · ${esc(a.memo)}` : ""}` : `${esc(d ? d.name : "")} · ${r.shownAt ? `현장 표시 ${secs(r.shownAt - r.createdAt)}초` : "현장 표시 대기"}`}</span>
        </button>`;
      }).join("");
    }
    function notifyAnswers(s) {
      const map = {};
      s.requests.forEach((r) => {
        map[r.id] = (r.answers || []).length;
      });
      if (knownAnswers) {
        s.requests.forEach((r) => {
          const before = knownAnswers[r.id] || 0;
          const n = map[r.id];
          if (n > before) {
            const a = lastAnswer(r);
            toast(`${r.no} ${n > 1 ? "판정 변경" : "회신"}: ${a.label}`, n > 1 ? "warn" : "ok");
            if (document.hidden) document.title = "(새 회신) 외주 CS–현장 회신 시연";
          }
        });
      }
      knownAnswers = map;
    }
    function renderList(s, acc) {
      const l = el.querySelector("#cs-list");
      if (l) keepFocus(l, () => {
        l.innerHTML = listHtml(s, acc);
      });
    }
    function renderPanel(s) {
      const panel = el.querySelector("#cs-panel");
      if (!panel) return;
      if (detailId) {
        const r = s.requests.find((x) => x.id === detailId);
        if (!r) {
          detailId = null;
          renderPanel(s);
          return;
        }
        panel.innerHTML = detailHtml(s, r);
        hydratePhotos(panel);
        if (lastAnswer(r) && (r.csSeenAnswers || 0) < r.answers.length) {
          mutate((st) => {
            const q = st.requests.find((x) => x.id === r.id);
            if (q) q.csSeenAnswers = q.answers.length;
          });
        }
      } else {
        panel.innerHTML = formHtml(s);
        pending = [];
        renderThumbs();
      }
    }
    function renderThumbs() {
      const box = el.querySelector("#thumbs");
      if (!box) return;
      box.innerHTML = pending.map((p, i) => `
        <figure class="thumb-edit"><img src="${p.url}" alt="붙여 넣은 사진 ${i + 1}"><figcaption>${kb(p.before)} → ${kb(p.after)}</figcaption>
        <button type="button" class="x" data-remove="${i}" aria-label="사진 ${i + 1} 빼기">×</button></figure>`).join("");
    }
    async function addFiles(files) {
      const imgs = Array.from(files || []).filter((f) => f && f.type && f.type.startsWith("image/"));
      if (!imgs.length) {
        toast("붙여 넣은 내용에 사진이 없습니다.", "warn");
        return;
      }
      for (const f of imgs) {
        if (pending.length >= MAX_PHOTOS) {
          toast(`사진은 ${MAX_PHOTOS}장까지 붙일 수 있습니다(시연 기준).`, "warn");
          break;
        }
        try {
          const out = await shrink(f);
          pending.push({ ...out, url: URL.createObjectURL(out.blob) });
        } catch (e) {
          toast("이 파일은 사진으로 읽을 수 없습니다.", "warn");
        }
      }
      renderThumbs();
    }
    async function sampleFill() {
      const f = el.querySelector("#req-form");
      if (!f) return;
      if (!f.author.value) f.author.value = "박상담";
      if (mode === "defect") {
        f.title.value = "손잡이 이음부 틈";
        f.symptom.value = "손잡이와 몸통 이음부가 벌어져 있다고 하십니다. 쓰기 전 상태라고 합니다.";
        if (!pending.length) {
          try {
            const blob = await fetch("assets/sample-handle-gap.webp").then((r) => {
              if (!r.ok) throw new Error("fetch");
              return r.blob();
            });
            await addFiles([new File([blob], "sample.webp", { type: blob.type || "image/webp" })]);
          } catch (e) {
            toast("예시 사진을 불러오지 못했습니다. 사진을 직접 붙여 넣어 주세요.", "warn");
          }
        }
      } else {
        f.customerName.value = "최가상";
        f.customerPhone.value = "010-0000-3307";
        f.orderNo.value = "DEMO-1202-031";
        f.waybill.value = "5528-0000-3107";
        f.waybillDate.value = day(now() - DAY);
        f.promisedDate.value = day(now());
        f.inquiry.value = "오늘 도착이라고 안내했는데 아직 배송 출발 전으로 나온다고 하십니다.";
      }
    }
    async function submit(acc) {
      if (busy) return;
      const f = el.querySelector("#req-form");
      const err = el.querySelector("#form-error");
      const v = (n) => f[n] ? f[n].value.trim() : "";
      const missing = [];
      if (!v("author")) missing.push("작성자");
      const dev = f.querySelector('input[name="device"]:checked');
      if (!dev) missing.push("받을 기기");
      if (mode === "defect") {
        if (!v("title")) missing.push("제목");
        if (!v("symptom")) missing.push("증상");
        if (!pending.length) missing.push("사진");
      } else {
        const names = { customerName: "고객 성함", customerPhone: "연락처", orderNo: "주문번호", inquiry: "문의 내용" };
        Object.keys(names).forEach((n) => {
          if (!v(n)) missing.push(names[n]);
        });
        if (v("customerPhone") && !/^0\d{1,2}-?\d{3,4}-?\d{4}$/.test(v("customerPhone"))) missing.push("연락처 형식");
      }
      if (missing.length) {
        err.textContent = `확인해 주세요: ${missing.join(", ")}`;
        err.hidden = false;
        return;
      }
      err.hidden = true;
      busy = true;
      const sendBtn = f.querySelector('button[type="submit"]');
      if (sendBtn) sendBtn.disabled = true;
      const snap = { mode, device: dev.value, gen: get().gen || 0 };
      ["author", "title", "symptom", "customerName", "customerPhone", "orderNo", "waybill", "waybillDate", "promisedDate", "inquiry"].forEach((n) => {
        snap[n] = v(n);
      });
      try {
        try {
          localStorage.setItem(AUTHOR_KEY, snap.author);
        } catch (e) {
        }
        const photos = [];
        for (const p of pending) {
          const pid = `g${snap.gen}-p${Date.now()}${Math.random().toString(36).slice(2, 7)}`;
          if (!await putPhoto(pid, p.blob)) {
            err.textContent = "이 브라우저에서는 사진을 저장할 수 없어 현장 화면에 보이지 않습니다. 크롬·엣지·사파리의 일반 창에서 열어 주세요.";
            err.hidden = false;
            return;
          }
          photos.push({ src: `idb:${pid}`, w: p.w, h: p.h });
        }
        const out = await mutate((st) => {
          if ((st.gen || 0) !== snap.gen) return { error: "reset" };
          const a = st.cs.find((x) => x.id === acc.id);
          const target = st.devices.find((x) => x.id === snap.device);
          if (!a || a.blocked) return { error: "blocked" };
          if (!target || target.revoked) return { error: "revoked" };
          const t = now(st);
          st.seq += 1;
          const r = {
            id: `q${t}`,
            no: `R-${String(st.seq).padStart(4, "0")}`,
            type: snap.mode,
            vendorId: acc.vendorId,
            author: snap.author,
            deviceId: snap.device,
            createdAt: t,
            shownAt: 0,
            ackedAt: 0,
            answers: [],
            escalation: 0,
            realertAt: 0,
            purgedAt: null,
            csSeenAnswers: 0
          };
          if (snap.mode === "defect") Object.assign(r, { title: snap.title, symptom: snap.symptom, photos });
          else Object.assign(r, { customerName: snap.customerName, customerPhone: snap.customerPhone, orderNo: snap.orderNo, waybill: snap.waybill, waybillDate: snap.waybillDate, promisedDate: snap.promisedDate, inquiry: snap.inquiry });
          st.requests.push(r);
          return { id: r.id };
        });
        if (out.error === "blocked" || out.error === "reset") {
          if (out.error === "reset") toast("시연이 처음 상태로 돌아가 이 요청은 보내지 않았습니다.", "warn");
          mountInner(get());
          return;
        }
        if (out.error === "revoked") {
          err.textContent = "고른 기기의 주소가 폐기됐습니다. 다른 기기를 골라 주세요.";
          err.hidden = false;
          return;
        }
        pending = [];
        detailId = out.id;
        if (storageOk) toast("현장으로 보냈습니다. 현장 화면에 뜨면 표시 시간이 찍힙니다.", "ok");
        else toast("이 브라우저는 저장을 막아 이 화면 안에만 기록됐습니다. 다른 화면(현장)에는 가지 않습니다.", "warn");
        const s = get();
        renderPanel(s);
        renderList(s, acc);
      } finally {
        busy = false;
        if (sendBtn && sendBtn.isConnected) sendBtn.disabled = false;
      }
    }
    function onClick(e) {
      const t = e.target.closest("button");
      if (!t || !el.contains(t)) return;
      const s = get();
      const acc = me(s);
      if (!acc) return;
      if (busy && (t.dataset.mode || t.dataset.open || t.dataset.remove || t.dataset.act === "new" || t.dataset.act === "sample" || t.dataset.act === "logout")) {
        toast("보내는 중입니다. 끝나면 바꿀 수 있습니다.", "warn");
        return;
      }
      if (t.dataset.act === "logout") {
        setSession(null);
        mountInner(s);
        return;
      }
      if (t.dataset.filter) {
        filter = t.dataset.filter;
        el.querySelectorAll("[data-filter]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.filter === filter)));
        renderList(s, acc);
        return;
      }
      if (t.dataset.mode) {
        mode = t.dataset.mode;
        detailId = null;
        renderPanel(s);
        renderList(s, acc);
        return;
      }
      if (t.dataset.open) {
        detailId = t.dataset.open;
        renderPanel(s);
        renderList(get(), acc);
        if (window.matchMedia("(max-width: 899px)").matches) el.querySelector("#cs-panel").scrollIntoView({ block: "start" });
        return;
      }
      if (t.dataset.act === "new") {
        detailId = null;
        renderPanel(s);
        renderList(s, acc);
        return;
      }
      if (t.dataset.act === "sample") {
        sampleFill();
        return;
      }
      if (t.dataset.act === "pick") {
        el.querySelector("#file").click();
        return;
      }
      if (t.dataset.remove) {
        pending.splice(Number(t.dataset.remove), 1);
        renderThumbs();
        return;
      }
      if (t.dataset.zoom) {
        const r = s.requests.find((x) => x.id === t.dataset.zoom);
        if (r) openLightbox(r.photos, Number(t.dataset.i));
      }
    }
    function bind() {
      el.addEventListener("click", onClick);
      el.addEventListener("change", (e) => {
        if (e.target.id === "file") {
          addFiles(e.target.files);
          e.target.value = "";
        }
      });
      el.addEventListener("submit", (e) => {
        if (e.target.id === "req-form") {
          e.preventDefault();
          const acc = me(get());
          if (acc) submit(acc);
        }
        if (e.target.id === "cs-login") {
          e.preventDefault();
          const st = get();
          const a = st.cs.find((x) => x.login === e.target.login.value.trim());
          if (!a) {
            el.innerHTML = loginHtml(st, "ID가 맞지 않습니다.");
            return;
          }
          if (a.blocked) {
            el.innerHTML = loginHtml(st, "차단된 ID입니다. 본사 관리자에게 새 ID를 받으세요.");
            return;
          }
          setSession({ account: a.id });
          mountInner(st);
        }
      });
      el.addEventListener("dragover", (e) => {
        const p = e.target.closest("#paste");
        if (p) {
          e.preventDefault();
          p.classList.add("over");
        }
      });
      el.addEventListener("dragleave", (e) => {
        const p = e.target.closest("#paste");
        if (p) p.classList.remove("over");
      });
      el.addEventListener("drop", (e) => {
        const p = e.target.closest("#paste");
        if (p) {
          e.preventDefault();
          p.classList.remove("over");
          addFiles(e.dataTransfer.files);
        }
      });
      el.addEventListener("keydown", (e) => {
        if (e.target.id === "paste" && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          el.querySelector("#file").click();
        }
      });
    }
    function onPaste(e) {
      if (!el || !el.querySelector("#req-form") || mode !== "defect") return;
      const items = Array.from(e.clipboardData && e.clipboardData.items || []);
      const files = items.filter((i) => i.kind === "file").map((i) => i.getAsFile()).filter(Boolean);
      if (!files.length) {
        if (document.activeElement && document.activeElement.id === "paste") toast("복사한 내용에 사진이 없습니다. 사진을 복사한 뒤 다시 붙여 넣어 주세요.", "warn");
        return;
      }
      e.preventDefault();
      addFiles(files);
    }
    function mountInner(s, reason) {
      const acc = me(s);
      if (!acc || acc.blocked) {
        if (acc && acc.blocked) {
          setSession(null);
          reason = "이 ID는 본사 관리자가 차단했습니다. 열려 있던 화면도 더 이상 쓸 수 없습니다.";
        }
        el.innerHTML = loginHtml(s, reason || "");
        return;
      }
      el.innerHTML = shellHtml(s, acc);
      renderList(s, acc);
      renderPanel(s);
      notifyAnswers(s);
    }
    return {
      mount(root, s) {
        el = root;
        bind();
        document.addEventListener("paste", onPaste);
        mountInner(s);
      },
      unmount() {
        document.removeEventListener("paste", onPaste);
      },
      update(s) {
        const acc = me(s);
        const inShell = !!el.querySelector(".cs");
        if (!inShell) return;
        if (!acc || acc.blocked) {
          mountInner(s);
          return;
        }
        renderList(s, acc);
        refreshDevStates(el, s);
        s.devices.forEach((d) => {
          const inp = el.querySelector(`input[name="device"][value="${d.id}"]`);
          if (inp) {
            inp.disabled = !!d.revoked;
            if (d.revoked) inp.checked = false;
          }
        });
        if (detailId) {
          const r = s.requests.find((x) => x.id === detailId);
          const panel = el.querySelector("#cs-panel");
          const sig = r ? `${statusOf(r).label}|${r.shownAt}|${r.ackedAt}|${r.answers.length}|${r.purgedAt}` : "";
          if (panel && panel.dataset.sig !== sig) {
            renderPanel(s);
            panel.dataset.sig = sig;
          }
        }
        notifyAnswers(s);
      }
    };
  }
  function DeviceView(route) {
    let el = null;
    let tab = "queue";
    let openId = null;
    let editing = false;
    let timers = [];
    let lastRing = 0;
    function me(s) {
      return s.devices.find((d) => d.slug === route.slug);
    }
    function heartbeat() {
      const s = readRaw();
      if (!valid(s)) return;
      const d = s.devices.find((x) => x.slug === route.slug);
      if (!d || d.revoked) return;
      writeHb(d.id, { lastSeen: now(s), soundOn: audioUnlocked(), awake: screenAwake() });
    }
    function markShown(s, d) {
      if (document.visibilityState !== "visible" || el.querySelector("dialog.unlock")) return;
      const onScreen = new Set([...el.querySelectorAll("#dev-body [data-openq]")].map((b) => b.dataset.openq));
      if (!s.requests.some((r) => onScreen.has(r.id) && !r.shownAt)) return;
      mutate((st) => {
        const t = now(st);
        st.requests.forEach((r) => {
          if (onScreen.has(r.id) && r.deviceId === d.id && !r.shownAt && !r.purgedAt) r.shownAt = t;
        });
      });
    }
    function ringLoop() {
      const s = readRaw();
      if (!valid(s)) return;
      const d = me(s);
      if (!d || d.revoked) return;
      const ringing = s.requests.some((r) => r.deviceId === d.id && needsRing(r));
      if (ringing && Date.now() - lastRing >= RING_MS - 50 && chime(true)) lastRing = Date.now();
    }
    function unlockHtml(d) {
      const again = !!d.everUnlocked;
      return `
      <dialog class="unlock" aria-labelledby="unlock-title">
        <div class="unlock-in">
          <p class="eyebrow">${esc(d.name)}</p>
          <h1 id="unlock-title">${again ? "소리가 꺼져 있습니다" : "알림 시작"}</h1>
          <p>${again ? "브라우저가 지금 소리를 막고 있습니다. 새로 고치거나 브라우저를 다시 열면 이렇게 될 수 있습니다. 한 번 눌러 다시 켜 주세요." : "새 요청이 오면 확인할 때까지 알림음이 반복됩니다. 브라우저는 사람이 한 번 눌러야 소리를 낼 수 있어서 처음 한 번만 누릅니다."}</p>
          <button class="btn primary huge" data-act="unlock" type="button">눌러서 소리 켜기</button>
          <p class="small">누르면 시험음이 한 번 나고, 이 화면이 꺼지지 않도록 요청합니다.</p>
        </div>
      </dialog>`;
    }
    function showUnlock(d) {
      if (el.querySelector("dialog.unlock")) return;
      el.insertAdjacentHTML("beforeend", unlockHtml(d));
      const dlg = el.querySelector("dialog.unlock");
      dlg.addEventListener("cancel", (e) => e.preventDefault());
      try {
        dlg.showModal();
      } catch (e) {
        dlg.setAttribute("open", "");
      }
    }
    function hideUnlock() {
      const dlg = el.querySelector("dialog.unlock");
      if (!dlg) return;
      try {
        dlg.close();
      } catch (e) {
      }
      dlg.remove();
    }
    function revokedHtml() {
      return `
      <div class="auth"><div class="auth-card">
        <p class="eyebrow">현장 기기</p>
        <h1>쓸 수 없는 주소입니다</h1>
        <p class="notice bad" role="alert">본사 관리자가 이 기기 주소를 폐기했습니다. 새 주소를 받아 다시 열어 주세요.</p>
        <p class="small">시연에서는 관리자 화면의 <i>처음 상태로</i>를 누르면 원래 주소가 되살아납니다.</p>
      </div></div>`;
    }
    function shellHtml(d) {
      return `
      <div class="device">
        <header class="dev-top">
          <div class="who"><b>${esc(d.name)}</b><span>${esc(d.kind)} · 로그인 없는 고유 주소</span></div>
          <div class="dev-right">
            <div class="pills" id="pills"></div>
            <button class="btn ghost" type="button" data-act="test">소리 시험</button>
          </div>
        </header>
        <div class="ring-bar" id="ring-bar" role="status" aria-live="assertive"></div>
        <nav class="dev-tabs" role="tablist" aria-label="현장 화면">
          <button type="button" role="tab" data-tab="queue" aria-selected="${tab === "queue"}">새 요청 <span class="count" id="q-count">0</span></button>
          <button type="button" role="tab" data-tab="history" aria-selected="${tab === "history"}">지난 이력</button>
        </nav>
        <div class="dev-body" id="dev-body"></div>
      </div>`;
    }
    function pillsHtml() {
      const sound = audioUnlocked();
      const awake = screenAwake();
      return `
        <span class="pill ok">연결됨</span>
        <span class="pill ${sound ? "ok" : "bad"}">${sound ? "소리 켜짐" : "소리 꺼짐"}</span>
        <span class="pill ${awake ? "ok" : "warn"}">${awake ? "화면 켜짐 유지" : "화면 꺼질 수 있음"}</span>`;
    }
    function queueHtml(s, d) {
      const list = s.requests.filter((r) => r.deviceId === d.id && !lastAnswer(r) && !r.purgedAt).sort((a, b) => a.createdAt - b.createdAt);
      if (!list.length) return `<div class="empty big"><b>대기 중인 요청이 없습니다</b><span>새 요청이 오면 이 화면에 뜨고 알림음이 울립니다.</span></div>`;
      return `<div class="q-list">${list.map((r) => {
        const ring = needsRing(r);
        return `
        <article class="q-card ${ring ? "ring" : ""}" data-req="${r.id}">
          <div class="q-main">
            <div class="q-badges"><span class="badge ${r.type}">${typeLabel(r.type)}</span>${r.escalation ? `<span class="badge late">재알림 ${r.escalation}회차</span>` : ""}</div>
            <h3>${esc(r.type === "defect" ? r.title : `주문 ${r.orderNo}`)}</h3>
            <p>${esc(r.author)} · ${ago(r.createdAt, s)} · ${r.type === "defect" ? `사진 ${(r.photos || []).length}장` : `안내 배송일 ${esc(r.promisedDate || "-")}`}</p>
          </div>
          <button type="button" class="btn ${ring ? "danger" : "primary"} big" data-openq="${r.id}">${ring ? "확인" : "열기"}</button>
        </article>`;
      }).join("")}</div>`;
    }
    function historyHtml(s, d) {
      const list = s.requests.filter((r) => r.deviceId === d.id && lastAnswer(r)).sort((a, b) => lastAnswer(b).at - lastAnswer(a).at);
      if (!list.length) return `<div class="empty big"><b>회신한 요청이 없습니다</b></div>`;
      return `<div class="h-list">${list.map((r) => {
        const a = lastAnswer(r);
        return `
        <article class="h-row">
          <div class="h-main">
            <p class="h-head"><span class="badge ${r.type}">${typeLabel(r.type)}</span><b>${esc(r.no)}</b><span>${esc(r.type === "defect" ? r.title : `주문 ${r.orderNo}`)}</span></p>
            <p class="h-ans"><b>${esc(a.label)}</b>${a.memo ? ` · ${esc(a.memo)}` : ""}</p>
            <p class="h-meta">${when(a.at)}${r.answers.length > 1 ? ` · ${r.answers.length - 1}번 고침` : ""}${r.purgedAt ? " · 고객 정보 정리됨" : ""}</p>
          </div>
          <button type="button" class="btn" data-edit="${r.id}">고치기</button>
        </article>`;
      }).join("")}</div>`;
    }
    function kvHtml(r) {
      const fields = r.type === "defect" ? [["증상", r.symptom]] : [["고객 성함", r.purgedAt ? "정리됨" : r.customerName], ["연락처", r.purgedAt ? "정리됨" : maskPhone(r.customerPhone)], ["주문번호", r.orderNo], ["운송장번호", r.waybill], ["운송장 등록일", r.waybillDate], ["안내한 배송일", r.promisedDate], ["문의 내용", r.inquiry]];
      return fields.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v || "—")}</dd>`).join("");
    }
    function detailSig(r) {
      return `${r.purgedAt}|${r.answers.length}|${r.ackedAt}|${r.realertAt}`;
    }
    function detailHtml(s, r) {
      const a = lastAnswer(r);
      const opts = s.settings.results[r.type];
      return `
      <div class="dev-detail">
        <button type="button" class="btn ghost" data-act="back">← 목록</button>
        <header>
          <span class="badge ${r.type}">${typeLabel(r.type)}</span>
          <h2>${esc(r.no)} ${esc(r.type === "defect" ? r.title : `주문 ${r.orderNo}`)}</h2>
          <p class="meta">${esc(r.author)} · ${when(r.createdAt)}${editing && a ? ` · 지금 회신: ${esc(a.label)}` : ""}</p>
        </header>
        <div id="detail-ack" class="detail-ack"></div>
        <p class="form-error" id="detail-conflict" role="status" hidden></p>
        <dl class="kv" id="dev-kv">${kvHtml(r)}</dl>
        ${r.photos && r.photos.length ? `<div class="thumbs big">${r.photos.map((p, i) => `<button type="button" class="thumb" data-zoom="${r.id}" data-i="${i}" aria-label="사진 ${i + 1} 크게 보기"><img alt="" data-src="${esc(p.src)}"></button>`).join("")}</div><p class="small">사진을 누르면 크게 보입니다. 휴대폰에서는 두 손가락으로 확대합니다.</p>` : ""}
        <form id="answer-form" class="answer-form" novalidate>
          <fieldset>
            <legend>${editing ? "회신 고치기" : "결과"}</legend>
            <div class="results">${opts.map((o) => `<label class="result"><input type="radio" name="result" value="${o.code}" ${editing && a && a.code === o.code ? "checked" : ""}><span>${esc(o.label)}</span></label>`).join("")}</div>
          </fieldset>
          <label class="field"><span>한 줄 메모</span><input name="memo" maxlength="60" value="${esc(editing && a ? a.memo : "")}" placeholder="예: 교환품 오늘 출고"></label>
          <p class="form-error" id="ans-error" role="alert" hidden></p>
          <button type="submit" class="btn primary huge">${editing ? "고친 회신 저장" : "회신 저장"}</button>
        </form>
      </div>`;
    }
    function renderBody(s, d) {
      const body = el.querySelector("#dev-body");
      if (!body) return;
      if (openId) {
        const r = s.requests.find((x) => x.id === openId);
        if (!r) {
          openId = null;
          renderBody(s, d);
          return;
        }
        if (body.dataset.open !== openId) {
          body.innerHTML = detailHtml(s, r);
          body.dataset.open = openId;
          body.dataset.sig = detailSig(r);
          body.dataset.base = String(r.answers.length);
          hydratePhotos(body);
          window.scrollTo(0, 0);
        } else if (body.dataset.sig !== detailSig(r)) {
          const kv = body.querySelector("#dev-kv");
          if (kv) kv.innerHTML = kvHtml(r);
          body.dataset.sig = detailSig(r);
          const note = body.querySelector("#detail-conflict");
          const a = lastAnswer(r);
          if (note && a && String(r.answers.length) !== body.dataset.base) {
            note.textContent = `다른 화면에서 회신이 바뀌었습니다. 지금 회신: ${a.label}${a.memo ? ` · ${a.memo}` : ""}. 저장하면 이 회신을 고친 것으로 남습니다.`;
            note.hidden = false;
          }
        }
        return;
      }
      body.dataset.open = "";
      keepFocus(body, () => {
        body.innerHTML = tab === "queue" ? queueHtml(s, d) : historyHtml(s, d);
      });
      if (tab === "queue") markShown(s, d);
    }
    function renderLive(s, d) {
      const pills = el.querySelector("#pills");
      if (pills) pills.innerHTML = pillsHtml();
      const list = s.requests.filter((r) => r.deviceId === d.id && !lastAnswer(r) && !r.purgedAt);
      const ringing = list.filter(needsRing);
      const cnt = el.querySelector("#q-count");
      if (cnt) cnt.textContent = String(list.length);
      const bar = el.querySelector("#ring-bar");
      if (bar) {
        bar.className = `ring-bar ${ringing.length ? "on" : ""}`;
        bar.textContent = ringing.length ? `새 요청 ${ringing.length}건 · 확인을 누를 때까지 알림음이 반복됩니다` : "";
      }
      const ackBox = el.querySelector("#detail-ack");
      if (ackBox) {
        const r = openId ? s.requests.find((x) => x.id === openId) : null;
        const need = !!r && needsRing(r);
        if (need && !ackBox.firstElementChild) ackBox.innerHTML = `<button type="button" class="btn danger big" data-ackopen="${r.id}">확인 · 알림음 끄기</button>`;
        if (!need && ackBox.firstElementChild) ackBox.innerHTML = "";
      }
      document.body.classList.toggle("ringing", ringing.length > 0);
    }
    function mountInner(s) {
      const d = me(s);
      if (!d || d.revoked) {
        el.innerHTML = revokedHtml();
        return false;
      }
      el.innerHTML = shellHtml(d);
      if (!audioUnlocked()) showUnlock(d);
      renderLive(s, d);
      renderBody(s, d);
      markShown(s, d);
      return true;
    }
    function bind() {
      el.addEventListener("click", async (e) => {
        const t = e.target.closest("button");
        if (!t || !el.contains(t)) return;
        const s = get();
        const d = me(s);
        if (!d || d.revoked) return;
        if (t.dataset.act === "unlock") {
          const ok = await unlockAudio();
          if (ok) {
            chime(false);
            await keepAwake();
            hideUnlock();
            mutate((st) => {
              const x = st.devices.find((y) => y.id === d.id);
              if (x) x.everUnlocked = true;
            });
            heartbeat();
            markShown(get(), d);
          } else toast("이 브라우저에서는 소리를 켤 수 없습니다.", "bad");
          renderLive(get(), d);
          return;
        }
        if (t.dataset.ackopen) {
          await mutate((st) => {
            const r = st.requests.find((x) => x.id === t.dataset.ackopen);
            if (r && needsRing(r)) r.ackedAt = now(st);
          });
          renderLive(get(), d);
          return;
        }
        if (t.dataset.act === "test") {
          if (!chime(true)) toast("소리가 꺼져 있습니다. 화면의 버튼을 눌러 켜 주세요.", "warn");
          return;
        }
        if (t.dataset.tab) {
          tab = t.dataset.tab;
          openId = null;
          editing = false;
          el.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
          renderBody(s, d);
          return;
        }
        if (t.dataset.openq) {
          const rid = t.dataset.openq;
          openId = rid;
          editing = false;
          renderBody(get(), d);
          await mutate((st) => {
            const r = st.requests.find((x) => x.id === rid);
            if (!r || !needsRing(r)) return NOCHANGE;
            r.ackedAt = now(st);
          });
          return;
        }
        if (t.dataset.edit) {
          openId = t.dataset.edit;
          editing = true;
          renderBody(s, d);
          return;
        }
        if (t.dataset.act === "back") {
          openId = null;
          editing = false;
          renderBody(s, d);
          return;
        }
        if (t.dataset.zoom) {
          const r = s.requests.find((x) => x.id === t.dataset.zoom);
          if (r) openLightbox(r.photos, Number(t.dataset.i));
        }
      });
      el.addEventListener("submit", async (e) => {
        if (e.target.id !== "answer-form") return;
        e.preventDefault();
        const f = e.target;
        const picked = f.querySelector('input[name="result"]:checked');
        const errEl = f.querySelector("#ans-error");
        if (!picked) {
          errEl.textContent = "결과 버튼을 하나 골라 주세요.";
          errEl.hidden = false;
          return;
        }
        const d = me(get());
        const rid = openId;
        if (!d || !rid) return;
        const body = el.querySelector("#dev-body");
        const base2 = Number(body && body.dataset.base);
        const code = picked.value;
        const memo = f.memo.value.trim();
        const sendBtn = f.querySelector('button[type="submit"]');
        if (sendBtn) sendBtn.disabled = true;
        let res;
        try {
          res = await mutate((st) => {
            const q = st.requests.find((x) => x.id === rid);
            const dev = st.devices.find((x) => x.id === d.id);
            if (!q || q.purgedAt || !dev || dev.revoked || dev.slug !== route.slug) return { error: "gone" };
            const prev = lastAnswer(q);
            if (q.answers.length !== base2) return { error: "conflict", label: prev ? prev.label : "없음", n: q.answers.length };
            if (prev && prev.code === code && prev.memo === memo) return { error: "same" };
            const opt = st.settings.results[q.type].find((o) => o.code === code);
            if (!opt) return { error: "gone" };
            q.answers.push({ code: opt.code, label: opt.label, memo, deviceId: d.id, at: now(st) });
            if (!q.ackedAt) q.ackedAt = now(st);
            if (prev) audit(st, d.name, `${q.no} 회신 고침: ${prev.label} → ${opt.label}`);
            return { ok: true, edited: !!prev };
          });
        } finally {
          if (sendBtn && sendBtn.isConnected) sendBtn.disabled = false;
        }
        if (openId !== rid || !f.isConnected) {
          if (res.ok) toast(res.edited ? "고친 회신을 저장했습니다." : "회신을 저장했습니다.", "ok");
          return;
        }
        if (res.error === "conflict") {
          if (body) body.dataset.base = String(res.n);
          errEl.textContent = `다른 화면에서 먼저 회신했습니다(지금: ${res.label}). 확인하고 한 번 더 누르면 고친 회신으로 저장합니다.`;
          errEl.hidden = false;
          return;
        }
        if (res.error === "same") {
          errEl.textContent = "바뀐 내용이 없습니다.";
          errEl.hidden = false;
          return;
        }
        if (res.error) {
          openId = null;
          editing = false;
          renderBody(get(), d);
          toast("이 요청은 더 회신할 수 없습니다(정리됐거나 기기 주소가 바뀜).", "warn");
          return;
        }
        toast(res.edited ? "고친 회신을 저장했습니다. CS 화면에 '판정 변경'으로 알립니다." : "회신을 저장했습니다. CS 화면에 바로 뜹니다.", "ok");
        openId = null;
        editing = false;
        const s2 = get();
        renderBody(s2, d);
        renderLive(s2, d);
      });
    }
    function onVisible() {
      heartbeat();
      queueUpdate();
    }
    return {
      mount(root, s) {
        el = root;
        bind();
        if (!mountInner(s)) return;
        heartbeat();
        timers.push(setInterval(heartbeat, HEARTBEAT_MS));
        timers.push(setInterval(ringLoop, 250));
        timers.push(setInterval(queueUpdate, POLL_MS));
        document.addEventListener("visibilitychange", onVisible);
      },
      unmount() {
        timers.forEach(clearInterval);
        timers = [];
        document.removeEventListener("visibilitychange", onVisible);
        document.body.classList.remove("ringing");
      },
      update(s) {
        const d = me(s);
        if (!d || d.revoked) {
          if (!el.querySelector(".auth")) {
            el.innerHTML = revokedHtml();
            timers.forEach(clearInterval);
            timers = [];
            document.body.classList.remove("ringing");
          }
          return;
        }
        if (!el.querySelector(".device")) {
          mountInner(s);
          return;
        }
        renderLive(s, d);
        renderBody(s, d);
        markShown(s, d);
        if (!audioUnlocked()) showUnlock(d);
      }
    };
  }
  function AdminView() {
    let el = null;
    let tab = "status";
    let q = { type: "all", state: "all", text: "" };
    let memAdmin = false;
    const session = () => {
      try {
        return sessionStorage.getItem(SESSION_ADMIN) === "1" || memAdmin;
      } catch (e) {
        return memAdmin;
      }
    };
    function loginHtml() {
      return `
      <div class="auth">
        <form class="auth-card" id="admin-login" novalidate>
          <p class="eyebrow">본사 관리자</p>
          <h1>관리자 로그인</h1>
          <label class="field"><span>관리자 ID</span><input name="login" value="hq-admin" autocomplete="username"></label>
          <label class="field"><span>비밀번호</span><input name="pw" type="password" placeholder="시연에서는 비워 두어도 됩니다" autocomplete="current-password"></label>
          <button class="btn primary block" type="submit">로그인</button>
          <p class="small">외주 CS ID로는 이 화면에 들어올 수 없습니다. 실제 시스템은 서버에서 권한을 확인합니다.</p>
        </form>
      </div>`;
    }
    function shellHtml() {
      const tabs = [["status", "현황"], ["history", "이력·CSV"], ["accounts", "계정·기기 주소"], ["settings", "설정"], ["log", "처리 기록"]];
      return `
      <div class="admin">
        <header class="topbar">
          <div class="who"><b>본사 관리자</b><span>hq-admin</span></div>
          <div class="top-actions">
            <span class="clock" id="clock"></span>
            <button class="btn ghost" type="button" data-act="logout">로그아웃</button>
          </div>
        </header>
        <nav class="admin-tabs" role="tablist" aria-label="관리 메뉴">
          ${tabs.map(([k, l]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`).join("")}
        </nav>
        <div class="admin-body" id="admin-body"></div>
      </div>`;
    }
    function statusHtml(s) {
      const t = now(s);
      const today = s.requests.filter((r) => t - r.createdAt < DAY);
      const open = s.requests.filter((r) => !lastAnswer(r) && !r.purgedAt);
      const late = open.filter((r) => r.escalation > 0);
      const shown = s.requests.filter((r) => r.shownAt && r.shownAt - r.createdAt < 6e4);
      const avg = shown.length ? shown.reduce((n, r) => n + (r.shownAt - r.createdAt), 0) / shown.length : 0;
      return `
      <div class="kpis">
        <div class="kpi"><span>오늘 요청</span><b>${today.length}</b></div>
        <div class="kpi"><span>회신 대기</span><b>${open.length}</b></div>
        <div class="kpi ${late.length ? "bad" : ""}"><span>지연</span><b>${late.length}</b></div>
        <div class="kpi"><span>평균 표시 시간</span><b>${shown.length ? `${secs(avg)}초` : "—"}</b></div>
      </div>
      <div class="admin-two">
        <section class="card" aria-labelledby="alerts-title">
          <div class="sec-head"><h2 id="alerts-title">지연 경고</h2>${s.alerts.some((a) => !a.read) ? `<button class="btn ghost" data-act="readall" type="button">모두 읽음</button>` : ""}</div>
          ${s.alerts.length ? `<ul class="alerts">${s.alerts.slice(0, 20).map((a) => `<li class="${a.read ? "" : "unread"}"><b>${when(a.at)}</b><span>${esc(a.text)}</span></li>`).join("")}</ul>` : `<p class="muted">지연 경고가 없습니다. 기준 시간 안에 회신이 없으면 여기와 관리자 기기 알림으로 옵니다.</p>`}
        </section>
        <section class="card" aria-labelledby="dev-title">
          <div class="sec-head"><h2 id="dev-title">현장 기기 상태</h2></div>
          <ul class="dev-states">${s.devices.map((d) => {
        const waiting = s.requests.filter((r) => r.deviceId === d.id && !lastAnswer(r) && !r.purgedAt).length;
        return `<li><span class="tone ${deviceTone(s, d)}" data-devtone="${d.id}" aria-hidden="true"></span><div><b>${esc(d.name)}</b><span data-devstate="${d.id}">${esc(deviceStatusText(s, d))}</span></div><em>대기 ${waiting}</em></li>`;
      }).join("")}</ul>
          <p class="small">현장 화면이 앞에 떠 있으면 30초마다(시연은 3초) 연결·소리·화면 상태를 보고합니다. 화면이 꺼지거나 다른 앱으로 가려지면 보고가 멈추므로, 90초(시연은 12초) 동안 보고가 없으면 '확인 불가'와 마지막 보고 시각을 띄웁니다. 음량은 브라우저가 읽을 수 없어 현장 화면의 소리 시험으로 확인합니다.</p>
        </section>
      </div>
      <section class="card demo-tools" aria-labelledby="tools-title">
        <h2 id="tools-title">시연 도구</h2>
        <p class="small">실제 시스템에는 없는 버튼입니다. 30일 정리를 기다리지 않고 보려고 시계를 앞으로 돌립니다.</p>
        <div class="row">
          <button class="btn" type="button" data-act="ff30">시간을 30일 앞으로</button>
          <button class="btn danger-ghost" type="button" data-act="reset">처음 상태로</button>
        </div>
        ${s.clockOffset ? `<p class="small">시연 시계가 ${Math.round(s.clockOffset / DAY)}일 앞서 있습니다.</p>` : ""}
      </section>`;
    }
    function filtered(s) {
      return s.requests.filter((r) => {
        if (q.type !== "all" && r.type !== q.type) return false;
        if (q.state === "open" && (lastAnswer(r) || r.purgedAt)) return false;
        if (q.state === "done" && !lastAnswer(r)) return false;
        if (q.state === "purged" && !r.purgedAt) return false;
        if (q.text) {
          const hay = [r.no, r.title, r.orderNo, r.author, r.customerName, r.waybill].join(" ");
          if (!hay.includes(q.text)) return false;
        }
        return true;
      }).sort((a, b) => b.createdAt - a.createdAt);
    }
    function historyHtml(s) {
      const rows = filtered(s);
      const sel = (v, cur) => v === cur ? " selected" : "";
      return `
      <form class="filters" id="filters" role="search" aria-label="이력 거르기">
        <label class="field inline"><span>유형</span><select name="type"><option value="all">전체</option><option value="defect"${sel("defect", q.type)}>불량 판정</option><option value="shipping"${sel("shipping", q.type)}>배송 일정</option></select></label>
        <label class="field inline"><span>상태</span><select name="state"><option value="all">전체</option><option value="open"${sel("open", q.state)}>회신 대기</option><option value="done"${sel("done", q.state)}>회신 완료</option><option value="purged"${sel("purged", q.state)}>정리됨</option></select></label>
        <label class="field inline grow"><span>검색</span><input name="text" value="${esc(q.text)}" placeholder="요청번호·주문번호·작성자"></label>
        <button class="btn primary" type="button" data-act="csv" id="csv-btn">CSV 내려받기 (${rows.length}건)</button>
      </form>
      <div class="table-wrap" id="hist-table">${tableHtml(s, rows)}</div>`;
    }
    function tableHtml(s, rows) {
      if (!rows.length) return `<p class="empty">조건에 맞는 요청이 없습니다.</p>`;
      return `
      <table class="table">
        <thead><tr><th scope="col">요청</th><th scope="col">작성자</th><th scope="col">받은 기기</th><th scope="col">내용</th><th scope="col">고객</th><th scope="col">결과</th><th scope="col">표시</th><th scope="col">상태</th></tr></thead>
        <tbody>${rows.map((r) => {
        const a = lastAnswer(r);
        const st = statusOf(r);
        const d = deviceOf(s, r.deviceId);
        return `<tr>
            <td data-k="요청"><b>${esc(r.no)}</b><small>${typeLabel(r.type)} · ${when(r.createdAt)}</small></td>
            <td data-k="작성자">${esc(r.author)}</td>
            <td data-k="받은 기기">${esc(d ? d.name : "")}</td>
            <td data-k="내용">${esc(r.type === "defect" ? r.title : r.orderNo)}</td>
            <td data-k="고객">${r.type === "shipping" ? r.purgedAt ? '<span class="muted">정리됨</span>' : `${esc(r.customerName)}<small>${esc(maskPhone(r.customerPhone))}</small>` : '<span class="muted">—</span>'}</td>
            <td data-k="결과">${a ? `${esc(a.label)}<small>${when(a.at)} · ${esc((deviceOf(s, a.deviceId) || {}).name || "")}</small>` : '<span class="muted">대기</span>'}</td>
            <td data-k="표시">${r.shownAt ? `${secs(r.shownAt - r.createdAt)}초` : "—"}</td>
            <td data-k="상태"><span class="badge ${st.key}">${st.label}</span></td>
          </tr>`;
      }).join("")}</tbody>
      </table>`;
    }
    function csvCell(v) {
      let x = String(v == null ? "" : v);
      if (/^[=+\-@\t\r]/.test(x)) x = `'${x}`;
      return /[",\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x;
    }
    function buildCsv(s, rows) {
      const head = ["요청번호", "유형", "등록 시각", "작성자", "받은 기기", "제목·주문번호", "증상·문의", "고객 성함", "고객 연락처", "운송장번호", "결과", "메모", "회신 시각", "회신 기기", "표시까지(초)", "고친 횟수", "정리 시각"];
      const lines = [head.map(csvCell).join(",")];
      rows.forEach((r) => {
        const a = lastAnswer(r);
        const ship = r.type === "shipping";
        lines.push([
          r.no,
          typeLabel(r.type),
          when(r.createdAt),
          r.author,
          (deviceOf(s, r.deviceId) || {}).name,
          ship ? r.orderNo : r.title,
          ship ? r.inquiry : r.symptom,
          ship ? r.purgedAt ? "정리됨" : r.customerName : "",
          ship ? r.purgedAt ? "정리됨" : r.customerPhone : "",
          r.waybill || "",
          a ? a.label : "",
          a ? a.memo : "",
          a ? when(a.at) : "",
          a ? (deviceOf(s, a.deviceId) || {}).name : "",
          r.shownAt ? secs(r.shownAt - r.createdAt) : "",
          r.answers.length > 1 ? r.answers.length - 1 : 0,
          r.purgedAt ? when(r.purgedAt) : ""
        ].map(csvCell).join(","));
      });
      return "\uFEFF" + lines.join("\r\n");
    }
    function downloadCsv(s) {
      const rows = filtered(s);
      const blob = new Blob([buildCsv(s, rows)], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `요청이력-${day(now(s))}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2e3);
      mutate((st) => audit(st, "관리자", `이력 CSV 내려받기 ${rows.length}건`));
      toast(`CSV ${rows.length}건을 내려받았습니다. 엑셀에서 한글이 깨지지 않게 저장했습니다.`, "ok");
    }
    window.__csfieldCsv = () => buildCsv(get(), filtered(get()));
    function accountsHtml(s) {
      return `
      <section class="card" aria-labelledby="cs-acc-title">
        <div class="sec-head"><h2 id="cs-acc-title">외주 CS 공용 ID</h2><button class="btn" type="button" data-act="newcs">새 ID 발급</button></div>
        <ul class="acc-list">${s.cs.map((a) => `
          <li><div class="acc-main"><b>${esc(a.login)}</b><span>${esc((s.vendors.find((v) => v.id === a.vendorId) || {}).name || "")} · ${a.blocked ? "차단됨" : "사용 중"} · 발급 ${when(a.issuedAt)}</span></div>
          <div class="acc-actions">${a.blocked ? `<button class="btn" type="button" data-unblock="${a.id}">차단 풀기</button>` : `<button class="btn danger-ghost" type="button" data-block="${a.id}">차단</button>`}</div></li>`).join("")}</ul>
        <p class="small">외주 업체가 바뀌면 기존 ID를 차단하고 새 ID를 발급합니다. 차단하면 열려 있던 CS 화면도 로그인 화면으로 바뀝니다. 요청과 회신 데이터는 그대로 남습니다.</p>
      </section>
      <section class="card" aria-labelledby="dev-acc-title">
        <div class="sec-head"><h2 id="dev-acc-title">현장 기기 주소</h2></div>
        <ul class="acc-list">${s.devices.map((d) => `
          <li><div class="acc-main"><b>${esc(d.name)}</b><span>${esc(d.kind)} · <span data-devstate="${d.id}">${esc(deviceStatusText(s, d))}</span></span>
          ${d.revoked ? "" : `<code class="url">${esc(deviceUrl(d))}</code>`}</div>
          <div class="acc-actions">
            ${d.revoked ? `<button class="btn" type="button" data-reissue="${d.id}">새 주소 발급</button>` : `<button class="btn" type="button" data-copy="${d.id}">주소 복사</button><a class="btn" href="#/d/${d.slug}" target="_blank" rel="noopener">열기</a><button class="btn danger-ghost" type="button" data-revoke="${d.id}">폐기</button>`}
          </div></li>`).join("")}</ul>
        <p class="small">주소는 기기마다 따로 발급되고, 이 주소로 저장한 회신에 기기 이름이 자동으로 남습니다. 실제 시스템은 주소를 해시로만 저장하고 처음 연 기기에 묶어 다른 기기에서는 관리자 승인 없이 열리지 않게 합니다.</p>
      </section>`;
    }
    function settingsHtml(s) {
      const r = s.settings.results;
      const rows = (type) => r[type].map((o, i) => `<label class="field"><span>버튼 ${i + 1}</span><input name="${type}-${i}" value="${esc(o.label)}" maxlength="20" required></label>`).join("");
      return `
      <form class="card settings" id="settings-form" novalidate>
        <h2>미응답 기준 시간</h2>
        <div class="two">
          <label class="field"><span>불량 판정 (시연은 초)</span><input type="number" name="esc-defect" min="10" max="3600" value="${s.settings.escalateSec.defect}"></label>
          <label class="field"><span>배송 일정 (시연은 초)</span><input type="number" name="esc-shipping" min="10" max="3600" value="${s.settings.escalateSec.shipping}"></label>
          <label class="field"><span>재알림 간격 (초)</span><input type="number" name="repeat" min="10" max="3600" value="${s.settings.repeatSec}"></label>
          <label class="field"><span>재알림 최대 횟수</span><input type="number" name="max" min="1" max="10" value="${s.settings.maxRepeats}"></label>
        </div>
        <h2>결과 버튼 문구</h2>
        <div class="two">
          <fieldset class="group"><legend>불량 판정</legend>${rows("defect")}</fieldset>
          <fieldset class="group"><legend>배송 일정</legend>${rows("shipping")}</fieldset>
        </div>
        <p class="form-error" id="set-error" role="alert" hidden></p>
        <div class="form-actions"><button class="btn primary" type="submit">저장</button></div>
        <p class="small">실제 기준 시간은 분 단위로 정합니다(예: 불량 판정 10분). 버튼 문구를 바꿔도 이미 저장된 회신의 문구는 그대로 남습니다.</p>
      </form>`;
    }
    function logHtml(s) {
      return `
      <section class="card"><h2>처리 기록</h2>
        <ul class="log">${s.audit.slice(0, 60).map((a) => `<li><b>${when(a.at)}</b><span>${esc(a.actor)}</span><p>${esc(a.text)}</p></li>`).join("")}</ul>
        <p class="small">주소 발급·폐기, 계정 차단, CSV 내려받기, 자동 정리, 회신 고침이 남습니다.</p>
      </section>`;
    }
    function renderBody(s) {
      const body = el.querySelector("#admin-body");
      if (!body) return;
      keepFocus(body, () => {
        body.innerHTML = { status: statusHtml, history: historyHtml, accounts: accountsHtml, settings: settingsHtml, log: logHtml }[tab](s);
      });
    }
    function renderTabs(s) {
      const unread = s.alerts.filter((a) => !a.read).length;
      const b = el.querySelector('[data-tab="status"]');
      if (b) b.innerHTML = `현황${unread ? ` <b class="dot" aria-label="읽지 않은 경고 ${unread}건">${unread}</b>` : ""}`;
      const c = el.querySelector("#clock");
      if (c) c.textContent = s.clockOffset ? `시연 시계 +${Math.round(s.clockOffset / DAY)}일` : "";
    }
    function bind() {
      el.addEventListener("click", async (e) => {
        const t = e.target.closest("button");
        if (!t || !el.contains(t)) return;
        const s = get();
        if (t.dataset.act === "logout") {
          memAdmin = false;
          try {
            sessionStorage.removeItem(SESSION_ADMIN);
          } catch (x) {
          }
          mountInner(get());
          return;
        }
        if (t.dataset.tab) {
          tab = t.dataset.tab;
          el.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
          renderBody(s);
          return;
        }
        if (t.dataset.act === "readall") {
          mutate((st) => st.alerts.forEach((a) => {
            a.read = true;
          }));
          return;
        }
        if (t.dataset.act === "ff30") {
          await mutate((st) => {
            st.clockOffset += 30 * DAY;
            audit(st, "시연 도구", "시연 시계를 30일 앞으로");
          });
          schedulerTick();
          toast("시계를 30일 앞으로 돌렸습니다. 회신 뒤 30일 지난 건의 고객 정보가 정리됩니다.", "ok");
          return;
        }
        if (t.dataset.act === "reset") {
          const gen = await mutate((st) => {
            st.devices.forEach((d) => clearHb(d.id));
            const fresh = seed();
            fresh.gen = (st.gen || 0) + 1;
            Object.keys(st).forEach((k) => {
              delete st[k];
            });
            Object.assign(st, fresh);
            st.devices.forEach((d) => clearHb(d.id));
            return fresh.gen;
          });
          await clearPhotos(gen);
          try {
            sessionStorage.removeItem(SESSION_CS);
            localStorage.removeItem(AUTHOR_KEY);
          } catch (x) {
          }
          toast("처음 상태로 되돌렸습니다.", "ok");
          return;
        }
        if (t.dataset.act === "csv") {
          downloadCsv(s);
          return;
        }
        if (t.dataset.block) {
          mutate((st) => {
            const a = st.cs.find((x) => x.id === t.dataset.block);
            if (!a) return NOCHANGE;
            a.blocked = true;
            audit(st, "관리자", `외주 CS ID ${a.login} 차단`);
          });
          toast("차단했습니다. 열려 있던 CS 화면이 로그인 화면으로 바뀝니다.", "ok");
          return;
        }
        if (t.dataset.unblock) {
          mutate((st) => {
            const a = st.cs.find((x) => x.id === t.dataset.unblock);
            if (!a) return NOCHANGE;
            a.blocked = false;
            audit(st, "관리자", `외주 CS ID ${a.login} 차단 해제`);
          });
          return;
        }
        if (t.dataset.act === "newcs") {
          mutate((st) => {
            const n = st.cs.length + 1;
            st.cs.push({ id: `cs${n}`, login: `cs-team${n}`, vendorId: "v1", blocked: false, issuedAt: now(st) });
            audit(st, "관리자", `외주 CS ID cs-team${n} 발급`);
          });
          toast("새 ID를 발급했습니다. 실제 시스템은 비밀번호를 발급할 때 한 번만 보여 줍니다.", "ok");
          return;
        }
        if (t.dataset.revoke) {
          mutate((st) => {
            const d = st.devices.find((x) => x.id === t.dataset.revoke);
            if (!d) return NOCHANGE;
            d.revoked = true;
            audit(st, "관리자", `현장 기기 주소 폐기: ${d.name}`);
          });
          toast("폐기했습니다. 그 주소로 열린 화면은 더 쓸 수 없습니다.", "ok");
          return;
        }
        if (t.dataset.reissue) {
          mutate((st) => {
            const d = st.devices.find((x) => x.id === t.dataset.reissue);
            if (!d) return NOCHANGE;
            d.revoked = false;
            d.slug = newSlug();
            clearHb(d.id);
            d.everUnlocked = false;
            d.issuedAt = now(st);
            audit(st, "관리자", `현장 기기 새 주소 발급: ${d.name}`);
          });
          toast("새 주소를 발급했습니다. 이전 주소는 계속 막혀 있습니다.", "ok");
          return;
        }
        if (t.dataset.copy) {
          const d = s.devices.find((x) => x.id === t.dataset.copy);
          try {
            await navigator.clipboard.writeText(deviceUrl(d));
            toast("주소를 복사했습니다.", "ok");
          } catch (x) {
            toast("복사가 막혀 있습니다. 주소를 직접 선택해 복사해 주세요.", "warn");
          }
        }
      });
      el.addEventListener("input", (e) => {
        const f = e.target.closest("#filters");
        if (!f) return;
        q = { type: f.type.value, state: f.state.value, text: f.text.value.trim() };
        const s = get();
        el.querySelector("#hist-table").innerHTML = tableHtml(s, filtered(s));
        const btn = el.querySelector("#csv-btn");
        if (btn) btn.textContent = `CSV 내려받기 (${filtered(s).length}건)`;
      });
      el.addEventListener("change", (e) => {
        if (e.target.closest("#filters")) e.target.dispatchEvent(new Event("input", { bubbles: true }));
      });
      el.addEventListener("submit", (e) => {
        if (e.target.id === "admin-login") {
          e.preventDefault();
          memAdmin = true;
          try {
            sessionStorage.setItem(SESSION_ADMIN, "1");
          } catch (x) {
          }
          mountInner(get());
          return;
        }
        if (e.target.id !== "settings-form") return;
        e.preventDefault();
        const f = e.target;
        const errEl = f.querySelector("#set-error");
        const snap = {
          escDefect: Number(f["esc-defect"].value),
          escShipping: Number(f["esc-shipping"].value),
          repeat: Number(f.repeat.value),
          max: Number(f.max.value),
          labels: { defect: [0, 1, 2].map((i) => f[`defect-${i}`].value.trim()), shipping: [0, 1, 2].map((i) => f[`shipping-${i}`].value.trim()) }
        };
        const okSec = (x) => Number.isInteger(x) && x >= 10 && x <= 3600;
        if (![snap.escDefect, snap.escShipping, snap.repeat].every(okSec) || !(Number.isInteger(snap.max) && snap.max >= 1 && snap.max <= 10) || [...snap.labels.defect, ...snap.labels.shipping].some((x) => !x)) {
          errEl.textContent = "시간은 10~3600초, 재알림은 1~10회, 버튼 문구는 비울 수 없습니다.";
          errEl.hidden = false;
          return;
        }
        errEl.hidden = true;
        const saveBtn = f.querySelector('button[type="submit"]');
        if (saveBtn) saveBtn.disabled = true;
        mutate((st) => {
          st.settings.escalateSec = { defect: snap.escDefect, shipping: snap.escShipping };
          st.settings.repeatSec = snap.repeat;
          st.settings.maxRepeats = snap.max;
          ["defect", "shipping"].forEach((type) => snap.labels[type].forEach((l, i) => {
            st.settings.results[type][i].label = l;
          }));
          audit(st, "관리자", "설정 변경(기준 시간·결과 버튼)");
        }).then(() => toast("설정을 저장했습니다.", "ok")).finally(() => {
          if (saveBtn && saveBtn.isConnected) saveBtn.disabled = false;
        });
      });
    }
    function mountInner(s) {
      if (!session()) {
        el.innerHTML = loginHtml();
        return;
      }
      el.innerHTML = shellHtml();
      renderTabs(s);
      renderBody(s);
    }
    return {
      mount(root, s) {
        el = root;
        bind();
        mountInner(s);
      },
      update(s) {
        if (!el.querySelector(".admin")) return;
        renderTabs(s);
        if (tab === "settings") return;
        if (tab === "history") {
          const tbl = el.querySelector("#hist-table");
          if (tbl) keepFocus(tbl, () => {
            tbl.innerHTML = tableHtml(s, filtered(s));
          });
          const btn = el.querySelector("#csv-btn");
          if (btn) btn.textContent = `CSV 내려받기 (${filtered(s).length}건)`;
          return;
        }
        renderBody(s);
      }
    };
  }
  function openLightbox(photos, index) {
    const dlg = document.getElementById("lightbox");
    let i = index;
    let scale = 1, x = 0, y = 0;
    const pointers = new Map();
    let startDist = 0, startScale = 1, last = null;
    dlg.innerHTML = `
      <div class="lb-bar">
        <span id="lb-count"></span>
        <div class="lb-actions">
          <button type="button" class="btn inv" data-lb="out" aria-label="축소">−</button>
          <button type="button" class="btn inv" data-lb="in" aria-label="확대">+</button>
          <button type="button" class="btn inv" data-lb="close">닫기</button>
        </div>
      </div>
      <div class="lb-stage" id="lb-stage"><img id="lb-img" alt=""></div>
      ${photos.length > 1 ? `<button type="button" class="lb-nav prev" data-lb="prev" aria-label="이전 사진">‹</button><button type="button" class="lb-nav next" data-lb="next" aria-label="다음 사진">›</button>` : ""}`;
    const img = dlg.querySelector("#lb-img");
    const stage = dlg.querySelector("#lb-stage");
    const apply = () => {
      img.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
      dlg.dataset.scale = scale.toFixed(2);
    };
    const load = async () => {
      scale = 1;
      x = 0;
      y = 0;
      apply();
      img.alt = `사진 ${i + 1}`;
      img.src = await photoUrl(photos[i].src);
      dlg.querySelector("#lb-count").textContent = `${i + 1} / ${photos.length}`;
    };
    const zoom = (k) => {
      scale = Math.min(5, Math.max(1, scale * k));
      if (scale === 1) {
        x = 0;
        y = 0;
      }
      apply();
    };
    dlg.onclick = (e) => {
      const b = e.target.closest("[data-lb]");
      if (!b) return;
      const a = b.dataset.lb;
      if (a === "close") dlg.close();
      if (a === "in") zoom(1.5);
      if (a === "out") zoom(1 / 1.5);
      if (a === "prev") {
        i = (i - 1 + photos.length) % photos.length;
        load();
      }
      if (a === "next") {
        i = (i + 1) % photos.length;
        load();
      }
    };
    stage.onwheel = (e) => {
      e.preventDefault();
      zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    };
    stage.ondblclick = () => {
      if (scale > 1) {
        scale = 1;
        x = 0;
        y = 0;
        apply();
      } else zoom(2.5);
    };
    stage.onpointerdown = (e) => {
      try {
        stage.setPointerCapture(e.pointerId);
      } catch (x2) {
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [p, p2] = [...pointers.values()];
        startDist = Math.hypot(p.x - p2.x, p.y - p2.y);
        startScale = scale;
      }
      last = { x: e.clientX, y: e.clientY };
    };
    stage.onpointermove = (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [p, p2] = [...pointers.values()];
        const dist = Math.hypot(p.x - p2.x, p.y - p2.y);
        if (startDist > 0) {
          scale = Math.min(5, Math.max(1, startScale * (dist / startDist)));
          if (scale === 1) {
            x = 0;
            y = 0;
          }
          apply();
        }
      } else if (scale > 1 && last) {
        x += e.clientX - last.x;
        y += e.clientY - last.y;
        apply();
      }
      last = { x: e.clientX, y: e.clientY };
    };
    const up = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) startDist = 0;
      last = pointers.size ? [...pointers.values()][0] : null;
    };
    stage.onpointerup = up;
    stage.onpointercancel = up;
    dlg.onkeydown = (e) => {
      if (photos.length < 2) return;
      if (e.key === "ArrowRight") {
        i = (i + 1) % photos.length;
        load();
      }
      if (e.key === "ArrowLeft") {
        i = (i - 1 + photos.length) % photos.length;
        load();
      }
    };
    load();
    if (typeof dlg.showModal === "function") dlg.showModal();
    else dlg.setAttribute("open", "");
  }
  function tick() {
    const s = readRaw();
    if (valid(s)) refreshDevStates(app, s);
  }
  if (bc) bc.onmessage = (e) => {
    if (e.data && e.data.kind === "hb") tick();
    else queueUpdate();
  };
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) queueUpdate();
    else if (e.key && e.key.startsWith(HB)) tick();
  });
  window.addEventListener("hashchange", mount);
  const skip = document.querySelector(".skip");
  if (skip) skip.addEventListener("click", (e) => {
    e.preventDefault();
    app.focus();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && document.title.startsWith("(")) document.title = "외주 CS–현장 회신 시연";
  });
  setInterval(tick, HEARTBEAT_MS);
  startScheduler();
  mount();
})();

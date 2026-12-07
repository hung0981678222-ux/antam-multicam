// An Tâm MultiCam — app quay nhiều góc, chạy trên trình duyệt, không cần máy chủ riêng.
// Máy ↔ máy nối trực tiếp bằng WebRTC (PeerJS chỉ dùng để "giới thiệu" các máy với nhau).
'use strict';
const $ = s => document.querySelector(s);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PREFIX = 'antam-mc1-';
const PEER_OPTS = { debug: 1, config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] } };
const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function rid(n) { const a = 'abcdefghjkmnpqrstuvwxyz23456789'; return [...crypto.getRandomValues(new Uint8Array(n))].map(x => a[x % a.length]).join(''); }
async function sha(s) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 32); }
function stamp() { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}h${p(d.getMinutes())}`; }
const fmtT = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const fmtMB = b => b > 1e9 ? (b / 1073741824).toFixed(2) + ' GB' : (b / 1048576).toFixed(1) + ' MB';
const safeName = s => String(s || 'cam').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'cam';
function show(id) { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('on', s.id === id)); }
let wakeLock = null;
async function keepAwake() { try { wakeLock = await navigator.wakeLock?.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && wakeLock) keepAwake(); });
document.querySelectorAll('dialog [data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());

// ---------- Kho video trên máy (IndexedDB) ----------
const DB = (() => {
  let p;
  const db = () => p || (p = new Promise((ok, fail) => {
    const r = indexedDB.open('antam-multicam', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('files', { keyPath: 'fid' }); r.result.createObjectStore('chunks'); };
    r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error);
  }));
  async function run(name, mode, fn) {
    const d = await db();
    return new Promise((ok, fail) => {
      const t = d.transaction(name, mode); const req = fn(t.objectStore(name));
      t.oncomplete = () => ok(req && 'result' in req ? req.result : undefined);
      t.onerror = () => fail(t.error); t.onabort = () => fail(t.error);
    });
  }
  const range = fid => IDBKeyRange.bound(fid + '#', fid + '#￿');
  const ck = (fid, i) => fid + '#' + String(i).padStart(7, '0');
  return {
    putFile: f => run('files', 'readwrite', s => s.put(f)),
    getFile: fid => run('files', 'readonly', s => s.get(fid)),
    files: () => run('files', 'readonly', s => s.getAll()),
    putChunk: (fid, i, blob) => run('chunks', 'readwrite', s => s.put(blob, ck(fid, i))),
    chunkKeys: fid => run('chunks', 'readonly', s => s.getAllKeys(range(fid))),
    chunks: fid => run('chunks', 'readonly', s => s.getAll(range(fid))),
    async del(fid) { await run('chunks', 'readwrite', s => s.delete(range(fid))); await run('files', 'readwrite', s => s.delete(fid)); },
  };
})();

// ================= MÀN HÌNH CHÍNH =================
const Home = {
  show() {
    show('s-home');
    const rooms = store.get('rooms', []);
    $('#rooms').innerHTML = rooms.length ? '<h2>Phòng quay của tôi (quản trị)</h2>' + rooms.map(r =>
      `<div class="room"><b>Phòng ${esc(r.room.toUpperCase())}</b><a class="btn pri" href="#admin/${r.room}/${r.key}">Mở điều khiển</a></div>`).join('') : '';
  },
};
function newRoom() {
  const room = rid(6), key = rid(20);
  const rooms = store.get('rooms', []); rooms.unshift({ room, key, created: Date.now() }); store.set('rooms', rooms);
  location.hash = `admin/${room}/${key}`;
}
$('#newroom').onclick = newRoom;

// ================= MÁY QUAY =================
const Cam = (() => {
  let room, H, camId, peer, conn, trusted = false, stream, rec, offset = 0, bestRtt = 1e9;
  let state = 'idle', session = '', recStart = 0, tick, retry, lastFile = '', thumbTimer = 0;
  const files = new Map(); let pumping = false;
  const ctlId = () => PREFIX + room + '-ctl';
  const name = () => $('#c-name').value.trim() || 'Máy quay';

  function setup(r, h) {
    room = r; H = h; show('s-cam');
    $('#camroom').textContent = 'Phòng ' + room.toUpperCase();
    for (const k of ['name', 'lens', 'res', 'orient']) { const v = store.get('c_' + k); if (v) $('#c-' + k).value = v; }
    listDevices();
    camId = store.get('camid_' + room) || rid(8); store.set('camid_' + room, camId);
    // Đã từng làm máy quay phòng này → tự bật camera và vào phòng luôn, không cần bấm.
    const returning = store.get('last') === `cam/${room}/${H}` && store.get('c_name');
    store.set('last', `cam/${room}/${H}`);
    if (returning) $('#c-go').click();
  }
  $('#c-leave').onclick = () => { store.set('last', null); location.hash = ''; };

  // Liệt kê mọi camera: camera trong máy + camera cắm USB (Insta360 X4, Sony ZV-1, DJI… ở chế độ webcam).
  async function listDevices() {
    try {
      const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
      const sel = $('#c-dev'), want = store.get('c_dev') || sel.value;
      sel.innerHTML = '<option value="">Camera của máy này (theo ống kính ở trên)</option>' +
        devs.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || 'Camera ' + (i + 1))}</option>`).join('');
      if ([...sel.options].some(o => o.value === want)) sel.value = want;
    } catch {}
  }
  navigator.mediaDevices?.addEventListener?.('devicechange', listDevices);

  async function openCamera() {
    const [w, h] = $('#c-res').value.split('x').map(Number);
    const portrait = $('#c-orient').value === 'portrait';
    const dev = $('#c-dev').value;
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = await navigator.mediaDevices.getUserMedia({
      video: dev ? { deviceId: { exact: dev }, width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } }
                 : { facingMode: { ideal: $('#c-lens').value }, width: { ideal: portrait ? h : w }, height: { ideal: portrait ? w : h }, frameRate: { ideal: 30 } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    $('#c-video').srcObject = stream;
    listDevices(); // sau khi cho phép camera mới đọc được tên thiết bị
  }
  const info = () => { if (!stream) return ''; const t = stream.getVideoTracks()[0], s = t.getSettings(); return `${s.width}×${s.height} · ${$('#c-dev').value ? (t.label || 'camera ngoài') : $('#c-lens').value === 'user' ? 'cam trước' : 'cam sau'}`; };

  $('#c-go').onclick = async () => {
    $('#c-err').textContent = '';
    if (!$('#c-name').value.trim()) { $('#c-err').textContent = 'Nhập tên góc quay trước.'; return; }
    for (const k of ['name', 'lens', 'res', 'orient', 'dev']) store.set('c_' + k, $('#c-' + k).value);
    try { await openCamera(); }
    catch (e) { $('#c-err').textContent = 'Không mở được camera: ' + e.message + '. Vào Cài đặt → Safari → Camera/Micro → Cho phép.'; return; }
    $('#c-title').textContent = name();
    show('s-live'); keepAwake(); connect();
    if (!thumbTimer) thumbTimer = setInterval(sendThumb, 2000);
  };
  $('#c-back').onclick = () => { if (state !== 'idle') return alert('Đang quay, không đổi được.'); show('s-cam'); };
  window.addEventListener('beforeunload', e => { if (state === 'recording' || [...files.values()].length) { e.preventDefault(); e.returnValue = ''; } });

  function setConn(t, ok) { const b = $('#c-conn'); b.textContent = t; b.className = 'badge ' + (ok ? 'ok' : 'bad'); }
  function setState(s) {
    state = s;
    const p = $('#c-state'); p.className = 'pill ' + s;
    p.textContent = { idle: 'Chờ lệnh', armed: 'Chuẩn bị…', recording: '● ĐANG QUAY' }[s] || s;
    $('#c-flash').classList.toggle('on', s === 'recording');
    sendStatus();
  }
  function msg(t) { $('#c-msg').textContent = t; }
  function send(m) { if (conn && conn.open) try { conn.send(m); } catch {} }
  function pendingBytes() { let n = 0; for (const f of files.values()) for (let i = f.sent + 1; i < f.chunks.length; i++) n += f.chunks[i].size; return n; }
  function sendStatus() { if (trusted) send({ t: 'status', state, since: state === 'recording' ? recStart : null, info: info(), name: name(), pending: pendingBytes(), lastFile }); }

  // --- Kết nối tới máy điều khiển, tự thử lại khi rớt ---
  // Các bước: 1) vào máy chủ giới thiệu  2) tìm máy điều khiển  3) nối thẳng 2 máy  4) xác thực quyền quản trị.
  let pendingSince = 0, fails = 0, nonce = '';
  function later(ms = 3000) { clearTimeout(retry); retry = setTimeout(tryConn, ms); }
  function connect() {
    if (peer && !peer.destroyed) return tryConn();
    setConn('1/4 Đang vào mạng…'); msg('Đang vào máy chủ giới thiệu (cần 4G hoặc Wi-Fi có internet)…');
    peer = new Peer(PREFIX + room + '-' + camId, PEER_OPTS);
    peer.on('open', () => tryConn());
    peer.on('error', e => {
      if (e.type === 'peer-unavailable') {
        pendingSince = 0; setConn('2/4 Chưa thấy máy điều khiển');
        msg('Chưa thấy máy điều khiển. Trên máy quản trị: mở app, vào phòng, để màn hình sáng (không khoá máy, không thoát Safari).');
        later(3000);
      } else if (e.type === 'unavailable-id') { camId = rid(8); store.set('camid_' + room, camId); peer.destroy(); peer = null; setTimeout(connect, 1000); }
      else {
        setConn('Mất mạng'); msg('Lỗi mạng: ' + e.type + '. Đang thử lại…');
        if (peer && (peer.destroyed || peer.disconnected)) { clearTimeout(retry); try { peer.destroy(); } catch {} peer = null; setTimeout(connect, 3000); }
        else later(4000);
      }
    });
    const me = peer;
    peer.on('disconnected', () => {
      if (me !== peer || me.destroyed) return;
      setConn('Mất mạng');
      setTimeout(() => { if (me === peer && !me.destroyed) try { me.reconnect(); } catch {} }, 1500);
      setTimeout(() => { if (me === peer && (me.disconnected || me.destroyed)) { try { me.destroy(); } catch {} peer = null; connect(); } }, 8000);
    });
  }
  function tryConn() {
    clearTimeout(retry);
    if (conn && conn.open) return;
    if (!peer || peer.destroyed) return connect();
    if (!peer.open) { setConn('1/4 Đang vào mạng…'); if (peer.disconnected) try { peer.reconnect(); } catch {} return later(3000); }
    // Đang nối dở thì chờ thêm (qua 4G có khi mất 10–20 giây), đừng huỷ.
    if (conn && pendingSince && Date.now() - pendingSince < 30000) return later(2000);
    if (conn && pendingSince) {
      fails++;
      setConn('3/4 Không nối thẳng được');
      msg('Thấy máy điều khiển nhưng 2 máy không nối thẳng được với nhau (nhà mạng chặn). Cách sửa: cho máy này bắt Wi-Fi/điểm phát của máy điều khiển (hoặc cùng 1 Wi-Fi), rồi chờ – app tự thử lại.');
    }
    if (conn) try { conn.close(); } catch {}
    const c = peer.connect(ctlId(), { reliable: true, serialization: 'binary' });
    conn = c; pendingSince = Date.now();
    if (!fails) { setConn('3/4 Đang nối 2 máy…'); msg('Đã thấy máy điều khiển, đang nối thẳng 2 máy…'); }
    c.on('iceStateChanged', s => { if (conn === c && s === 'failed') pendingSince = 1; });
    c.on('open', () => {
      if (conn !== c) { try { c.close(); } catch {} return; }
      pendingSince = 0; fails = 0; trusted = false;
      setConn('4/4 Đang xác thực…'); msg('Đã nối 2 máy, đang kiểm tra quyền quản trị…');
      nonce = rid(16);
      send({ t: 'hello', name: name(), info: info(), nonce });
    });
    c.on('data', m => { if (conn === c) onData(m).catch(console.error); });
    c.on('close', () => { if (conn === c) { conn = null; pendingSince = 0; trusted = false; setConn('Mất kết nối'); msg('Mất kết nối với máy điều khiển, đang nối lại…'); later(1500); } });
    c.on('error', () => {});
    later(2000);
  }

  async function onData(m) {
    if (!m || !m.t) return;
    if (m.t === 'auth') {
      if (m.key && !m.proof) { setConn('Máy điều khiển đang chạy bản cũ'); msg('Máy điều khiển đang mở bản app cũ. Trên máy điều khiển: tải lại trang (hoặc đóng link quản trị ở máy/tab cũ).'); try { conn.close(); } catch {} return; }
      if (!nonce || m.proof !== await sha(H + ':' + nonce)) { setConn('Sai quyền quản trị'); try { conn.close(); } catch {} return; }
      trusted = true; clearTimeout(retry); setConn('Đã kết nối ✓', true);
      if (state === 'idle' && !files.size) msg('Sẵn sàng – chờ lệnh từ máy điều khiển.');
      bestRtt = 1e9; for (let i = 0; i < 6; i++) { send({ t: 'ping', t0: Date.now() }); await sleep(120); }
      for (const f of files.values()) { f.begun = false; f.sent = f.acked; f.endSent = false; }
      sendStatus(); pump(); startLive();
      return;
    }
    if (!trusted) return;
    switch (m.t) {
      case 'pong': { const t1 = Date.now(), rtt = t1 - m.t0; if (rtt < bestRtt) { bestRtt = rtt; offset = m.t - (m.t0 + t1) / 2; } break; }
      case 'start':
        if (state !== 'idle') break;
        session = m.session || stamp(); setState('armed');
        setTimeout(startRec, Math.max(0, m.at - (Date.now() + offset)));
        break;
      case 'stop': stopRec(); break;
      case 'config':
        if (state !== 'idle') break;
        for (const k of ['lens', 'res', 'orient']) if (m[k]) { $('#c-' + k).value = m[k]; store.set('c_' + k, m[k]); }
        if (m.name) { $('#c-name').value = m.name; store.set('c_name', m.name); $('#c-title').textContent = m.name; }
        try { await openCamera(); startLive(); } catch (e) { msg('Đổi camera lỗi: ' + e.message); }
        sendStatus(); break;
      case 'ack': { const f = files.get(m.fid); if (f) f.acked = Math.max(f.acked, m.upto); break; }
      case 'resend': { const f = files.get(m.fid); if (f) { f.sent = m.from - 1; f.acked = Math.min(f.acked, m.from - 1); f.endSent = false; pump(); } break; }
      case 'saved': {
        const f = files.get(m.fid); files.delete(m.fid);
        if (f) { lastFile = `Đã gửi ${fmtMB(f.bytes)} về máy điều khiển`; msg('✔ ' + lastFile + '. Chờ lệnh tiếp.'); }
        sendStatus(); break;
      }
    }
  }

  // --- Quay ---
  function startRec() {
    if (state !== 'armed') return;
    const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
    const mime = types.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
    const ext = mime.includes('mp4') ? 'mp4' : 'webm';
    const wpx = Number($('#c-res').value.split('x')[0]);
    rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: wpx >= 3840 ? 35e6 : wpx >= 1920 ? 10e6 : 5e6, audioBitsPerSecond: 160000 });
    const f = { fid: camId + '-' + Date.now(), name: name(), session, ext, mime: rec.mimeType || 'video/' + ext, chunks: [], sent: -1, acked: -1, done: false, begun: false, endSent: false, bytes: 0 };
    files.set(f.fid, f);
    rec.ondataavailable = e => { if (e.data && e.data.size) { f.chunks.push(e.data); f.bytes += e.data.size; pump(); } };
    rec.onstop = () => { f.done = true; pump(); };
    rec.start(1000); // cứ mỗi giây gửi 1 mẩu về máy điều khiển ngay khi đang quay
    recStart = Date.now() + offset;
    setState('recording');
    tick = setInterval(() => msg(`Đang quay ${fmtT(Date.now() + offset - recStart)} · chưa gửi ${fmtMB(pendingBytes())}`), 500);
  }
  function stopRec() {
    clearInterval(tick);
    if (state === 'armed') return setState('idle');
    if (state !== 'recording') return;
    try { rec.stop(); } catch {}
    setState('idle');
    msg('Đã dừng. Đang gửi phần còn lại về máy điều khiển…');
  }

  // --- Gửi video về máy điều khiển (gửi dần, rớt mạng thì gửi tiếp chỗ còn thiếu) ---
  async function drain() { while (conn && conn.open && ((conn.dataChannel?.bufferedAmount || 0) > 2e6 || (conn.bufferSize || 0) > 8)) await sleep(30); }
  async function pump() {
    if (pumping) return; pumping = true;
    try {
      for (const f of files.values()) {
        if (!conn || !conn.open || !trusted) break;
        if (!f.begun) { send({ t: 'file-begin', fid: f.fid, name: f.name, session: f.session, ext: f.ext, mime: f.mime }); f.begun = true; }
        while (f.sent < f.chunks.length - 1 && conn && conn.open) {
          await drain();
          const i = f.sent + 1, data = await f.chunks[i].arrayBuffer();
          send({ t: 'chunk', fid: f.fid, i, data });
          f.sent = i;
        }
        if (f.done && f.sent === f.chunks.length - 1 && !f.endSent && conn && conn.open) { send({ t: 'file-end', fid: f.fid, count: f.chunks.length, bytes: f.bytes }); f.endSent = true; }
      }
    } finally { pumping = false; }
    if (state === 'idle' && files.size) msg(`Đang gửi về máy điều khiển… còn ${fmtMB(pendingBytes())}`);
    sendStatus();
  }

  // --- Hình trực tiếp gửi về máy điều khiển (độ nét thấp, chỉ hình, không tiếng) ---
  let liveCall = null;
  function startLive() {
    if (!peer || !peer.open || !stream) return;
    try { liveCall && liveCall.close(); } catch {}
    const v = stream.getVideoTracks()[0]; if (!v) return;
    const call = peer.call(ctlId(), new MediaStream([v]), { metadata: { live: 1 } });
    liveCall = call; if (!call) return;
    const tune = async () => {
      const pc = call.peerConnection; if (!pc) return;
      for (const s of pc.getSenders()) {
        if (!s.track || s.track.kind !== 'video') continue;
        const p = s.getParameters(); if (!p.encodings || !p.encodings.length) p.encodings = [{}];
        Object.assign(p.encodings[0], { maxBitrate: 350000, maxFramerate: 15, scaleResolutionDownBy: Math.max(1, (v.getSettings().width || 1280) / 480) });
        try { await s.setParameters(p); } catch {}
      }
    };
    [500, 2000, 5000].forEach(ms => setTimeout(tune, ms));
    call.on('close', () => { if (liveCall === call) liveCall = null; });
    call.on('error', () => {});
  }

  // --- Ảnh xem trước nhỏ để máy điều khiển canh góc ---
  const cv = document.createElement('canvas');
  function sendThumb() {
    const v = $('#c-video');
    if (!trusted || !conn || !conn.open || !v.videoWidth || (conn.dataChannel?.bufferedAmount || 0) > 3e5) return;
    const w = 240, h = Math.round(w * v.videoHeight / v.videoWidth);
    cv.width = w; cv.height = h; cv.getContext('2d').drawImage(v, 0, 0, w, h);
    cv.toBlob(b => b && b.arrayBuffer().then(data => send({ t: 'thumb', data })), 'image/jpeg', 0.55);
  }

  return { setup };
})();

// ================= BÀN ĐIỀU KHIỂN =================
const Ctl = (() => {
  let room, key, H, peer, session = '';
  const cams = new Map();          // máy quay điện thoại
  const incoming = new Map();      // fid -> {have:Set, bytes, meta}
  let desel = new Set(), aliases = {};
  const base = () => location.origin + location.pathname;

  async function open(r, k) {
    room = r; key = k; H = await sha(k);
    const rooms = store.get('rooms', []);
    if (!rooms.some(x => x.room === r)) { rooms.unshift({ room: r, key: k, created: Date.now() }); store.set('rooms', rooms); }
    store.set('last', `admin/${room}/${key}`);
    BLE.restore(); // tự nối lại các máy Bluetooth đã từng kết nối
    desel = new Set(store.get('desel_' + room, [])); aliases = store.get('alias_' + room, {});
    $('#s-wake').value = store.get('wake', 'máy ơi');
    $('#k-room').textContent = `Phòng ${room.toUpperCase()} · bạn là quản trị`;
    show('s-ctl'); keepAwake(); render(); renderFiles(); startPeer();
  }

  function net(t, ok) { const b = $('#k-net'); b.onclick = null; b.textContent = t; b.className = 'badge ' + (ok ? 'ok' : 'bad'); }
  function startPeer() {
    peer = new Peer(PREFIX + room + '-ctl', PEER_OPTS);
    peer.on('open', () => { takeTries = 0; net('Phòng đã mở', true); });
    peer.on('connection', c => c.on('open', () => onConn(c)));
    // Hình trực tiếp từ máy quay.
    peer.on('call', call => {
      call.answer();
      call.on('stream', s => {
        let v = liveEls.get(call.peer);
        if (!v) { v = document.createElement('video'); v.className = 'live'; v.muted = true; v.autoplay = true; v.playsInline = true; v.setAttribute('playsinline', ''); liveEls.set(call.peer, v); }
        v._call = call; v.srcObject = s; v.play().catch(() => {});
        placeLive();
      });
      call.on('close', () => { const v = liveEls.get(call.peer); if (v && v._call === call) { v.remove(); liveEls.delete(call.peer); } });
      call.on('error', () => {});
    });
    const me = peer;
    peer.on('error', e => {
      if (me !== peer) return;
      if (e.type === 'unavailable-id') {
        if (++takeTries > 2) { stuck(); return; }
        net('Đang lấy quyền điều khiển từ máy/tab khác…'); takeover();
      }
      else if (e.type !== 'peer-unavailable') { net('Mất mạng – đang nối lại (' + e.type + ')'); restartPeer(3000); }
    });
    peer.on('disconnected', () => {
      if (me !== peer || me.destroyed || yielded) return;
      net('Mất mạng – đang nối lại');
      setTimeout(() => { if (me === peer && !me.destroyed) try { me.reconnect(); } catch {} }, 1500);
      // Nối lại kiểu nhẹ không được thì tạo kết nối mới hoàn toàn.
      setTimeout(() => { if (me === peer && (me.disconnected || me.destroyed)) restartPeer(0); }, 8000);
    });
  }
  // Máy mở link quản trị sau cùng được quyền điều khiển: báo máy/tab cũ nhường lại.
  let yielded = false, takeTries = 0;
  function stuck() {
    yielded = true; clearTimeout(restartT);
    try { peer && peer.destroy(); } catch {} peer = null;
    const b = $('#k-net'); b.className = 'badge bad';
    b.textContent = 'Link quản trị phòng này đang mở ở máy khác – chạm để thử lại';
    b.onclick = () => { b.onclick = null; yielded = false; takeTries = 0; net('Đang thử lại…'); startPeer(); };
    if (confirm('Phòng này đang được điều khiển ở một máy/tab khác chạy bản app cũ, nên không lấy quyền được.\n\nBấm OK để TẠO PHÒNG MỚI ngay (rồi cho máy quay quét mã QR mới).\nBấm Huỷ nếu anh muốn tự đóng link ở máy kia rồi chạm dòng chữ đỏ để thử lại.')) newRoom();
  }
  function takeover() {
    const tmp = new Peer(PEER_OPTS);
    const done = () => { try { tmp.destroy(); } catch {} restartPeer(2500); };
    const t = setTimeout(done, 8000);
    tmp.on('open', () => {
      const c = tmp.connect(PREFIX + room + '-ctl', { reliable: true, serialization: 'binary' });
      c.on('open', () => { c.send({ t: 'takeover', key }); setTimeout(() => { clearTimeout(t); done(); }, 800); });
    });
    tmp.on('error', () => { clearTimeout(t); done(); });
  }
  function yieldCtl() {
    yielded = true; clearTimeout(restartT);
    try { peer && peer.destroy(); } catch {}
    peer = null;
    const b = $('#k-net'); b.textContent = 'Máy khác đã nhận điều khiển – chạm để lấy lại'; b.className = 'badge bad';
    b.onclick = () => { b.onclick = null; yielded = false; net('Đang lấy lại quyền…'); startPeer(); };
  }
  let restartT = null;
  function restartPeer(ms) {
    if (yielded) return;
    clearTimeout(restartT);
    restartT = setTimeout(() => {
      try { peer && peer.destroy(); } catch {}
      peer = null; startPeer();
    }, ms);
  }
  // Có mạng lại / mở lại tab → kiểm tra và nối lại ngay.
  addEventListener('online', () => { if (!yielded && peer && (peer.disconnected || peer.destroyed)) restartPeer(0); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !yielded && peer && (peer.disconnected || peer.destroyed)) restartPeer(0); });

  function onConn(c) {
    const id = c.peer;
    const cam = cams.get(id) || { id, name: 'Máy quay', state: 'idle', info: '', q: Promise.resolve() };
    if (cam.conn && cam.conn !== c) try { cam.conn.close(); } catch {}
    cam.conn = c; cam.online = true; cams.set(id, cam);
    c.on('data', m => {
      if (!m || !m.t) return;
      if (m.t === 'takeover') { if (m.key === key) yieldCtl(); return; }
      if (m.t.startsWith('file') || m.t === 'chunk') cam.q = cam.q.then(() => onFile(cam, m)).catch(console.error);
      else onMsg(cam, m);
    });
    c.on('close', () => { if (cam.conn === c) { cam.online = false; render(); } });
    render();
  }

  function onMsg(cam, m) {
    switch (m.t) {
      case 'hello': cam.name = m.name; cam.info = m.info; render();
        if (m.nonce) sha(H + ':' + m.nonce).then(proof => { try { cam.conn.send({ t: 'auth', proof }); } catch {} });
        break;
      case 'ping': cam.conn.send({ t: 'pong', t0: m.t0, t: Date.now() }); break;
      case 'status': Object.assign(cam, { state: m.state, since: m.since, info: m.info, name: m.name, pending: m.pending, lastFile: m.lastFile }); render(); break;
      case 'thumb': {
        if (cam.thumb) URL.revokeObjectURL(cam.thumb);
        cam.thumb = URL.createObjectURL(new Blob([m.data], { type: 'image/jpeg' }));
        const el = document.querySelector(`[data-thumb="${CSS.escape(cam.id)}"]`);
        if (el) el.style.backgroundImage = `url(${cam.thumb})`;
        break;
      }
    }
  }

  // --- Nhận video ---
  async function onFile(cam, m) {
    if (m.t === 'file-begin') {
      let meta = await DB.getFile(m.fid);
      if (!meta) { meta = { fid: m.fid, name: m.name, session: m.session, ext: m.ext, mime: m.mime, cam: cam.id, created: Date.now(), complete: false, bytes: 0, count: 0 }; await DB.putFile(meta); }
      if (!incoming.has(m.fid)) {
        const keys = await DB.chunkKeys(m.fid);
        incoming.set(m.fid, { meta, have: new Set(keys.map(k => Number(String(k).split('#')[1]))), bytes: meta.bytes || 0 });
      }
      renderFiles();
    } else if (m.t === 'chunk') {
      const inc = incoming.get(m.fid); if (!inc) return;
      if (!inc.have.has(m.i)) { await DB.putChunk(m.fid, m.i, new Blob([m.data])); inc.have.add(m.i); inc.bytes += m.data.byteLength; }
      if (m.i % 15 === 0) { cam.conn.send({ t: 'ack', fid: m.fid, upto: contiguous(inc) }); renderFiles(true); }
    } else if (m.t === 'file-end') {
      const inc = incoming.get(m.fid); if (!inc) return;
      let miss = -1; for (let i = 0; i < m.count; i++) if (!inc.have.has(i)) { miss = i; break; }
      if (miss >= 0) { cam.conn.send({ t: 'resend', fid: m.fid, from: miss }); return; }
      Object.assign(inc.meta, { complete: true, count: m.count, bytes: inc.bytes });
      await DB.putFile(inc.meta);
      incoming.delete(m.fid);
      cam.conn.send({ t: 'saved', fid: m.fid });
      renderFiles();
    }
  }
  function contiguous(inc) { let i = -1; while (inc.have.has(i + 1)) i++; return i; }

  let filesTimer = 0;
  async function renderFiles(throttle) {
    if (throttle && Date.now() - filesTimer < 1000) return; filesTimer = Date.now();
    const list = (await DB.files()).sort((a, b) => b.created - a.created);
    if (!list.length) { $('#k-files').innerHTML = '<div class="note">Chưa có video. Video từ các máy quay sẽ tự chuyển về đây trong lúc quay.</div>'; return; }
    $('#k-files').innerHTML = list.map(f => {
      const inc = incoming.get(f.fid);
      const st = f.complete ? `✔ ${fmtMB(f.bytes)}` : inc ? `⏳ đang nhận ${fmtMB(inc.bytes)}…` : '⚠ chưa nhận đủ (máy quay sẽ gửi tiếp khi kết nối lại)';
      return `<div class="file"><div class="fn"><b>${esc(f.name)}</b><small>${esc(f.session)} · ${st}</small></div>
        ${f.complete ? `<button class="btn pri" data-share="${f.fid}">Lưu / Chia sẻ</button><button class="btn" data-dl="${f.fid}">Tải xuống</button>` : ''}
        <button class="btn" data-del="${f.fid}">Xoá</button></div>`;
    }).join('');
  }
  async function blobOf(fid) {
    const meta = await DB.getFile(fid); const parts = await DB.chunks(fid);
    return { meta, file: new File(parts, `${safeName(meta.session)}_${safeName(meta.name)}.${meta.ext}`, { type: meta.mime.split(';')[0] }) };
  }
  $('#k-files').addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.share) {
      const { file } = await blobOf(b.dataset.share);
      if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch {} }
      else download(file);
    }
    if (b.dataset.dl) download((await blobOf(b.dataset.dl)).file);
    if (b.dataset.del && confirm('Xoá hẳn video này khỏi máy điều khiển? Không khôi phục được.')) { await DB.del(b.dataset.del); renderFiles(); }
  });
  function download(file) { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }

  // --- Danh sách máy & lệnh ---
  const all = () => [...cams.values(), ...(window.BLE ? BLE.list.values() : [])];
  const isSel = c => !desel.has(c.id);
  const busy = c => c.state === 'recording' || c.state === 'armed';
  const label = { idle: 'Sẵn sàng', armed: 'Chuẩn bị', recording: '● ĐANG QUAY', connecting: 'Đang kết nối', error: 'Lỗi' };

  function render() {
    const list = all();
    $('#k-list').innerHTML = !list.length
      ? '<div class="empty">Chưa có máy quay nào.<br>Bấm <b>＋ Thêm máy</b> để thêm điện thoại (quét QR) hoặc máy quay Bluetooth (DJI / Sony / Insta360).</div>'
      : list.map((c, i) => `
      <div class="card ${isSel(c) ? 'sel' : ''} ${c.online ? '' : 'off'}">
        <div class="thumb" data-pick="${esc(c.id)}" data-thumb="${esc(c.id)}" style="${c.thumb ? `background-image:url(${c.thumb})` : ''}">
          <input type="checkbox" class="chk" ${isSel(c) ? 'checked' : ''} aria-label="Chọn ${esc(c.name)}" tabindex="-1">
          <span class="t" data-since="${c.state === 'recording' && c.since ? c.since : ''}"></span>
        </div>
        <div class="cb">
          <div class="cname"><span class="tag">${c.bt ? 'BT' : 'ĐT'} ${i + 1}</span><b>${esc(c.name)}</b>
            <span class="pill ${c.online ? c.state : ''}">${c.online ? (label[c.state] || c.state) : 'Mất kết nối'}</span></div>
          <div class="alias">Gọi: <i>“máy ${i + 1}”</i>${aliases[c.id] ? ` · <i>“${esc(aliases[c.id])}”</i>` : ''}</div>
          <div class="meta">${esc(c.info)}${c.pending > 0 ? ` · chờ gửi ${fmtMB(c.pending)}` : ''}${c.lastFile ? ' · ' + esc(c.lastFile) : ''}${c.bt && c.log ? '<br>' + esc(c.log) : ''}</div>
          <div class="acts">
            <button class="btn" data-solo="${esc(c.id)}">${busy(c) ? '■ Dừng' : '● Quay'}</button>
            <button class="btn" data-alias="${esc(c.id)}">🎙 Tên gọi</button>
            ${c.bt ? `<button class="btn" data-src="${esc(c.id)}">📺 Hình</button><button class="btn" data-rec="${esc(c.id)}">Nối lại</button><button class="btn" data-rm="${esc(c.id)}">Gỡ</button>`
                   : `<button class="btn" data-flip="${esc(c.id)}">⟲ Đổi cam</button><button class="btn" data-big="${esc(c.id)}">⛶ Xem to</button>`}
          </div>
        </div>
      </div>`).join('');
    const on = list.filter(c => c.online), s = on.filter(isSel), r = list.filter(c => c.state === 'recording');
    $('#k-count').textContent = `Chọn ${s.length}/${on.length} máy${r.length ? ` · ${r.length} đang quay` : ''}`;
    $('#k-start').disabled = !s.some(c => c.state === 'idle');
    $('#k-stop').disabled = !s.some(busy);
    tickClocks(); placeLive();
  }
  // Đặt khung hình trực tiếp vào đúng ô (giữ nguyên phần tử video để không bị chớp khi vẽ lại).
  const liveEls = new Map();
  // Hình live của máy Bluetooth (máy quay tự phát live YouTube / link .m3u8), giữ khung cố định để không tải lại khi vẽ lại.
  let srcsCache = null; const srcEls = new Map();
  const S = () => srcsCache || (srcsCache = store.get('src_' + room, {}));
  function srcEmbed(url) {
    const y = String(url).match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|live\/|embed\/|shorts\/))([\w-]{11})/);
    if (y) { const f = document.createElement('iframe'); f.src = `https://www.youtube.com/embed/${y[1]}?autoplay=1&mute=1&playsinline=1&controls=0&rel=0`; f.allow = 'autoplay; encrypted-media'; return f; }
    if (/\.m3u8(\?|$)/.test(url)) { const v = document.createElement('video'); v.src = url; v.muted = true; v.autoplay = true; v.playsInline = true; v.setAttribute('playsinline', ''); return v; }
    const f = document.createElement('iframe'); f.src = url; f.allow = 'autoplay'; return f;
  }
  function liveSrc(id) {
    const url = S()[id]; let el = srcEls.get(id);
    if (!url) { if (el) { el.remove(); srcEls.delete(id); } return null; }
    if (!el || el.dataset.url !== url) { el?.remove(); el = srcEmbed(url); el.className = 'live'; el.dataset.url = url; srcEls.set(id, el); }
    return el;
  }
  function placeLive() {
    for (const c of all()) if (c.bt) {
      const el = liveSrc(c.id), box = document.querySelector(`[data-thumb="${CSS.escape(c.id)}"]`);
      if (el && box && el.parentNode !== box) box.prepend(el);
    }
    for (const [id, v] of liveEls) {
      const box = document.querySelector(`[data-thumb="${CSS.escape(id)}"]`);
      if (box && v.parentNode !== box) { box.prepend(v); v.play().catch(() => {}); }
    }
  }
  function tickClocks() { document.querySelectorAll('.thumb .t').forEach(el => { el.textContent = el.dataset.since ? '● ' + fmtT(Date.now() - Number(el.dataset.since)) : ''; }); }
  setInterval(tickClocks, 500);

  function command(action, list) {
    if (!list.length) return;
    if (action === 'start' && !all().some(busy)) session = `${stamp()}${$('#k-session').value.trim() ? '_' + $('#k-session').value.trim() : ''}`;
    const at = Date.now() + 1200; // hẹn giờ để mọi máy bấm cùng lúc
    for (const c of list) if (!c.bt && c.conn && c.conn.open) c.conn.send(action === 'start' ? { t: 'start', at, session } : { t: 'stop' });
    const bt = list.filter(c => c.bt).map(c => c.id);
    if (bt.length) BLE.command(action, bt, action === 'start' ? at : 0);
    navigator.vibrate?.(60);
  }
  const startList = list => list.filter(c => c.online && c.state === 'idle');
  const stopList = list => list.filter(busy);
  $('#k-start').onclick = () => command('start', startList(all().filter(isSel)));
  $('#k-stop').onclick = () => command('stop', stopList(all().filter(isSel)));

  $('#k-list').addEventListener('click', e => {
    const t = e.target.closest('[data-pick],[data-solo],[data-alias],[data-flip],[data-rec],[data-rm],[data-big],[data-src]'); if (!t) return;
    const d = t.dataset, c = all().find(x => x.id === (d.pick || d.solo || d.alias || d.flip || d.rec || d.rm || d.big || d.src)); if (!c) return;
    if (d.src) {
      const v = prompt(`Dán link phát live của ${c.name} (YouTube "Không công khai" hoặc link .m3u8).\nĐể trống rồi bấm OK để tắt hình.\n\nCách lấy: DJI Mimo → Phát trực tiếp → YouTube/RTMP; Insta360 app → Live. Rồi chép link buổi live.`, S()[c.id] || '');
      if (v === null) return;
      const m = S(); if (v.trim()) m[c.id] = v.trim(); else delete m[c.id];
      store.set('src_' + room, m); render(); return;
    }
    if (d.big) {
      const v = liveEls.get(c.id);
      if (!v) return alert('Chưa có hình trực tiếp từ máy này (đang kết nối…).');
      $('#v-name').textContent = c.name; $('#v-big').srcObject = v.srcObject; $('#v-big').play().catch(() => {});
      $('#d-view').showModal(); return;
    }
    if (d.pick) { desel.has(c.id) ? desel.delete(c.id) : desel.add(c.id); store.set('desel_' + room, [...desel]); render(); }
    if (d.solo) command(busy(c) ? 'stop' : 'start', [c]);
    if (d.flip && c.conn) c.conn.send({ t: 'config', lens: (c.info || '').includes('trước') ? 'environment' : 'user' });
    if (d.rec) BLE.reconnect(c.id);
    if (d.rm) BLE.remove(c.id);
    if (d.alias) {
      if (!Voice.supported) return alert('Máy này không hỗ trợ nhận giọng nói. Trên iPhone dùng Safari; trên Android dùng Chrome.');
      t.textContent = '🎙 Nói tên…';
      Voice.once(text => {
        const v = (text || '').trim().replace(/[.!?]$/, '');
        if (v) { aliases[c.id] = v; store.set('alias_' + room, aliases); }
        render();
      });
    }
  });

  // --- Giọng nói ---
  function parse(text) {
    const N = Voice.norm, has = Voice.has;
    let t = N(text);
    const wake = N($('#s-wake').value);
    if (wake.trim()) {
      // Chấp nhận cách nghe gần đúng: "máy ơi" ~ "mai ơi", "mày ơi", "máy ui", "máy hơi"…
      const loose = w => w.trim().split(' ').map(x => ({ may: '(may|mai|may|mey)', oi: '(oi|ui|hoi|ơi|oii)' })[x] || x).join(' ');
      const m = t.match(new RegExp(' ' + loose(wake) + ' '));
      if (!m) return null;
      t = ' ' + t.slice(m.index + m[0].length).trim() + ' ';
    }
    t = t.replace(/ (tat ca|toan bo|het|ca hai|ca ba) /g, ' tatca ');
    const action = ['dung', 'ngung', 'cat', 'tat', 'ket thuc', 'stop', 'thoi'].some(w => has(t, w)) ? 'stop'
      : ['quay', 'bat dau', 'ghi hinh', 'record', 'action', 'bam may'].some(w => has(t, w)) ? 'start' : null;
    if (!action) return null;
    const list = all();
    let targets;
    if (has(t, 'tatca')) targets = list.filter(c => c.online);
    else {
      targets = list.filter((c, i) => {
        const names = [`may ${i + 1}`, `goc ${i + 1}`, `so ${i + 1}`, `cam ${i + 1}`, aliases[c.id], c.name, N(c.name).trim().split(' ').slice(0, 2).join(' ')];
        if (c.bt) names.push(c.type === 'dji' ? 'dji' : c.type === 'sony' ? 'sony' : 'insta');
        return names.some(a => a && has(t, N(a).trim()));
      });
      if (!targets.length) targets = list.filter(c => c.online && isSel(c));
    }
    return { action, targets };
  }
  function onVoice(text, final) {
    $('#k-heard').textContent = '“' + text + '”';
    const r = parse(text);
    if (!r) {
      if (final) $('#k-vres').textContent = $('#s-wake').value.trim() && !Voice.has(Voice.norm(text), Voice.norm($('#s-wake').value)) ? `(chưa nghe thấy “${$('#s-wake').value}” ở đầu câu)` : '(không có lệnh quay/dừng)';
      return false;
    }
    const go = r.action === 'start' ? startList(r.targets) : stopList(r.targets);
    $('#k-vres').textContent = go.length ? `→ ${r.action === 'start' ? 'QUAY' : 'DỪNG'}: ${go.map(c => c.name).join(', ')}` : '→ không có máy nào cần đổi';
    command(r.action, go);
    return true;
  }
  Voice.onHear(text => { $('#k-heard').textContent = '“' + text + '”'; });
  Voice.onInfo(t => { $('#k-vres').textContent = t; });
  Voice.onState((on, err) => {
    $('#k-mic').classList.toggle('on', on); $('#k-voicebar').classList.toggle('on', on || !!err);
    if (err) { $('#k-heard').textContent = '⚠ ' + err; $('#k-vres').textContent = ''; }
  });
  $('#k-mic').onclick = () => {
    if (!Voice.supported) return alert(/Bluefy/i.test(navigator.userAgent) || (navigator.bluetooth && /iPhone|iPad/.test(navigator.userAgent))
      ? 'Bluefy không có nhận giọng nói. Muốn dùng giọng nói: mở link quản trị bằng Safari (khi đó Bluetooth DJI/Sony/Insta360 không dùng được trên máy này).'
      : 'Trình duyệt này không có nhận giọng nói. iPhone: dùng Safari. Android: dùng Chrome.');
    if (Voice.on) return Voice.stop();
    $('#k-heard').textContent = `Nói “${$('#s-wake').value || ''} quay tất cả”…`;
    Voice.start(onVoice);
  };

  // --- Hộp thoại ---
  $('#k-invite').onclick = () => {
    const link = `${base()}#cam/${room}/${H}`;
    $('#d-camlink').textContent = link;
    try { const q = qrcode(0, 'M'); q.addData(link); q.make(); $('#d-qr').innerHTML = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }); } catch { $('#d-qr').textContent = ''; }
    $('#d-share').onclick = () => navigator.share ? navigator.share({ title: 'Máy quay An Tâm', text: 'Mở link này để làm máy quay:', url: link }).catch(() => {}) : copy(link);
    $('#d-copy').onclick = () => copy(link);
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    $('#bt-note').innerHTML = BLE.supported ? 'Bật nguồn + Bluetooth các máy quay, để gần máy này (dưới 10 m), rồi bấm Tìm.'
      : ios ? 'Safari trên iPhone <b>không có Bluetooth</b>. Muốn điều khiển DJI / Sony / Insta360: tải app <b>Bluefy</b> (miễn phí, App Store) và mở link quản trị bằng Bluefy.'
      : 'Trình duyệt này không có Bluetooth. Dùng Google Chrome.';
    $('#bt-go').disabled = !BLE.supported;
    $('#d-invite').showModal();
  };
  $('#s-leave').onclick = () => { if (all().some(busy)) return alert('Đang quay, dừng trước đã.'); store.set('last', null); location.hash = ''; };
  $('#k-set').onclick = () => {
    const link = `${base()}#admin/${room}/${key}`;
    $('#s-adminlink').textContent = link;
    $('#s-shareadmin').onclick = () => navigator.share ? navigator.share({ title: 'Quản trị MultiCam', url: link }).catch(() => {}) : copy(link);
    $('#d-set').showModal();
  };
  $('#d-set').addEventListener('close', () => store.set('wake', $('#s-wake').value.trim()));
  function copy(t) { navigator.clipboard?.writeText(t).then(() => alert('Đã sao chép link.')).catch(() => prompt('Sao chép link:', t)); }

  // --- Bluetooth ---
  $('#bt-go').onclick = async () => {
    try { await BLE.add(null, $('#bt-all').checked); $('#d-invite').close(); }
    catch (e) { if (e.name !== 'NotFoundError') $('#bt-note').textContent = 'Không thêm được: ' + e.message; }
  };
  BLE.onChange(render);
  window.addEventListener('beforeunload', e => { if (incoming.size || all().some(busy)) { e.preventDefault(); e.returnValue = ''; } });

  return { open, _parse: parse, _cams: cams, _render: render };
})();

// ================= ĐIỀU HƯỚNG =================
function route() {
  const [mode, room, secret] = location.hash.slice(1).split('/');
  if (typeof Peer === 'undefined') { document.body.innerHTML = '<p style="padding:20px">Lần đầu mở app cần có mạng để tải. Kiểm tra 4G/Wi-Fi rồi mở lại.</p>'; return; }
  if (mode === 'cam' && room && secret) return Cam.setup(room, secret);
  if (mode === 'admin' && room && secret) return Ctl.open(room, secret);
  if (mode === 'home') return Home.show();
  // Mở app từ màn hình chính (không có link) → vào lại đúng phòng/vai trò lần trước.
  const last = store.get('last');
  if (last && /^(cam|admin)\/\w+\/\w+$/.test(last)) { location.replace('#' + last); return; }
  Home.show();
}
window.addEventListener('hashchange', () => location.reload());
route();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

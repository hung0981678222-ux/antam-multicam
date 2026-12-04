// An Tâm MultiCam — cầu Bluetooth (Web Bluetooth, chạy trong Chrome trên Mac).
// Điều khiển bật/tắt quay: DJI Osmo Action 4/5 Pro/6 & Osmo 360, Sony (ZV-1…), Insta360 X4 (thử nghiệm).
// File quay vẫn nằm trên thẻ nhớ của từng máy.
(() => {
  const u16 = n => `0000${n.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;
  const hex = b => [...new Uint8Array(b.buffer || b)].map(x => x.toString(16).padStart(2, '0')).join(' ');
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function write(ch, bytes) {
    const data = new Uint8Array(bytes);
    if (ch.properties.writeWithoutResponse && !ch.properties.write) return ch.writeValueWithoutResponse(data);
    return ch.writeValueWithResponse ? ch.writeValueWithResponse(data) : ch.writeValue(data);
  }

  // ---------- DJI (giao thức chính thức, repo dji-sdk/Osmo-GPS-Controller-Demo) ----------
  const T16 = Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xA001 : c >>> 1; return c; });
  const T32 = Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1; return c >>> 0; });
  const crc16 = (b, c = 0x3aa3) => { for (const x of b) c = (T16[(c ^ x) & 0xff] ^ (c >>> 8)) & 0xffff; return c; };
  const crc32 = (b, c = 0x3aa3) => { for (const x of b) c = (T32[(c ^ x) & 0xff] ^ (c >>> 8)) >>> 0; return c >>> 0; };
  const le32 = n => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

  function djiFrame(cmdSet, cmdId, payload, seq, cmdType = 0x02) {
    const total = 12 + 2 + payload.length + 4;
    const f = new Uint8Array(total);
    f[0] = 0xAA; f[1] = total & 0xff; f[2] = (total >> 8) & 0x03; f[3] = cmdType;
    f[8] = seq & 0xff; f[9] = (seq >> 8) & 0xff;
    const c16 = crc16(f.subarray(0, 10)); f[10] = c16 & 0xff; f[11] = c16 >> 8;
    f[12] = cmdSet; f[13] = cmdId; f.set(payload, 14);
    f.set(le32(crc32(f.subarray(0, total - 4))), total - 4);
    return f;
  }
  const DJI_MODELS = { 0xFF33: 'Osmo Action 4', 0xFF44: 'Osmo Action 5 Pro', 0xFF55: 'Osmo Action 6', 0xFF66: 'Osmo 360' };

  class DJICam {
    constructor(dev, log) { this.dev = dev; this.log = log; this.seq = Math.floor(Math.random() * 1000); this.camId = 0xFF44; this.myId = 0x12345678; this.waiters = new Map(); }
    async connect() {
      const srv = await (await this.dev.gatt.connect()).getPrimaryService(u16(0xFFF0));
      this.w = await srv.getCharacteristic(u16(0xFFF5));
      this.n = await srv.getCharacteristic(u16(0xFFF4));
      this.n.addEventListener('characteristicvaluechanged', e => this.onData(new Uint8Array(e.target.value.buffer)));
      await this.n.startNotifications();
      // Xin kết nối. Lần đầu máy DJI sẽ hiện mã xác nhận → bấm đồng ý trên màn hình máy quay.
      let mac = [];
      try { mac = JSON.parse(localStorage.getItem('mc_dji_mac')); } catch {}
      if (!Array.isArray(mac) || mac.length !== 6) { mac = Array.from({ length: 6 }, () => Math.floor(Math.random() * 256)); try { localStorage.setItem('mc_dji_mac', JSON.stringify(mac)); } catch {} }
      const p = new Uint8Array(33);
      p.set(le32(this.myId), 0); p[4] = 6; p.set(mac, 5);
      p[26] = 1; const v = Math.floor(Math.random() * 10000); p[27] = v & 0xff; p[28] = v >> 8;
      this.log('Đang xin kết nối… nếu máy DJI hiện mã, bấm ĐỒNG Ý trên máy.');
      const r = await this.send(0x00, 0x19, p, 30000);
      if (r && r.payload.length >= 4) { const id = r.payload[0] | (r.payload[1] << 8); if (DJI_MODELS[id]) this.camId = id; this.model = DJI_MODELS[id] || 'DJI'; }
      await sleep(300);
      // Bật báo trạng thái để biết máy có đang quay.
      await this.send(0x1D, 0x05, new Uint8Array([3, 20, 0, 0, 0, 0]), 3000).catch(() => {});
    }
    send(cmdSet, cmdId, payload, timeout = 4000) {
      const seq = (this.seq = (this.seq + 1) & 0xffff);
      const f = djiFrame(cmdSet, cmdId, payload, seq);
      return new Promise(async (ok, fail) => {
        const t = setTimeout(() => { this.waiters.delete(seq); ok(null); }, timeout);
        this.waiters.set(seq, r => { clearTimeout(t); ok(r); });
        try { await write(this.w, f); } catch (e) { clearTimeout(t); this.waiters.delete(seq); fail(e); }
      });
    }
    onData(b) {
      if (b[0] !== 0xAA || b.length < 18) return this.log('DJI ← ' + hex(b));
      const seq = b[8] | (b[9] << 8), isResp = (b[3] >> 5) & 1, cmdSet = b[12], cmdId = b[13];
      const payload = b.subarray(14, b.length - 4);
      if (isResp && this.waiters.has(seq)) { const w = this.waiters.get(seq); this.waiters.delete(seq); return w({ cmdSet, cmdId, payload }); }
      if (!isResp && cmdSet === 0x00 && cmdId === 0x19) {
        // Máy quay gửi lại yêu cầu kết nối (sau khi anh bấm đồng ý) → trả lời "cho phép".
        const resp = new Uint8Array(9); resp.set(le32(this.myId), 0); resp[4] = 0;
        write(this.w, djiFrame(0x00, 0x19, resp, seq, 0x20)).catch(() => {});
        this.log('Máy DJI đã chấp nhận kết nối.');
        return;
      }
      if (cmdSet === 0x1D && cmdId === 0x02 && this.onState) this.onState(payload);
    }
    async record(start) {
      const p = new Uint8Array(9); p.set(le32(this.camId), 0); p[4] = start ? 0 : 1;
      const r = await this.send(0x1D, 0x03, p);
      if (!r) throw new Error('Máy DJI không phản hồi');
      if (r.payload[0] !== 0) throw new Error('Máy DJI báo lỗi mã ' + r.payload[0]);
    }
  }

  // ---------- Sony (giả làm remote RMT-P1BT; giao thức cộng đồng giải mã) ----------
  const SONY_SVC = '8000ff00-ff00-ffff-ffff-ffffffffffff';
  class SonyCam {
    constructor(dev, log) { this.dev = dev; this.log = log; this.model = 'Sony'; this.recording = false; }
    async connect() {
      const srv = await (await this.dev.gatt.connect()).getPrimaryService(SONY_SVC);
      // Kênh lệnh của Sony là mã ngắn FF01 (dạng 0000ff01-0000-1000-8000-00805f9b34fb); dò theo mọi dạng cho chắc.
      const find = async short => {
        for (const id of [u16(short), `8000${short.toString(16)}-ff00-ffff-ffff-ffffffffffff`]) {
          try { return await srv.getCharacteristic(id); } catch {}
        }
        const all = await srv.getCharacteristics();
        const hit = all.find(c => c.uuid.includes(short.toString(16)));
        if (hit) return hit;
        throw new Error(`Không thấy kênh ${short.toString(16).toUpperCase()}. Máy có: ${all.map(c => c.uuid.slice(0, 8)).join(', ') || '(trống – bật Điều khiển từ xa Bluetooth trên máy ảnh)'}`);
      };
      this.w = await find(0xff01);
      try {
        this.n = await find(0xff02);
        this.n.addEventListener('characteristicvaluechanged', e => {
          const b = new Uint8Array(e.target.value.buffer);
          if (b[0] === 0x02 && b[1] === 0xD5) { this.recording = b[2] === 0x20; this.onState && this.onState(this.recording); }
        });
        await this.n.startNotifications();
      } catch (e) { this.log('Không đọc được trạng thái Sony (vẫn điều khiển được): ' + e.message); }
    }
    async record(start) {
      // Nút REC của Sony là nút bật/tắt → chỉ bấm khi trạng thái khác yêu cầu.
      if (this.n && this.recording === start) return;
      await write(this.w, [0x01, 0x0F]); await sleep(60); await write(this.w, [0x01, 0x0E]);
      if (!this.n) this.recording = start;
    }
  }

  // ---------- Insta360 X4 (THỬ NGHIỆM: mã giải mã từ X3, chưa xác nhận trên X4) ----------
  class InstaCam {
    constructor(dev, log) { this.dev = dev; this.log = log; this.model = 'Insta360 (thử nghiệm)'; this.sn = 1; }
    async connect() {
      const srv = await (await this.dev.gatt.connect()).getPrimaryService(u16(0xBE80));
      this.w = await srv.getCharacteristic(u16(0xBE81));
      try {
        this.n = await srv.getCharacteristic(u16(0xBE82));
        this.n.addEventListener('characteristicvaluechanged', e => this.log('Insta360 ← ' + hex(e.target.value)));
        await this.n.startNotifications();
      } catch {}
    }
    pkt(cmd) {
      const sn = (this.sn = (this.sn + 1) & 0xffff);
      return [0x10, 0, 0, 0, 0x04, 0, 0, cmd, 0, sn & 0xff, sn >> 8, 0, 0, 0x80, 0, 0];
    }
    async record(start) { await write(this.w, this.pkt(start ? 0x04 : 0x05)); }
  }

  const TYPES = {
    dji: { label: 'DJI Osmo Action / 360', cls: DJICam, opts: { filters: [{ services: [u16(0xFFF0)] }, { manufacturerData: [{ companyIdentifier: 0x08AA }] }], optionalServices: [u16(0xFFF0)] } },
    sony: { label: 'Sony (ZV-1, Alpha…)', cls: SonyCam, opts: { filters: [{ manufacturerData: [{ companyIdentifier: 0x012D }] }, { services: [SONY_SVC] }], optionalServices: [SONY_SVC] } },
    insta: { label: 'Insta360 X4 (thử nghiệm)', cls: InstaCam, opts: { filters: [{ namePrefix: 'X4' }, { namePrefix: 'Insta360' }, { services: [u16(0xBE80)] }], optionalServices: [u16(0xBE80)] } },
  };

  // Danh sách máy Bluetooth đang kết nối (chỉ sống trong tab Chrome này).
  const list = new Map();
  let changed = () => {};

  // Tìm cùng lúc mọi loại máy hỗ trợ; máy nào đang bật Bluetooth sẽ hiện trong danh sách.
  const ALL_SVCS = [u16(0xFFF0), SONY_SVC, u16(0xBE80)];
  const ALL_FILTERS = [...TYPES.dji.opts.filters, ...TYPES.sony.opts.filters, ...TYPES.insta.opts.filters,
    { namePrefix: 'Osmo' }, { namePrefix: 'DJI' }, { namePrefix: 'ZV-' }, { namePrefix: 'ILCE' }, { namePrefix: 'X3' }, { namePrefix: 'X5' }];

  // Nhận ra loại máy sau khi nối: thử dịch vụ Bluetooth riêng của từng hãng, rồi đến tên máy.
  async function detect(dev) {
    const server = await dev.gatt.connect();
    for (const [k, svc] of [['dji', u16(0xFFF0)], ['sony', SONY_SVC], ['insta', u16(0xBE80)]]) {
      try { await server.getPrimaryService(svc); return k; } catch {}
    }
    const n = (dev.name || '').toLowerCase();
    if (/osmo|action|dji/.test(n)) return 'dji';
    if (/^zv|ilce|dsc|sony/.test(n)) return 'sony';
    if (/^x[345]\b|insta/.test(n)) return 'insta';
    return null;
  }

  async function add(type, showAll) {
    if (!navigator.bluetooth) throw new Error('Trình duyệt này không có Bluetooth. Trên iPhone hãy dùng app Bluefy; trên Android dùng Chrome.');
    let dev;
    if (showAll) dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: ALL_SVCS });
    else {
      try { dev = await navigator.bluetooth.requestDevice({ filters: type ? TYPES[type].opts.filters : ALL_FILTERS, optionalServices: ALL_SVCS }); }
      catch (e) {
        // Một số trình duyệt (vd Bluefy) không hiểu bộ lọc theo hãng → hiện mọi thiết bị.
        if (e.name !== 'TypeError') throw e;
        dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: ALL_SVCS });
      }
    }
    return attach(dev, type || null, false);
  }

  async function attach(dev, type, silent) {
    const id = 'bt-' + dev.id;
    const old = list.get(id);
    if (old && old.online && old.state !== 'error') return;
    const item = old || { id, name: dev.name || 'Máy Bluetooth', type: type || '?', state: 'connecting', info: 'Đang nhận diện máy…', since: null, online: true, bt: true, log: '' };
    Object.assign(item, { state: 'connecting', online: true, log: silent ? 'Đang tự nối lại máy cũ…' : 'Đang kết nối…' });
    list.set(id, item); changed();
    const log = m => { item.log = m; console.log(`[${item.name}]`, m); changed(); };
    try {
      if (!type) type = await detect(dev);
      if (!type) throw new Error('Không nhận ra loại máy. App hỗ trợ: DJI Osmo Action 4/5 Pro/6, Osmo 360, Sony, Insta360.');
      const T = TYPES[type];
      item.type = type; item.name = dev.name || T.label; item.info = T.label;
      const cam = new T.cls(dev, log);
      item.cam = cam;
      cam.onState = s => {
        const rec = typeof s === 'boolean' ? s : null;
        if (rec === true && item.state !== 'recording') { item.state = 'recording'; item.since = item.since || Date.now(); }
        if (rec === false && item.state === 'recording') { item.state = 'idle'; item.since = null; }
        changed();
      };
      if (!item.listening) {
        item.listening = true;
        dev.addEventListener('gattserverdisconnected', () => { item.online = false; item.state = 'idle'; item.since = null; item.log = 'Mất kết nối Bluetooth – bấm "Nối lại".'; changed(); });
      }
      await cam.connect();
      item.state = 'idle'; item.online = true; item.info = cam.model || T.label; item.log = 'Sẵn sàng';
    } catch (e) {
      if (silent) { list.delete(id); changed(); return; } // máy cũ chưa bật thì bỏ qua, không báo lỗi
      item.state = 'error'; item.log = 'Lỗi kết nối: ' + e.message;
    }
    changed();
  }

  // Tự nối lại các máy đã từng cho phép (trình duyệt nào hỗ trợ thì dùng).
  async function restore() {
    if (!navigator.bluetooth || !navigator.bluetooth.getDevices) return 0;
    let devs = [];
    try { devs = await navigator.bluetooth.getDevices(); } catch { return 0; }
    devs.forEach(d => attach(d, null, true));
    return devs.length;
  }

  async function reconnect(id) {
    const item = list.get(id); if (!item) return;
    if (!item.cam) return; // chưa nhận diện xong
    item.state = 'connecting'; item.log = 'Đang kết nối lại…'; changed();
    try { await item.cam.connect(); item.online = true; item.state = 'idle'; item.log = 'Sẵn sàng'; }
    catch (e) { item.state = 'error'; item.log = 'Lỗi: ' + e.message; }
    changed();
  }

  function remove(id) { const it = list.get(id); try { it.cam.dev.gatt.disconnect(); } catch {} list.delete(id); changed(); }

  // Gửi lệnh quay/dừng; startAt = thời điểm hẹn (ms) để khớp với điện thoại.
  async function command(action, ids, startAt) {
    const wait = startAt ? Math.max(0, startAt - Date.now()) : 0;
    if (wait) await sleep(wait);
    await Promise.all(ids.map(async id => {
      const it = list.get(id); if (!it || !it.online) return;
      try {
        await it.cam.record(action === 'start');
        if (action === 'start') { it.state = 'recording'; it.since = Date.now(); } else { it.state = 'idle'; it.since = null; }
        it.log = action === 'start' ? 'Đang quay (file lưu trên thẻ nhớ máy)' : 'Đã dừng – file nằm trên thẻ nhớ máy';
      } catch (e) { it.log = 'Lệnh lỗi: ' + e.message; }
      changed();
    }));
  }

  window.BLE = { TYPES, list, add, restore, reconnect, remove, command, onChange: fn => { changed = fn; }, supported: !!navigator.bluetooth };
})();

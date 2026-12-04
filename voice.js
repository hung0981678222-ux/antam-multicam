// An Tâm MultiCam — điều khiển bằng giọng nói tiếng Việt (Web Speech API, miễn phí).
// Safari iPhone hay không báo "xong câu" → tự chốt câu khi im lặng ~0,8 giây.
(() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, on = false, onText = null, onceCb = null, onState = () => {}, onHear = () => {};
  let handled = new Set(), settle = null, restarts = 0;

  const NUM = { mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10 };
  function norm(s) {
    return ' ' + String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ').replace(/\b(goc|may|so|cam|camera)\s+(mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)\b/g, (_, a, n) => `${a} ${NUM[n]}`)
      .replace(/\s+/g, ' ').trim() + ' ';
  }
  const has = (t, w) => !!w.trim() && t.includes(' ' + w.trim() + ' ');

  // Câu chưa thành lệnh (vd mới nghe "máy ơi") thì chưa đánh dấu, để nghe tiếp phần sau của cùng câu.
  function deliver(i, text, final) {
    if (handled.has(i) || !text.trim()) return;
    if (onceCb) { handled.add(i); const cb = onceCb; onceCb = null; cb(text); if (!on) try { rec.stop(); } catch {} return; }
    const acted = onText ? onText(text, final) : false;
    if (acted || final) handled.add(i);
  }

  function loop() {
    if (!SR) return;
    try { rec && rec.abort(); } catch {}
    handled = new Set();
    const r = rec = new SR();
    r.lang = 'vi-VN';
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.onstart = () => { restarts = 0; onState(true); };
    r.onresult = e => {
      clearTimeout(settle);
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const text = e.results[i][0].transcript;
        onHear(text, e.results[i].isFinal);
        if (e.results[i].isFinal) deliver(i, text, true);
        else { const idx = i; settle = setTimeout(() => deliver(idx, text, false), 800); }
      }
    };
    r.onerror = e => {
      const why = {
        'not-allowed': 'Chưa cho phép micro / nhận giọng nói. iPhone: Cài đặt → Safari → Micro → Cho phép; và Cài đặt → Siri → bật "Đọc chính tả".',
        'service-not-allowed': 'Máy chưa bật nhận giọng nói. iPhone: Cài đặt → Chung → Bàn phím → bật "Đọc chính tả".',
        'network': 'Nhận giọng nói cần mạng (4G/Wi-Fi có internet).',
        'audio-capture': 'Không mở được micro (app khác đang dùng?).',
        'language-not-supported': 'Máy chưa hỗ trợ nhận tiếng Việt.',
      }[e.error];
      if (why) { on = false; onceCb = null; onState(false, why); }
    };
    // Trình duyệt tự ngắt sau một lúc → tự bật lại khi còn đang nghe.
    r.onend = () => {
      if (r !== rec) return;
      if (on || onceCb) {
        if (++restarts > 6) { on = false; onceCb = null; onState(false, 'Micro bị ngắt. Bấm 🎙 để nghe lại.'); return; }
        setTimeout(loop, 250);
      } else onState(false);
    };
    try { r.start(); } catch (e) { onState(false, 'Không bật được nhận giọng nói: ' + e.message); on = false; }
  }

  window.Voice = {
    supported: !!SR,
    norm, has,
    get on() { return on; },
    onState(fn) { onState = fn; },
    onHear(fn) { onHear = fn; },
    start(cb) { onText = cb; on = true; restarts = 0; loop(); },
    stop() { on = false; clearTimeout(settle); try { rec && rec.stop(); } catch {} onState(false); },
    once(cb) { onceCb = cb; if (!on) { restarts = 0; loop(); } },
  };
})();

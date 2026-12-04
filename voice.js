// An Tâm MultiCam — điều khiển bằng giọng nói tiếng Việt (Web Speech API, miễn phí).
(() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, on = false, onText = null, onceCb = null, onState = () => {};

  // Bỏ dấu, chữ thường, đổi số đọc thành chữ số: "Góc Hai" -> "goc 2".
  const NUM = { mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10 };
  function norm(s) {
    return ' ' + String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ').replace(/\b(goc|may|so|cam|camera)\s+(mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|muoi)\b/g, (_, a, n) => `${a} ${NUM[n]}`)
      .replace(/\s+/g, ' ').trim() + ' ';
  }
  const has = (t, w) => w.trim() && t.includes(' ' + w.trim() + ' ');

  function loop() {
    if (!SR) return;
    try { rec && rec.abort(); } catch {}
    rec = new SR();
    rec.lang = 'vi-VN';
    rec.continuous = true;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = e => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (!e.results[i].isFinal) continue;
        const text = e.results[i][0].transcript;
        if (onceCb) { const cb = onceCb; onceCb = null; cb(text); if (!on) try { rec.stop(); } catch {} }
        else if (onText) onText(text);
      }
    };
    rec.onerror = e => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { on = false; onceCb = null; onState(false, 'Chưa cho phép micro / nhận giọng nói'); }
    };
    // Trình duyệt tự ngắt sau một lúc im lặng → tự bật lại khi còn đang nghe.
    rec.onend = () => { if (on || onceCb) setTimeout(loop, 200); };
    try { rec.start(); } catch {}
  }

  window.Voice = {
    supported: !!SR,
    norm, has,
    get on() { return on; },
    onState(fn) { onState = fn; },
    start(cb) { onText = cb; on = true; loop(); onState(true); },
    stop() { on = false; try { rec && rec.stop(); } catch {} onState(false); },
    // Nghe một câu duy nhất (dùng để đặt tên gọi cho từng máy).
    once(cb) { onceCb = cb; if (!on) loop(); },
  };
})();

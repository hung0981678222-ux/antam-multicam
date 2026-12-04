// An Tâm MultiCam — điều khiển bằng giọng nói tiếng Việt (Web Speech API, miễn phí).
// iPhone: chế độ "nghe liên tục" của Safari hay hỏng → nghe từng câu rồi tự bật lại;
// tự chốt câu khi im lặng ~0,8 giây; xin quyền micro trước.
(() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const MAC = !IOS && /Macintosh/.test(navigator.userAgent);
  const CHROME = /Chrome\//.test(navigator.userAgent) && !/Edg\//.test(navigator.userAgent);
  const STANDALONE = window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  let rec = null, on = false, onText = null, onceCb = null;
  let onState = () => {}, onHear = () => {}, onInfo = () => {};
  let handled = new Set(), settle = null, fails = 0, gotAudio = false;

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

  function fail(msg) { on = false; onceCb = null; try { rec && rec.abort(); } catch {} onState(false, msg); }

  function loop() {
    if (!SR) return;
    try { rec && rec.abort(); } catch {}
    handled = new Set();
    const r = rec = new SR();
    r.lang = 'vi-VN';
    r.continuous = !IOS;
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.onstart = () => { onState(true); if (!gotAudio) onInfo('Đang bật micro…'); };
    r.onaudiostart = () => { gotAudio = true; fails = 0; onInfo('🎙 Micro đã bật – hãy nói'); };
    r.onspeechstart = () => onInfo('👂 Đang nghe giọng…');
    r.onresult = e => {
      fails = 0;
      clearTimeout(settle);
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const text = e.results[i][0].transcript;
        onHear(text, e.results[i].isFinal);
        if (e.results[i].isFinal) deliver(i, text, true);
        else { const idx = i; settle = setTimeout(() => deliver(idx, text, false), 800); }
      }
    };
    r.onerror = e => {
      if (e.error === 'no-speech' || e.error === 'aborted') return; // im lặng → tự nghe lại
      const why = {
        'not-allowed': MAC
          ? `Chưa cho phép micro. Bấm biểu tượng 🔒/micro bên trái thanh địa chỉ → Micro: Cho phép. Và: Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Micro → bật ${CHROME ? 'Google Chrome' : 'Safari'}${CHROME ? '' : '; mục Nhận dạng lời nói → bật Safari'}. Rồi tải lại trang.`
          : 'Chưa cho phép micro / nhận giọng nói. iPhone: Cài đặt → Safari → Micro → Cho phép; Cài đặt → Quyền riêng tư → Nhận dạng giọng nói → bật Safari.',
        'service-not-allowed': MAC
          ? 'Mac chưa bật nhận giọng nói. Cài đặt hệ thống → Bàn phím → Đọc chính tả: Bật (Safari cần mục này). Hoặc dùng Google Chrome.'
          : STANDALONE
          ? 'Mở app từ màn hình chính thì iPhone chặn nhận giọng nói. Hãy mở link quản trị bằng Safari (tab thường).'
          : 'Máy chưa bật nhận giọng nói. iPhone: Cài đặt → Chung → Bàn phím → bật "Đọc chính tả", và bật Siri.',
        'network': 'Nhận giọng nói cần mạng (4G/Wi-Fi có internet).',
        'audio-capture': 'Không mở được micro (app khác đang dùng micro?).',
        'language-not-supported': 'Máy chưa hỗ trợ nhận tiếng Việt. Cài đặt → Chung → Bàn phím → thêm bàn phím Tiếng Việt.',
      }[e.error];
      fail((why || 'Lỗi nhận giọng nói') + ` [${e.error}]`);
      if (e.error === 'not-allowed') askMic(); // hiện hộp hỏi quyền micro, lần bấm 🎙 sau sẽ chạy
    };
    // Hết câu / trình duyệt tự ngắt → bật lại khi còn đang nghe.
    r.onend = () => {
      if (r !== rec) return;
      clearTimeout(settle);
      if (!(on || onceCb)) return onState(false);
      if (!gotAudio && ++fails > 3) {
        return fail(STANDALONE
          ? 'Micro không bật được khi mở app từ màn hình chính. Hãy mở link quản trị bằng Safari (tab thường).'
          : MAC ? 'Micro không bật được. Kiểm tra: Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Micro → bật trình duyệt; và cho phép micro ở thanh địa chỉ.'
          : 'Micro không bật được. Kiểm tra: Cài đặt → Safari → Micro → Cho phép; bật "Đọc chính tả"; tắt chế độ Nguồn điện thấp.');
      }
      setTimeout(loop, IOS ? 150 : 250);
    };
    try { r.start(); } catch (e) { fail('Không bật được nhận giọng nói: ' + e.message); }
  }

  // Hỏi quyền micro trước (Safari đôi khi không tự hỏi khi chỉ dùng nhận giọng nói).
  async function askMic() {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach(t => t.stop());
      return true;
    } catch (e) {
      fail('Micro bị chặn: ' + (e.name !== 'NotAllowedError' ? e.message : MAC
        ? `bấm biểu tượng bên trái thanh địa chỉ → Micro: Cho phép; và Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Micro → bật ${CHROME ? 'Google Chrome' : 'Safari'}. Rồi tải lại trang.`
        : 'vào Cài đặt → Safari → Micro → Cho phép, rồi tải lại trang.'));
      return false;
    }
  }

  window.Voice = {
    supported: !!SR, ios: IOS, standalone: STANDALONE,
    norm, has,
    get on() { return on; },
    onState(fn) { onState = fn; },
    onHear(fn) { onHear = fn; },
    onInfo(fn) { onInfo = fn; },
    // Bật nghe ngay trong lúc bấm nút (iPhone đòi vậy); bị chặn quyền thì mới hỏi quyền micro riêng.
    start(cb) {
      onText = cb; on = true; fails = 0; gotAudio = false;
      onState(true); onInfo('Đang bật micro…');
      loop();
    },
    askMic,
    stop() { on = false; clearTimeout(settle); try { rec && rec.stop(); } catch {} onState(false); },
    // Nghe 1 câu để đặt tên gọi; quá 8 giây không nghe được thì huỷ (để không nuốt mất lệnh quay/dừng).
    once(cb, ms = 8000) {
      onceCb = cb; if (!on) { fails = 0; gotAudio = false; loop(); }
      setTimeout(() => { if (onceCb === cb) { onceCb = null; if (!on) try { rec.stop(); } catch {} cb(null); } }, ms);
    },
  };
})();

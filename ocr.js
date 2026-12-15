/* 은행 앱 거래내역 캡처 → 거래 목록
 * 브라우저 안에서 Tesseract.js(한국어)로 글자를 읽고, 줄 단위로 해석합니다.
 * 이미지는 서버로 올라가지 않습니다.
 *
 * 인식하는 형태 (토스뱅크 등):
 *   12월 15일                      ← 날짜 줄
 *   GS25 청진본점      -48,000원    ← 내용 + 금액
 *   07:47:57 · 체크카드  295,716원   ← 시간 · 수단 + 잔액
 * 금액의 +/- 기호가 안 읽히면 글자 색(파란색 = 입금)으로 판단합니다.
 */
window.OCR = (() => {
  let workerPromise = null;
  let progressCb = null;

  function getWorker() {
    if (!workerPromise) {
      workerPromise = Tesseract.createWorker('kor+eng', 1, {
        logger: (m) => {
          if (!progressCb) return;
          if (m.status === 'recognizing text') progressCb(0.3 + m.progress * 0.7, '글자 읽는 중…');
          else if (/load|initializ/.test(m.status)) progressCb((m.progress || 0) * 0.3, '처음 한 번은 한국어 데이터를 받는 중…');
        },
      }).then(async (w) => {
        await w.setParameters({ preserve_interword_spaces: '1' });
        return w;
      });
      workerPromise.catch(() => (workerPromise = null));
    }
    return workerPromise;
  }

  async function loadCanvas(file) {
    const bmp = await createImageBitmap(file);
    // 너무 작으면 키우고(인식률↑), 너무 크면 줄임(속도↑)
    const scale = bmp.width < 1000 ? 1000 / bmp.width : bmp.width > 1600 ? 1600 / bmp.width : 1;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    return c;
  }

  // 인식용 흑백 이미지 (원본은 색 판별용으로 따로 둠)
  function toGray(src) {
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(src, 0, 0);
    const img = ctx.getImageData(0, 0, c.width, c.height);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      // 파란 글자도 진하게 나오도록 최소 채널 기준
      let v = Math.min(d[i], d[i + 1], d[i + 2]) * 0.5 + (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) * 0.5;
      v = v > 200 ? 255 : v < 120 ? 0 : (v - 120) * (255 / 80);
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  // 영역 안 글자 색: 'blue' | 'red' | 'dark'
  function inkColor(canvas, box) {
    const w = box.x1 - box.x0, h = box.y1 - box.y0;
    if (w <= 0 || h <= 0) return 'dark';
    const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(box.x0, box.y0, w, h).data;
    let blue = 0, red = 0, dark = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      if (b > 150 && b - r > 70 && b - g > 30) blue++;
      else if (r > 170 && r - g > 80 && r - b > 60) red++;
      else if (r < 120 && g < 120 && b < 140) dark++;
    }
    if (blue > dark && blue > red && blue > 20) return 'blue';
    if (red > dark && red > 20) return 'red';
    return 'dark';
  }

  function guessCategory(title = '', type = 'expense') {
    const t = title.replace(/\s/g, '');
    if (type === 'income') return /용돈/.test(t) ? '용돈' : '이체';
    if (/GS25|지에스|CU|씨유|세븐일레븐|7-?ELEVEN|이마트24|미니스톱|편의점/i.test(t)) return '편의점';
    if (/스타벅스|커피|카페|투썸|이디야|메가|컴포즈|빽다방|폴바셋|할리스|공차|베이커리|파리바게뜨|뚜레쥬르/i.test(t)) return '카페';
    if (/택시|카카오T|버스|지하철|코레일|티머니|주유|SRT|교통|주차/i.test(t)) return '교통';
    if (/쿠팡이츠|배달의민족|배민|요기요|식당|김밥|치킨|버거|맥도날드|롯데리아|피자|분식|국밥|떡볶이|초밥|마라|밥|푸드/i.test(t)) return '식비';
    if (/쿠팡|11번가|무신사|다이소|올리브영|G마켓|옥션|SSG|마켓|백화점|아울렛/i.test(t)) return '쇼핑';
    if (/증권|주식|키움|미래에셋|토스증권|ETF/i.test(t)) return '주식';
    if (/CGV|메가박스|롯데시네마|넷플릭스|유튜브|게임|PC방|노래|스팀|티빙|웨이브/i.test(t)) return '여가';
    if (/약국|병원|의원|통신|SKT|KT|LG|관리비|세탁/i.test(t)) return '생활';
    return '기타';
  }

  // ---------- 해석 ----------
  const AMOUNT_RE = /([+\-−–—~=_]?)\s*(\d{1,3}(?:\s?[,.]\s?\d{3})+|\d{3,})\s*(?:원|윈|웬|월|원\.|$)/g;
  const TIME_RE = /^(\d{1,2})\s*[:;.]\s*(\d{2})(?:\s*[:;.]\s*(\d{2}))?/;
  const DATE_RE = /(\d{1,2})\s*월\s*(\d{1,2})\s*일/;

  function toNum(s) {
    return Number(s.replace(/[^\d]/g, ''));
  }
  function inferYear(month) {
    const now = new Date();
    return month > now.getMonth() + 1 ? now.getFullYear() - 1 : now.getFullYear();
  }
  const pad = (n) => String(n).padStart(2, '0');
  function dateStr(y, m, d) {
    return `${y}-${pad(m)}-${pad(d)}`;
  }

  // 자주 틀리는 상호 보정 (굵은 영문 'GS'가 숫자로 읽히는 경우 등)
  function fixTitle(s) {
    let t = s.replace(/[\s·•|]+$/, '').trim();
    t = t.replace(/(^|[\s(])[([]?[G6C5(][S5$]\s?25(?=[\s)]|$)/g, (m, pre) => pre + 'GS25');
    t = t.replace(/(^|\s)(?:C|c)\s?[Uu](?=\s|$)/g, '$1CU');
    // 짝 없는 괄호 정리
    if ((t.match(/\(/g) || []).length > (t.match(/\)/g) || []).length) t = t.replace(/^\(/, '');
    return t.trim();
  }

  // 줄 텍스트에서 마지막(오른쪽) 금액을 찾음
  function lastAmount(text) {
    let m, last = null;
    AMOUNT_RE.lastIndex = 0;
    while ((m = AMOUNT_RE.exec(text))) last = { sign: m[1], value: toNum(m[2]), index: m.index, raw: m[0] };
    return last;
  }

  function parseLines(lines, colorCanvas) {
    const items = [];
    let curDate = null;
    let last = null;
    const today = new Date();

    for (const line of lines) {
      const text = line.text.replace(/\s+/g, ' ').trim();
      if (!text) continue;

      // 날짜 줄
      const dm = text.match(DATE_RE);
      if (dm && !/원/.test(text)) {
        const mo = +dm[1], d = +dm[2];
        if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) curDate = dateStr(inferYear(mo), mo, d);
        continue;
      }
      if (/^오늘/.test(text)) { curDate = dateStr(today.getFullYear(), today.getMonth() + 1, today.getDate()); continue; }
      if (/^어제/.test(text)) {
        const y = new Date(today); y.setDate(y.getDate() - 1);
        curDate = dateStr(y.getFullYear(), y.getMonth() + 1, y.getDate());
        continue;
      }

      // 시간 · 수단 · 잔액 줄 → 직전 거래에 붙임
      const tm = text.match(TIME_RE);
      if (tm) {
        if (last && !last.time) {
          const h = +tm[1], mi = +tm[2], s = tm[3] ? +tm[3] : 0;
          if (h < 24 && mi < 60 && s < 60) last.time = `${pad(h)}:${pad(mi)}:${pad(s)}`;
          const amt = lastAmount(text);
          const rest = text.slice(tm[0].length, amt ? amt.index : undefined);
          const method = rest
            .replace(/\s*\d[\d,./\s]*[원윈웬]?.*$/, '') // 잘못 읽힌 잔액 조각 제거
            .replace(/^[\s·•ㆍ‧∙.,:;\-]+/, '')
            .replace(/[\s·•ㆍ‧∙]+$/, '')
            .trim();
          if (method) last.method = method;
          if (amt) last.balance = amt.value;
        }
        continue;
      }

      // 내용 + 금액 줄
      const amt = lastAmount(text);
      if (!amt || !curDate) continue;
      let title = fixTitle(text.slice(0, amt.index));
      if (!title || /^(잔액|입금|출금|합계|총|전체|3개월)/.test(title)) continue;

      let type;
      if (amt.sign === '+') type = 'income';
      else if (amt.sign && amt.sign !== '~' && amt.sign !== '=' && amt.sign !== '_') type = 'expense';
      // 기호가 애매하면 금액 부분 글자색으로
      const color = colorCanvas && line.bbox
        ? inkColor(colorCanvas, {
            x0: Math.round(line.bbox.x0 + (line.bbox.x1 - line.bbox.x0) * 0.55),
            y0: line.bbox.y0, x1: line.bbox.x1, y1: line.bbox.y1,
          })
        : 'dark';
      if (color === 'blue') type = 'income';
      if (!type) type = 'expense';

      last = {
        date: curDate,
        time: '',
        title,
        amount: amt.value,
        type,
        method: '',
        category: guessCategory(title, type),
      };
      items.push(last);
    }

    // 잔액으로 금액 검증: 위(최신) 거래의 잔액 = 아래 거래 잔액 ± 위 거래 금액
    for (let i = 0; i < items.length - 1; i++) {
      const a = items[i], b = items[i + 1];
      if (a.balance == null || b.balance == null) continue;
      const diff = a.balance - b.balance;
      if (Math.abs(diff) === a.amount) {
        a.type = diff > 0 ? 'income' : 'expense';
        a.verified = true;
      } else if (diff !== 0 && Math.abs(diff) !== a.amount) {
        // 금액이 잘못 읽혔을 가능성 → 잔액 차이로 보정 제안
        a.warn = `잔액 차이로는 ${Math.abs(diff).toLocaleString('ko-KR')}원이에요. 금액을 확인해 주세요`;
      }
    }
    for (const it of items) {
      it.category = guessCategory(it.title, it.type);
      if (!it.time) it.warn = it.warn || '시간을 못 읽었어요';
    }
    return items;
  }

  async function readScreenshot(file, onProgress) {
    progressCb = onProgress;
    try {
      onProgress?.(0, '사진 준비 중…');
      const color = await loadCanvas(file);
      const gray = toGray(color);
      const worker = await getWorker();
      const { data } = await worker.recognize(gray);
      let lines = data.lines;
      if (!lines && data.blocks) {
        lines = data.blocks.flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
      }
      lines = (lines || []).slice().sort((a, b) => a.bbox.y0 - b.bbox.y0);
      onProgress?.(1, '해석 중…');
      return { items: parseLines(lines, color), rawText: data.text || '' };
    } finally {
      progressCb = null;
    }
  }

  return { readScreenshot, parseLines, guessCategory };
})();

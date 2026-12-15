import * as store from './store.js?v=20261215215216';

/* 용돈 기록 — 화면 로직 */
const $ = (s) => document.querySelector(s);
const won = (n) => (n < 0 ? '-' : '') + Math.abs(n).toLocaleString('ko-KR') + '원';
const pad = (n) => String(n).padStart(2, '0');
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const EXPENSE_CATS = ['편의점', '식비', '카페', '술', '담배', '교통', '쇼핑', '생활', '여가', '주식', '기타'];
const INCOME_CATS = ['용돈', '이체', '기타수입'];
const CAT_ICON = { 편의점: '🏪', 식비: '🍚', 카페: '☕', 교통: '🚌', 쇼핑: '🛍️', 생활: '🧺', 여가: '🎮', 주식: '📈', 술: '🍺', 담배: '🚬', 기타: '💳', 용돈: '💰', 이체: '🔁', 기타수입: '➕' };

const state = {
  db: null,
  memberId: null, // 보고 있는 사람 (로그인하면 본인)
  month: todayStr().slice(0, 7), // YYYY-MM
  editing: null,
  txType: 'expense',
  ocrItems: [],
};

// ---------- 데이터 ----------
async function reload() {
  state.db = await store.getData();
  render();
}
store.onChange((db) => {
  state.db = db;
  render();
});
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), 2200);
}

// ---------- 렌더 ----------
function member() {
  return state.db.members.find((m) => m.id === state.memberId);
}
function monthTxs() {
  return state.db.transactions
    .filter((t) => t.memberId === state.memberId && t.date.startsWith(state.month))
    .sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
}

function render() {
  if (!state.db) return;
  const m = member();
  // 참여자 탭
  $('#members').innerHTML = state.db.members
    .map((x) => `<button role="tab" data-id="${x.id}" aria-selected="${x.id === state.memberId}">${esc(x.name)}</button>`)
    .join('');

  const [y, mo] = state.month.split('-').map(Number);
  $('#monthLabel').textContent = `${y}년 ${mo}월`;

  // 본인: 내 내역으로 바로 계산 / 다른 사람: 그 사람이 저장한 월별 요약만 봄
  const mine = state.memberId === state.db.me;
  const months = mine
    ? store.buildSummary(state.db.transactions)
    : state.db.summaries[state.memberId]?.months || {};
  const cur = months[state.month] || { income: 0, expense: 0, cats: {} };
  const extra = cur.income;
  const spent = cur.expense;
  // 남은 용돈은 누적: 보고 있는 달 이전의 모든 달에서 넘어온 돈 + 이번 달
  const carry = Object.entries(months)
    .filter(([k]) => k < state.month)
    .reduce((s, [, v]) => s + v.income - v.expense, 0);
  const totalIn = carry + extra;
  const remain = totalIn - spent;

  $('#remain').textContent = won(remain);
  $('#remain').classList.toggle('minus', remain < 0);
  $('#carryOver').textContent = won(carry);
  $('#incomeTotal').textContent = won(extra);
  $('#expenseTotal').textContent = won(spent);
  const pct = totalIn > 0 ? Math.min(100, (spent / totalIn) * 100) : spent > 0 ? 100 : 0;
  $('#barFill').style.width = pct + '%';
  $('#barFill').classList.toggle('over', remain < 0);

  // 분류별
  const cats = Object.entries(cur.cats || {}).sort((a, b) => b[1] - a[1]);
  $('#catCard').hidden = cats.length === 0;
  $('#categories').innerHTML = cats
    .map(
      ([c, v]) => `<div class="cat"><span>${CAT_ICON[c] || '💳'} ${esc(c)}</span>
        <div class="track"><div style="width:${(v / cats[0][1]) * 100}%"></div></div><b>${won(v)}</b></div>`
    )
    .join('');

  // 입력 버튼·내역은 본인 화면에서만
  $('.actions').hidden = !mine;
  $('.list-card').hidden = !mine;
  if (!mine) return;
  const txs = monthTxs();
  if (!txs.length) {
    $('#txList').innerHTML = `<div class="empty">이번 달 기록이 없어요.<br/>캡처를 올리거나 직접 입력해 보세요.</div>`;
    return;
  }
  let html = '';
  let lastDate = '';
  for (const t of txs) {
    if (t.date !== lastDate) {
      lastDate = t.date;
      const d = new Date(t.date + 'T00:00:00');
      html += `<div class="day">${d.getMonth() + 1}월 ${d.getDate()}일 ${'일월화수목금토'[d.getDay()]}요일</div>`;
    }
    const plus = t.type === 'income';
    const meta = [t.time ? t.time.slice(0, 5) : '', t.category, t.method, t.memo].filter(Boolean).map(esc).join(' · ');
    html += `<button class="tx" data-id="${t.id}">
      <div class="ico">${CAT_ICON[t.category] || (plus ? '💰' : '💳')}</div>
      <div class="mid"><div class="name">${esc(t.title || (plus ? '받은 돈' : '지출'))}</div><div class="meta">${meta}</div></div>
      <div class="amt ${plus ? 'plus' : ''}">${plus ? '+' : '-'}${won(t.amount)}</div>
    </button>`;
  }
  $('#txList').innerHTML = html;
}

// ---------- 이벤트: 탭/월 ----------
$('#members').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-id]');
  if (!b) return;
  state.memberId = b.dataset.id;
  render();
});
function shiftMonth(delta) {
  const [y, m] = state.month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  state.month = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  render();
}
$('#prevMonth').onclick = () => shiftMonth(-1);
$('#nextMonth').onclick = () => shiftMonth(1);

// 시트 닫기 버튼 / 배경 클릭
document.querySelectorAll('dialog').forEach((dlg) => {
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.closest('[data-close]')) dlg.close();
  });
});

// ---------- 입력/수정 시트 ----------
function fillCategories(type, selected) {
  const cats = type === 'income' ? INCOME_CATS : EXPENSE_CATS;
  $('#fCategory').innerHTML = cats.map((c) => `<option ${c === selected ? 'selected' : ''}>${c}</option>`).join('');
}
function setTxType(type) {
  state.txType = type;
  document.querySelectorAll('#typeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.type === type));
  $('#fTitleLabel').textContent = '항목';
  $('#fTitle').placeholder = type === 'income' ? '예: 엄마, 추가 용돈' : '예: GS25';
  fillCategories(type, type === 'income' ? '용돈' : $('#fCategory').value);
}
$('#typeSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) setTxType(b.dataset.type);
});
$('#fAmount').addEventListener('input', (e) => {
  const n = e.target.value.replace(/[^\d]/g, '');
  e.target.value = n ? Number(n).toLocaleString('ko-KR') : '';
});

function openTx(type, tx = null) {
  state.editing = tx;
  $('#txSheetTitle').textContent = tx ? '내역 수정' : type === 'income' ? '받은 돈 입력' : '지출 입력';
  setTxType(tx ? tx.type : type);
  $('#fAmount').value = tx ? tx.amount.toLocaleString('ko-KR') : '';
  $('#fTitle').value = tx?.title || '';
  // 보고 있는 달이 이번 달이 아니면 그 달 1일을 기본값으로
  const today = todayStr();
  $('#fDate').value = tx?.date || (today.startsWith(state.month) ? today : state.month + '-01');
  $('#fTime').value = tx?.time || '';
  fillCategories(state.txType, tx?.category || (state.txType === 'income' ? '용돈' : '기타'));
  $('#fMemo').value = tx?.memo || '';
  $('#deleteTx').hidden = !tx;
  $('#txSheet').showModal();
  if (!tx) setTimeout(() => $('#fAmount').focus(), 50);
}
$('#addExpense').onclick = () => openTx('expense');
$('#addIncome').onclick = () => openTx('income');
$('#txList').addEventListener('click', (e) => {
  const b = e.target.closest('.tx');
  if (b) openTx(null, state.db.transactions.find((t) => t.id === b.dataset.id));
});

$('#txForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = {
    memberId: state.editing?.memberId || state.memberId,
    type: state.txType,
    amount: Number($('#fAmount').value.replace(/[^\d]/g, '')),
    title: $('#fTitle').value.trim(),
    date: $('#fDate').value,
    time: $('#fTime').value,
    category: $('#fCategory').value,
    memo: $('#fMemo').value.trim(),
  };
  try {
    if (state.editing) await store.updateTransaction(state.editing.id, body);
    else await store.addTransactions([{ ...body, source: 'manual' }]);
    $('#txSheet').close();
    state.month = body.date.slice(0, 7);
    await reload();
    toast('저장했어요');
  } catch (err) {
    toast(err.message);
  }
});
$('#deleteTx').onclick = async () => {
  if (!state.editing || !confirm('이 내역을 삭제할까요?')) return;
  try {
    await store.deleteTransaction(state.editing.id);
    $('#txSheet').close();
    await reload();
    toast('삭제했어요');
  } catch (err) {
    toast(err.message);
  }
};

// ---------- 캡처 읽기 ----------
$('#fileInput').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  const sheet = $('#ocrSheet');
  if (!sheet.open) {
    state.ocrItems = [];
    renderOcr();
    sheet.showModal();
  }
  const status = $('#ocrStatus');
  for (let i = 0; i < files.length; i++) {
    const label = files.length > 1 ? `사진 ${i + 1}/${files.length} ` : '';
    status.innerHTML = `${label}<span id="ocrMsg">글자 읽는 중…</span><div class="progress"><div id="ocrBar"></div></div>`;
    try {
      const result = await OCR.readScreenshot(files[i], (p, msg) => {
        const bar = document.getElementById('ocrBar');
        if (bar) bar.style.width = Math.round(p * 100) + '%';
        if (msg) document.getElementById('ocrMsg').textContent = msg;
      });
      addOcrItems(result.items, result.rawText);
    } catch (err) {
      console.error(err);
      toast('읽기 실패: ' + err.message);
    }
  }
  const n = state.ocrItems.length;
  status.textContent = n
    ? `${n}건을 찾았어요. 틀린 곳은 고친 뒤 저장하세요. (이미 있는 내역은 체크 해제됨)`
    : '내역을 찾지 못했어요. 은행 앱 거래내역 화면을 캡처해 주세요.';
  renderOcr();
});

function txKey(t) {
  return [t.memberId, t.date, t.time ? t.time.slice(0, 5) : t.title, t.type, t.amount].join('|');
}
function addOcrItems(items, rawText) {
  const existing = new Set(state.db.transactions.map(txKey));
  const pending = new Set(state.ocrItems.map((it) => txKey({ ...it, memberId: state.memberId })));
  for (const it of items) {
    const key = txKey({ ...it, memberId: state.memberId });
    if (pending.has(key)) continue; // 겹치는 캡처에서 같은 줄
    pending.add(key);
    const dup = existing.has(key);
    state.ocrItems.push({ ...it, checked: !dup && !!it.amount, dup });
  }
  state.ocrRaw = (state.ocrRaw || '') + '\n' + rawText;
}

function renderOcr() {
  const list = $('#ocrList');
  if (!state.ocrItems.length) {
    list.innerHTML = state.ocrRaw
      ? `<details class="raw"><summary>읽은 글자 보기</summary><pre>${esc(state.ocrRaw)}</pre></details>`
      : '';
    $('#ocrSave').disabled = true;
    return;
  }
  list.innerHTML = state.ocrItems
    .map((it, i) => {
      const cats = it.type === 'income' ? INCOME_CATS : EXPENSE_CATS;
      const flags = [];
      if (it.dup) flags.push('이미 저장된 내역 같아요');
      if (it.warn) flags.push(it.warn);
      return `<div class="ocr-item ${it.dup ? 'dup' : ''}" data-i="${i}">
        <input type="checkbox" data-k="checked" ${it.checked ? 'checked' : ''} />
        <div class="grid">
          <input class="wide" data-k="title" value="${esc(it.title)}" placeholder="항목" />
          <input data-k="amount" inputmode="numeric" value="${it.amount ? it.amount.toLocaleString('ko-KR') : ''}" placeholder="금액" />
          <button type="button" class="type-btn ${it.type}" data-k="type">${it.type === 'income' ? '+ 받은 돈' : '- 쓴 돈'}</button>
          <input type="date" data-k="date" value="${it.date}" />
          <input type="time" data-k="time" step="1" value="${it.time || ''}" />
          <select class="wide" data-k="category">${cats.map((c) => `<option ${c === it.category ? 'selected' : ''}>${c}</option>`).join('')}</select>
          ${flags.length ? `<div class="flag">⚠️ ${esc(flags.join(' · '))}</div>` : ''}
        </div>
      </div>`;
    })
    .join('');
  updateOcrSave();
}
function updateOcrSave() {
  const n = state.ocrItems.filter((it) => it.checked).length;
  $('#ocrSave').disabled = n === 0;
  $('#ocrSave').textContent = n ? `${n}건 저장` : '저장';
}
$('#ocrList').addEventListener('input', (e) => {
  const row = e.target.closest('.ocr-item');
  if (!row) return;
  const it = state.ocrItems[row.dataset.i];
  const k = e.target.dataset.k;
  if (k === 'checked') it.checked = e.target.checked;
  else if (k === 'amount') {
    const n = e.target.value.replace(/[^\d]/g, '');
    it.amount = Number(n) || 0;
    e.target.value = n ? Number(n).toLocaleString('ko-KR') : '';
  } else if (k) it[k] = e.target.value;
  updateOcrSave();
});
$('#ocrList').addEventListener('click', (e) => {
  const b = e.target.closest('.type-btn');
  if (!b) return;
  const it = state.ocrItems[b.closest('.ocr-item').dataset.i];
  it.type = it.type === 'income' ? 'expense' : 'income';
  it.category = OCR.guessCategory(it.title, it.type);
  renderOcr();
});
$('#ocrSave').onclick = async () => {
  const picked = state.ocrItems.filter((it) => it.checked);
  if (picked.some((it) => !it.amount || !it.date)) return toast('금액과 날짜를 확인해 주세요');
  try {
    await store.addTransactions(
      picked.map((it) => ({
        memberId: state.memberId,
        type: it.type,
        amount: it.amount,
        title: it.title,
        date: it.date,
        time: it.time,
        method: it.method,
        category: it.category,
        source: 'ocr',
      }))
    );
    $('#ocrSheet').close();
    state.ocrItems = [];
    state.ocrRaw = '';
    const months = picked.map((it) => it.date.slice(0, 7)).sort();
    state.month = months[months.length - 1];
    await reload();
    toast(`${picked.length}건 저장했어요`);
  } catch (err) {
    toast(err.message);
  }
};
$('#ocrSheet').addEventListener('close', () => {
  state.ocrItems = [];
  state.ocrRaw = '';
});

// ---------- 설정 ----------
$('#openSettings').onclick = () => {
  const m = state.db.members.find((x) => x.id === state.db.me);
  $('#settingsBody').innerHTML = `<div class="setting-member" data-id="${m.id}">
      <label class="field"><span>내 이름</span><input data-k="name" value="${esc(m.name)}" /></label>
      <p class="field signed-as">${esc(state.email || '')} 로 로그인됨</p>
    </div>`;
  $('#settingsSheet').showModal();
};
$('#saveSettings').onclick = async () => {
  try {
    const row = document.querySelector('.setting-member');
    await store.updateMember(row.dataset.id, { name: row.querySelector('[data-k=name]').value });
    $('#settingsSheet').close();
    toast('설정을 저장했어요');
  } catch (err) {
    toast(err.message);
  }
};
$('#logout').onclick = async () => {
  if (!confirm('로그아웃할까요?')) return;
  $('#settingsSheet').close();
  await store.logOut();
};

// ---------- 로그인 / 시작 ----------
$('#loginBtn').onclick = async () => {
  $('#loginErr').textContent = '';
  try {
    await store.signIn();
    // 로그인은 됐는데 화면이 안 바뀌는 경우 대비: 잠시 후 새로고침
    setTimeout(() => {
      if ($('#app').hidden && store.isSignedIn()) location.reload();
    }, 2000);
  } catch (err) {
    console.error(err);
    $('#loginErr').textContent = '로그인하지 못했어요: ' + (err.code || err.message);
  }
};
store.onAuth(async (a) => {
  $('#boot').hidden = true;
  if (a.state === 'error') {
    $('#loginErr').textContent = '로그인하지 못했어요: ' + (a.error?.code || a.error?.message || '');
    return;
  }
  if (a.state !== 'signedIn') {
    state.db = null;
    $('#app').hidden = true;
    $('#login').hidden = false;
    $('#loginErr').textContent =
      a.state === 'denied' ? `${a.email} 계정은 등록되지 않았어요. 등록된 구글 계정으로 로그인해 주세요.` : '';
    return;
  }
  state.email = a.email;
  state.memberId = a.memberId;
  $('#login').hidden = true;
  $('#app').hidden = false;
  try {
    await reload();
  } catch (err) {
    toast('불러오지 못했어요: ' + err.message);
  }
});

$('#exportData').onclick = () => {
  const blob = new Blob([JSON.stringify(state.db, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `용돈-백업-${todayStr()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
};

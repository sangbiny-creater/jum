// 데이터 저장소 + 로그인 — Firebase (프로젝트 brown-crab-jum)
// 공개돼도 괜찮은 값이에요. 누가 무엇을 읽고 쓸지는 firestore.rules 가 정함.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getAuth,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  initializeFirestore,
  persistentLocalCache,
  collection,
  doc,
  query,
  where,
  onSnapshot,
  writeBatch,
  setDoc,
  updateDoc,
  deleteDoc,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyADK9BwKnbV3KDmhBtb_6872zL6jXsWdHQ',
  // 실제 사이트에서는 로그인 처리도 같은 주소에서 (public/__/auth/ 에 도우미 파일을 둠)
  //  → 아이폰 홈 화면 앱처럼 다른 도메인 저장소를 못 쓰는 곳에서도 로그인이 됨
  authDomain: location.hostname === 'jum.brown-crab.com' ? 'jum.brown-crab.com' : 'brown-crab-jum.firebaseapp.com',
  projectId: 'brown-crab-jum',
  storageBucket: 'brown-crab-jum.firebasestorage.app',
  messagingSenderId: '307831812237',
  appId: '1:307831812237:web:9d81f35ce85a4adb09f2c4',
};

// 로그인할 수 있는 계정 (firestore.rules 의 목록과 같아야 함)
export const MEMBERS = [
  { id: 'sangbin', name: '최상빈', email: 'sangbiny@gmail.com' },
  { id: 'jumi', name: '정주미', email: 'claudia.jeong64@gmail.com' },
];

const app = initializeApp(FIREBASE_CONFIG);
const auth = getAuth(app);
const fs = initializeFirestore(app, { localCache: persistentLocalCache() });

// ---------- 로그인 ----------
let me = null; // 로그인한 참여자 id
const authListeners = new Set();
export function onAuth(fn) {
  authListeners.add(fn);
}
export function currentMemberId() {
  return me;
}

let redirectError = null;
getRedirectResult(auth).catch((e) => {
  console.warn(e);
  redirectError = e;
  authListeners.forEach((fn) => fn({ state: 'error', error: e }));
});
export function lastRedirectError() {
  return redirectError;
}
onAuthStateChanged(auth, async (user) => {
  stopData();
  if (!user) {
    me = null;
    authListeners.forEach((fn) => fn({ state: 'signedOut' }));
    return;
  }
  const member = MEMBERS.find((m) => m.email === (user.email || '').toLowerCase());
  if (!member) {
    const email = user.email;
    await signOut(auth);
    authListeners.forEach((fn) => fn({ state: 'denied', email }));
    return;
  }
  me = member.id;
  startData();
  authListeners.forEach((fn) => fn({ state: 'signedIn', memberId: me, email: user.email }));
});

export async function signIn() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  // 홈 화면에 추가한 앱(standalone)은 팝업이 따로 떠서 결과가 안 돌아옴 → 같은 창에서 이동
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (standalone) return signInWithRedirect(auth, provider);
  try {
    await signInWithPopup(auth, provider);
  } catch (e) {
    if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') {
      await signInWithRedirect(auth, provider);
    } else if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') {
      throw e;
    }
  }
}
export function isSignedIn() {
  return !!auth.currentUser;
}
export function logOut() {
  return signOut(auth);
}

// ---------- 데이터 ----------
let members = null;
let transactions = null; // 내 내역만
let summaries = null; // { memberId: { months: { 'YYYY-MM': { income, expense, cats } } } }
let unsubs = [];
let lastSummaryJson = null;
const listeners = new Set();
let ready, readyResolve, readyReject;
function resetReady() {
  ready = new Promise((res, rej) => ((readyResolve = res), (readyReject = rej)));
  ready.catch(() => {});
}
resetReady();

function onError(e) {
  console.error(e);
  readyReject(new Error(e.code === 'permission-denied' ? '접근 권한이 없어요' : '연결 오류'));
}

function emit() {
  if (!members || !transactions || !summaries) return;
  readyResolve();
  const db = snapshot();
  listeners.forEach((fn) => fn(db));
}
function snapshot() {
  return {
    me,
    members: members.map((m) => ({ ...m })),
    transactions: transactions.map((t) => ({ ...t })),
    summaries: JSON.parse(JSON.stringify(summaries)),
  };
}

// 내 내역 → 월별 요약 (다른 사람은 이것만 봄)
export function buildSummary(txs) {
  const months = {};
  for (const t of txs) {
    const k = t.date.slice(0, 7);
    const m = (months[k] ||= { income: 0, expense: 0, cats: {} });
    if (t.type === 'income') m.income += t.amount;
    else {
      m.expense += t.amount;
      const c = t.category || '기타';
      m.cats[c] = (m.cats[c] || 0) + t.amount;
    }
  }
  return months;
}
function sortKeys(o) {
  if (!o || typeof o !== 'object') return o;
  return Object.fromEntries(Object.keys(o).sort().map((k) => [k, sortKeys(o[k])]));
}
async function syncMySummary() {
  const months = sortKeys(buildSummary(transactions));
  const json = JSON.stringify(months);
  const stored = summaries?.[me] ? JSON.stringify(sortKeys(summaries[me].months || {})) : null;
  if (json === stored || json === lastSummaryJson) return;
  lastSummaryJson = json;
  try {
    await setDoc(doc(fs, 'summaries', me), { months, updatedAt: new Date().toISOString() });
  } catch (e) {
    lastSummaryJson = null;
    console.error('요약 저장 실패', e);
  }
}

function startData() {
  resetReady();
  members = transactions = summaries = null;
  lastSummaryJson = null;
  unsubs.push(
    onSnapshot(collection(fs, 'members'), (s) => {
      const stored = Object.fromEntries(s.docs.map((d) => [d.id, d.data()]));
      // 내 이름이 맨 앞
      members = [...MEMBERS]
        .sort((a, b) => (a.id === me ? -1 : b.id === me ? 1 : 0))
        .map(({ id, name }) => ({ id, name, ...(stored[id] || {}) }));
      emit();
    }, onError),
    onSnapshot(query(collection(fs, 'transactions'), where('memberId', '==', me)), (s) => {
      transactions = s.docs.map((d) => ({ id: d.id, ...d.data() }));
      emit();
      if (summaries) syncMySummary();
    }, onError),
    onSnapshot(collection(fs, 'summaries'), (s) => {
      summaries = Object.fromEntries(s.docs.map((d) => [d.id, d.data()]));
      emit();
      if (transactions) syncMySummary();
    }, onError)
  );
}
function stopData() {
  unsubs.forEach((u) => u());
  unsubs = [];
  members = transactions = summaries = null;
}

export function onChange(fn) {
  listeners.add(fn);
}
export async function getData() {
  await ready;
  return snapshot();
}

const TEXT_KEYS = ['time', 'title', 'method', 'category', 'memo', 'source'];
function cleanTx(input) {
  const tx = {};
  if (input.memberId !== undefined) {
    if (input.memberId !== me) throw new Error('본인 내역만 입력할 수 있어요');
    tx.memberId = input.memberId;
  }
  if (input.type !== undefined) {
    if (!['expense', 'income'].includes(input.type)) throw new Error('잘못된 구분');
    tx.type = input.type;
  }
  if (input.amount !== undefined) {
    const n = Math.round(Number(input.amount));
    if (!Number.isFinite(n) || n <= 0) throw new Error('금액을 확인해 주세요');
    tx.amount = n;
  }
  if (input.date !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('날짜를 확인해 주세요');
    tx.date = input.date;
  }
  for (const k of TEXT_KEYS) if (input[k] !== undefined) tx[k] = String(input[k] ?? '').slice(0, 200);
  return tx;
}

export async function addTransactions(list) {
  const batch = writeBatch(fs);
  const now = new Date().toISOString();
  for (const t of list) {
    const tx = cleanTx(t);
    if (!tx.memberId || !tx.type || !tx.amount || !tx.date) throw new Error('필수 항목이 빠졌어요');
    batch.set(doc(collection(fs, 'transactions')), { ...tx, createdAt: now });
  }
  await batch.commit();
}
export async function updateTransaction(id, input) {
  await updateDoc(doc(fs, 'transactions', id), cleanTx(input));
}
export async function deleteTransaction(id) {
  await deleteDoc(doc(fs, 'transactions', id));
}
export async function updateMember(id, { name }) {
  const n = String(name || '').trim().slice(0, 30);
  if (!n) throw new Error('이름을 입력해 주세요');
  await setDoc(doc(fs, 'members', id), { name: n });
}

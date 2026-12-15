// 데이터 저장소 — Firebase Firestore (프로젝트 brown-crab-jum)
// 공개돼도 괜찮은 값이에요. 누가 읽고 쓸지는 firestore.rules 가 정함.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  initializeFirestore,
  persistentLocalCache,
  collection,
  doc,
  onSnapshot,
  writeBatch,
  setDoc,
  updateDoc,
  deleteDoc,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyADK9BwKnbV3KDmhBtb_6872zL6jXsWdHQ',
  authDomain: 'brown-crab-jum.firebaseapp.com',
  projectId: 'brown-crab-jum',
  storageBucket: 'brown-crab-jum.firebasestorage.app',
  messagingSenderId: '307831812237',
  appId: '1:307831812237:web:9d81f35ce85a4adb09f2c4',
};

const DEFAULT_MEMBERS = [
  { id: 'sangbin', name: '최상빈' },
  { id: 'jumi', name: '정주미' },
];

const fs = initializeFirestore(initializeApp(FIREBASE_CONFIG), { localCache: persistentLocalCache() });

let members = null;
let transactions = null;
const listeners = new Set();
let readyResolve, readyReject;
const ready = new Promise((res, rej) => ((readyResolve = res), (readyReject = rej)));
const onError = (e) => {
  console.error(e);
  readyReject(new Error(e.code === 'permission-denied' ? '접근 권한이 없어요' : '연결 오류'));
};

function emit() {
  if (!members || !transactions) return;
  readyResolve();
  const db = snapshot();
  listeners.forEach((fn) => fn(db));
}
function snapshot() {
  return { members: members.map((m) => ({ ...m })), transactions: transactions.map((t) => ({ ...t })) };
}

onSnapshot(collection(fs, 'members'), (s) => {
  const stored = Object.fromEntries(s.docs.map((d) => [d.id, d.data()]));
  members = DEFAULT_MEMBERS.map((m) => ({ ...m, ...(stored[m.id] || {}) }));
  emit();
}, onError);
onSnapshot(collection(fs, 'transactions'), (s) => {
  transactions = s.docs.map((d) => ({ id: d.id, ...d.data() }));
  emit();
}, onError);

/** 다른 사람이 바꾼 내용도 실시간으로 받음 */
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
    if (!DEFAULT_MEMBERS.some((m) => m.id === input.memberId)) throw new Error('잘못된 참여자');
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

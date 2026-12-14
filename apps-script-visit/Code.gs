/**
 * MEKICS 부스 방문 등록 — 공개 접수 서버 (별도 Apps Script 프로젝트)
 *
 * 배포: 웹 앱 · 실행 계정 = 나(mek03@mekics.com) · 액세스 = 모든 사용자(로그인 불필요)
 * 하는 일은 딱 두 가지뿐:
 *   GET ?action=page          → 지금 열려 있는 행사 페이지(제목·소개)만 돌려줌
 *   GET ?action=submit&...    → Leads 탭에 한 줄 추가 (병원명·이름·연락처·비고)
 * 리드 목록·행사 목록 전체·비용 등은 절대 돌려주지 않음.
 *
 * 행사별 페이지 설정은 같은 시트의 VisitPages 탭(관리 툴에서 편집):
 *   eventId | title | intro | mode(auto|on|off) | updatedAt
 *   auto = 행사 기간(시작일~종료일)에만 열림 · on = 날짜와 상관없이 지금 열기(우선) · off = 안 열림
 */
const SHEET_ID_ = '1mrk1MDtFuBhAI9h2KEhW3BDNQdiE10JmLWQS1JPXMp8';
const TZ_ = 'Asia/Seoul';
const LEAD_COLS_ = ['id','eventId','eventName','company','country','companyType','contactName','email','phone',
  'products','grade','followUpStatus','lastAction','nextActionDate','owner','memo','createdAt','updatedAt','source','consentAt','dept','role'];
const VISIT_COLS_ = ['eventId','title','intro','mode','updatedAt'];

let CB_ = '';
function doGet(e) {
  const p = (e && e.parameter) || {};
  CB_ = String(p.callback || '').replace(/[^\w.$]/g, '');
  try {
    if (p.action === 'submit') return out_(submit_(p));
    return out_(Object.assign({ ok: true }, pages_()));
  } catch (err) {
    return out_({ ok: false, error: err.message });
  }
}

function out_(o) {
  const s = JSON.stringify(o);
  if (CB_) return ContentService.createTextOutput(CB_ + '(' + s + ')').setMimeType(ContentService.MimeType.JAVASCRIPT);
  return ContentService.createTextOutput(s).setMimeType(ContentService.MimeType.JSON);
}

function ss_() { return SpreadsheetApp.openById(SHEET_ID_); }
function ymd_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ_, 'yyyy-MM-dd');
  const s = String(v || '').trim().replace(/[./]/g, '-');
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : '';
}

function rows_(sh) {
  if (!sh || sh.getLastRow() < 2) return [];
  const v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues(), h = v[0].map(String);
  return v.slice(1).map(r => { const o = {}; h.forEach((k, i) => o[k] = r[i]); return o; });
}

/* 지금 방문객에게 보여 줄 행사 (on 우선 → 기간 안의 auto). 여러 개면 방문객이 고름 */
function pages_() {
  const cache = CacheService.getScriptCache(), hit = cache.get('pages');
  if (hit) return JSON.parse(hit);
  const ss = ss_();
  const events = rows_(ss.getSheetByName('Events')).filter(r => String(r['ID'] || '').trim() && String(r['행사명'] || '').trim());
  const cfg = {}; rows_(ss.getSheetByName('VisitPages')).forEach(r => { if (r.eventId) cfg[String(r.eventId)] = r; });
  const today = Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd');
  const pick = (ev, c) => ({ id: String(ev['ID']), name: String(ev['행사명']), title: String((c && c.title) || ev['행사명']),
    intro: String((c && c.intro) || ''), start: ymd_(ev['시작일']), end: ymd_(ev['종료일']) || ymd_(ev['시작일']) });
  let list = events.filter(ev => cfg[ev['ID']] && String(cfg[ev['ID']].mode) === 'on').map(ev => pick(ev, cfg[ev['ID']]));
  if (!list.length) list = events.filter(ev => {
    const c = cfg[ev['ID']]; if (c && String(c.mode) === 'off') return false;
    const s = ymd_(ev['시작일']), en = ymd_(ev['종료일']) || s;
    return s && s <= today && today <= en;
  }).map(ev => pick(ev, cfg[ev['ID']]));
  const res = { today: today, events: list };
  cache.put('pages', JSON.stringify(res), 60); // 1분 캐시 (관리 툴에서 바꾸면 1분 안에 반영)
  return res;
}

function clean_(s, n) { return String(s || '').replace(/[\u0000-\u001f]/g, ' ').replace(/^[=+\-@]/, "'$&").trim().slice(0, n); }

function submit_(p) {
  if (p.hp) return { ok: true };                     // 봇용 숨김 칸에 값이 있으면 조용히 무시
  if (p.agree !== '1') throw new Error('개인정보 수집·이용에 동의해 주세요.');
  const company = clean_(p.company, 80), dept = clean_(p.dept, 40), roleEtc = clean_(p.roleEtc, 30), role = ['의사','간호사','의공','기타'].indexOf(p.role) >= 0 ? (p.role === '기타' && roleEtc ? '기타(' + roleEtc + ')' : p.role) : '', name = clean_(p.name, 40), phone = clean_(p.phone, 40), memo = clean_(p.memo, 500);
  if (!company) throw new Error('병원명을 입력해 주세요.');
  if (!role) throw new Error('직종을 선택해 주세요.');
  if (!name) throw new Error('이름을 입력해 주세요.');
  if (String(phone).replace(/\D/g, '').length < 8) throw new Error('연락처를 확인해 주세요.');

  const cache = CacheService.getScriptCache();
  const n = Number(cache.get('rate') || 0); if (n > 60) throw new Error('잠시 후 다시 시도해 주세요.');
  cache.put('rate', String(n + 1), 60);
  const dup = 'd:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, company + '|' + name + '|' + phone + '|' + p.eventId));
  if (cache.get(dup)) return { ok: true, dup: true };  // 같은 내용을 연달아 두 번 누른 경우

  const ev = pages_().events.find(x => x.id === String(p.eventId || ''));
  const ss = ss_(), lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    let sh = ss.getSheetByName('Leads');
    if (!sh) { sh = ss.insertSheet('Leads'); sh.getRange(1, 1, 1, LEAD_COLS_.length).setValues([LEAD_COLS_]); sh.setFrozenRows(1); }
    let head = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].map(String);
    const miss = LEAD_COLS_.filter(h => head.indexOf(h) < 0);
    if (miss.length) { sh.getRange(1, head.length + 1, 1, miss.length).setValues([miss]); head = head.concat(miss); }
    const now = new Date().toISOString();
    const lead = { id: Utilities.getUuid(), eventId: ev ? ev.id : '', eventName: ev ? ev.name : '행사 미지정 (QR)',
      company: company, dept: dept, role: role, country: '대한민국', companyType: 'Hospital', contactName: name, phone: /^\d+$/.test(phone) ? "'" + phone : phone,
      grade: role === '의사' ? 'Hot' : 'Warm', followUpStatus: '미접촉', lastAction: 'QR 방문 등록', memo: memo,
      createdAt: now, updatedAt: now, source: 'QR', consentAt: now };
    sh.appendRow(head.map(h => lead[h] === undefined ? '' : lead[h]));
  } finally { lock.releaseLock(); }
  cache.put(dup, '1', 600);
  return { ok: true };
}

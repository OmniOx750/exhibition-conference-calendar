const EVENT_SHEET_NAME = 'Events';
const LEAD_SHEET_NAME = 'Leads';
const INSIGHT_SHEET_NAME = 'Insights';

// 현재 실제 Events 시트의 한글 컬럼 구조 그대로 사용
const EVENT_HEADER_MAP = {
  id: 'ID',
  name: '행사명',
  type: '구분',
  region: '국내외',
  country: '국가',
  city: '도시',
  startDate: '시작일',
  endDate: '종료일',
  deadline: '신청마감일',
  participation: '참가여부',
  status: '진행상태',
  manager: '담당자',
  cost: '예상비용',
  website: '홈페이지',
  memo: '메모',
  createdAt: '등록일',
  updatedAt: '수정일'
};

const LEAD_HEADERS = [
  'id','eventId','eventName','company','country','companyType','contactName','email','phone',
  'products','grade','followUpStatus','lastAction','nextActionDate','owner','memo',
  'createdAt','updatedAt','source','consentAt','dept','role'
];

/* QR 방문 등록 페이지 설정 (공개 접수 서버 apps-script-visit 이 읽음) */
const VISIT_SHEET_NAME = 'VisitPages';
const VISIT_HEADERS = ['eventId','title','intro','mode','updatedAt'];

const INSIGHT_HEADERS = [
  'eventId','eventName','actualCost','costAssessment','visitorQuality','productFit',
  'marketPotential','competitorLevel','reparticipation','likelyCompanies','mainProducts',
  'marketReaction','competitors','keyInsight','nextYearImprovement',
  'meetingCount','sqlCount','contractCount','conversionRevenue',
  'updatedAt'
];

/* 회사 계정 전용(JSONP) 지원: 화면은 GET + callback 으로 호출, 쓰기 요청은 payload 파라미터로 전달 */
var CB_ = '';
function doGet(e) {
  CB_ = String((e && e.parameter && e.parameter.callback) || '').replace(/[^\w.$]/g, '');
  if (e && e.parameter && e.parameter.payload) return doPost({ postData: { contents: e.parameter.payload } });
  try {
    const action = (e && e.parameter && e.parameter.action) || 'bootstrap';

    if (action === 'bootstrap') {
      return json_({
        success: true,
        events: listEvents_(),
        leads: listRows_(getOrCreateSheet_(LEAD_SHEET_NAME, LEAD_HEADERS), LEAD_HEADERS),
        insights: listRows_(getOrCreateSheet_(INSIGHT_SHEET_NAME, INSIGHT_HEADERS), INSIGHT_HEADERS),
        visitPages: listRows_(getOrCreateSheet_(VISIT_SHEET_NAME, VISIT_HEADERS), VISIT_HEADERS)
      });
    }

    if (action === 'list') {
      return json_({ success: true, events: listEvents_() });
    }

    if (action === 'listLeads') {
      return json_({
        success: true,
        leads: listRows_(getOrCreateSheet_(LEAD_SHEET_NAME, LEAD_HEADERS), LEAD_HEADERS)
      });
    }

    if (action === 'listInsights') {
      return json_({
        success: true,
        insights: listRows_(getOrCreateSheet_(INSIGHT_SHEET_NAME, INSIGHT_HEADERS), INSIGHT_HEADERS)
      });
    }

    if (action === 'diagnostic') {
      const sh = getEventSheet_();
      return json_({
        success: true,
        sheetName: sh.getName(),
        headers: sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0],
        eventCount: Math.max(0, sh.getLastRow() - 1)
      });
    }

    throw new Error('지원하지 않는 GET 요청입니다: ' + action);
  } catch (err) {
    return json_({ success: false, message: err.message, stack: err.stack });
  }
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const action = body.action || '';

    if (action === 'create') {
      return json_({ success: true, event: createEvent_(body.event || {}) });
    }

    if (action === 'update') {
      return json_({ success: true, event: updateEvent_(body.event || {}) });
    }

    if (action === 'delete') {
      return json_({ success: true, deleted: deleteEvent_(body.id) });
    }

    if (action === 'saveInsight') {
      return json_({ success: true, insight: saveInsight_(body.insight || {}) });
    }

    if (action === 'saveVisitPage') {
      return json_({ success: true, page: saveVisitPage_(body.page || {}) });
    }

    if (action === 'bulkUpsertLeads') {
      return json_({ success: true, result: bulkUpsertLeads_(body.leads || []) });
    }

    if (action === 'updateLead') {
      return json_({ success: true, lead: updateLead_(body.lead || {}) });
    }

    if (action === 'deleteLead') {
      return json_({ success: true, deleted: deleteLead_(body.id) });
    }

    throw new Error('지원하지 않는 POST 요청입니다: ' + action);
  } catch (err) {
    return json_({ success: false, message: err.message, stack: err.stack });
  }
}

function ss_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function json_(obj) {
  if (CB_) return ContentService.createTextOutput(CB_ + '(' + JSON.stringify(obj) + ')').setMimeType(ContentService.MimeType.JAVASCRIPT);
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getEventSheet_() {
  const sh = ss_().getSheetByName(EVENT_SHEET_NAME);
  if (!sh) throw new Error('"Events" 시트를 찾을 수 없습니다.');
  validateEventHeaders_(sh);
  return sh;
}

function validateEventHeaders_(sheet) {
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  const missing = Object.values(EVENT_HEADER_MAP).filter(h => !headers.includes(h));
  if (missing.length) {
    throw new Error('Events 시트에 필요한 컬럼이 없습니다: ' + missing.join(', '));
  }
}

function eventHeaderMeta_(sheet) {
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  const index = {};
  headers.forEach((h, i) => index[h] = i);
  return { headers, index };
}

function listEvents_() {
  const sheet = getEventSheet_();
  if (sheet.getLastRow() < 2) return [];

  const meta = eventHeaderMeta_(sheet);
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();

  return values
    .filter(row => {
      const idIdx = meta.index[EVENT_HEADER_MAP.id];
      const nameIdx = meta.index[EVENT_HEADER_MAP.name];
      return String(row[idIdx] || '').trim() || String(row[nameIdx] || '').trim();
    })
    .map(row => eventRowToObject_(row, meta));
}

function eventRowToObject_(row, meta) {
  const obj = {};
  Object.keys(EVENT_HEADER_MAP).forEach(key => {
    const header = EVENT_HEADER_MAP[key];
    const idx = meta.index[header];
    obj[key] = idx === undefined ? '' : serialize_(row[idx]);
  });
  return obj;
}

function writeEventRow_(sheet, rowNumber, event) {
  const meta = eventHeaderMeta_(sheet);
  const row = sheet.getRange(rowNumber, 1, 1, sheet.getLastColumn()).getValues()[0];

  Object.keys(EVENT_HEADER_MAP).forEach(key => {
    if (!Object.prototype.hasOwnProperty.call(event, key)) return;
    const header = EVENT_HEADER_MAP[key];
    const idx = meta.index[header];
    if (idx !== undefined) row[idx] = event[key];
  });

  // R열 이후 잘못 생성된 영문 컬럼은 읽거나 덮어쓰지 않음
  sheet.getRange(rowNumber, 1, 1, row.length).setValues([row]);
}

function appendEvent_(sheet, event) {
  const meta = eventHeaderMeta_(sheet);
  const row = new Array(sheet.getLastColumn()).fill('');

  Object.keys(EVENT_HEADER_MAP).forEach(key => {
    const header = EVENT_HEADER_MAP[key];
    const idx = meta.index[header];
    if (idx !== undefined) row[idx] = event[key] === undefined ? '' : event[key];
  });

  sheet.appendRow(row);
}

function findEventRowById_(sheet, id) {
  if (!id || sheet.getLastRow() < 2) return -1;
  const meta = eventHeaderMeta_(sheet);
  const idIdx = meta.index[EVENT_HEADER_MAP.id];
  const values = sheet.getRange(2, idIdx + 1, sheet.getLastRow() - 1, 1).getValues().flat();
  const pos = values.findIndex(v => String(v) === String(id));
  return pos < 0 ? -1 : pos + 2;
}

function createEvent_(event) {
  const sheet = getEventSheet_();
  const now = new Date();

  const obj = Object.assign({}, event);
  obj.id = obj.id || Utilities.getUuid();
  obj.createdAt = obj.createdAt || now;
  obj.updatedAt = now;

  appendEvent_(sheet, obj);
  return normalizeDateFields_(obj);
}

function updateEvent_(event) {
  if (!event.id) throw new Error('행사 ID가 없습니다.');

  const sheet = getEventSheet_();
  const row = findEventRowById_(sheet, event.id);
  if (row < 0) throw new Error('수정할 행사를 찾을 수 없습니다.');

  event.updatedAt = new Date();
  writeEventRow_(sheet, row, event);

  return normalizeDateFields_(event);
}

function deleteEvent_(id) {
  const sheet = getEventSheet_();
  const row = findEventRowById_(sheet, id);
  if (row < 0) throw new Error('삭제할 행사를 찾을 수 없습니다.');

  sheet.deleteRow(row);
  return id;
}

function normalizeDateFields_(obj) {
  const out = Object.assign({}, obj);
  ['startDate','endDate','deadline','createdAt','updatedAt'].forEach(k => {
    if (out[k] instanceof Date) out[k] = serialize_(out[k]);
  });
  return out;
}


// ---------------------------
// Leads / Insights
// ---------------------------

function getOrCreateSheet_(name, headers) {
  const ss = ss_();
  let sh = ss.getSheetByName(name);

  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
    return sh;
  }

  ensureHeaders_(sh, headers);
  return sh;
}

function ensureHeaders_(sheet, headers) {
  if (sheet.getLastRow() === 0 || sheet.getLastColumn() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    return;
  }

  const existing = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  const missing = headers.filter(h => !existing.includes(h));

  if (missing.length) {
    sheet.getRange(1, existing.length + 1, 1, missing.length).setValues([missing]);
  }

  sheet.setFrozenRows(1);
}

function headerMap_(sheet) {
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  const map = {};
  headers.forEach((h, i) => map[h] = i);
  return { headers, map };
}

function listRows_(sheet, canonicalHeaders) {
  if (sheet.getLastRow() < 2) return [];

  const meta = headerMap_(sheet);
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();

  return values
    .filter(row => row.some(v => String(v).trim() !== ''))
    .map(row => {
      const obj = {};
      canonicalHeaders.forEach(h => {
        const idx = meta.map[h];
        obj[h] = idx === undefined ? '' : serialize_(row[idx]);
      });
      return obj;
    });
}

function serialize_(value) {
  if (value instanceof Date) {
    return Utilities.formatDate(
      value,
      Session.getScriptTimeZone() || 'Asia/Seoul',
      'yyyy-MM-dd'
    );
  }
  return value === null || value === undefined ? '' : value;
}

function writeObjectRow_(sheet, rowNumber, obj, canonicalHeaders) {
  const meta = headerMap_(sheet);
  const row = sheet.getRange(rowNumber, 1, 1, sheet.getLastColumn()).getValues()[0];

  canonicalHeaders.forEach(h => {
    const idx = meta.map[h];
    if (idx !== undefined && Object.prototype.hasOwnProperty.call(obj, h)) {
      row[idx] = obj[h];
    }
  });

  sheet.getRange(rowNumber, 1, 1, row.length).setValues([row]);
}

function appendObject_(sheet, obj, canonicalHeaders) {
  const meta = headerMap_(sheet);
  const row = new Array(sheet.getLastColumn()).fill('');

  canonicalHeaders.forEach(h => {
    const idx = meta.map[h];
    if (idx !== undefined) row[idx] = obj[h] === undefined ? '' : obj[h];
  });

  sheet.appendRow(row);
}

function findRowById_(sheet, id) {
  if (!id || sheet.getLastRow() < 2) return -1;

  const meta = headerMap_(sheet);
  const idx = meta.map.id;
  if (idx === undefined) return -1;

  const values = sheet.getRange(2, idx + 1, sheet.getLastRow() - 1, 1).getValues().flat();
  const pos = values.findIndex(v => String(v) === String(id));

  return pos < 0 ? -1 : pos + 2;
}

function saveInsight_(insight) {
  if (!insight.eventId && !insight.eventName) {
    throw new Error('행사를 선택해 주세요.');
  }

  const sheet = getOrCreateSheet_(INSIGHT_SHEET_NAME, INSIGHT_HEADERS);
  const meta = headerMap_(sheet);

  let row = -1;

  if (sheet.getLastRow() >= 2 && meta.map.eventId !== undefined) {
    const values = sheet
      .getRange(2, meta.map.eventId + 1, sheet.getLastRow() - 1, 1)
      .getValues()
      .flat();

    const pos = values.findIndex(v => String(v) === String(insight.eventId));
    if (pos >= 0) row = pos + 2;
  }

  insight.updatedAt = new Date().toISOString();

  if (row >= 2) {
    writeObjectRow_(sheet, row, insight, INSIGHT_HEADERS);
  } else {
    appendObject_(sheet, insight, INSIGHT_HEADERS);
  }

  return insight;
}

function normalizeText_(v) {
  return String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function resolveEvent_(lead, eventList) {
  if (lead.eventId) {
    const foundById = eventList.find(e => String(e.id) === String(lead.eventId));
    if (foundById) return foundById;
  }

  if (lead.eventName) {
    const targetName = normalizeText_(lead.eventName);
    const foundByName = eventList.find(e => normalizeText_(e.name) === targetName);
    if (foundByName) return foundByName;
  }

  return null;
}

function leadKey_(lead) {
  const email = normalizeText_(lead.email);
  if (email) return 'email:' + email;

  return 'company:' +
    normalizeText_(lead.eventId) + '|' +
    normalizeText_(lead.company);
}

function bulkUpsertLeads_(incoming) {
  if (!Array.isArray(incoming) || !incoming.length) {
    throw new Error('업로드할 업체 데이터가 없습니다.');
  }

  const sheet = getOrCreateSheet_(LEAD_SHEET_NAME, LEAD_HEADERS);
  const current = listRows_(sheet, LEAD_HEADERS);
  const eventList = listEvents_();

  const keyToLead = {};
  current.forEach(lead => {
    keyToLead[leadKey_(lead)] = lead;
  });

  let created = 0;
  let updated = 0;
  let skipped = 0;
  const errors = [];

  incoming.forEach((raw, index) => {
    try {
      const lead = Object.assign({}, raw);
      const event = resolveEvent_(lead, eventList);

      if (!event) {
        throw new Error(
          '행사 연결 실패: ' +
          (lead.eventName || lead.eventId || '행사 미입력')
        );
      }

      if (!String(lead.company || '').trim()) {
        throw new Error('회사명이 없습니다.');
      }

      lead.eventId = event.id;
      lead.eventName = event.name;
      lead.grade = lead.grade || 'Warm';
      lead.followUpStatus = lead.followUpStatus || '미접촉';

      const key = leadKey_(lead);
      const existing = keyToLead[key];
      const now = new Date().toISOString();

      if (existing) {
        lead.id = existing.id;
        lead.createdAt = existing.createdAt || now;
        lead.updatedAt = now;

        const row = findRowById_(sheet, lead.id);
        if (row >= 0) {
          writeObjectRow_(
            sheet,
            row,
            Object.assign({}, existing, lead),
            LEAD_HEADERS
          );
        }

        updated++;
      } else {
        lead.id = lead.id || Utilities.getUuid();
        lead.createdAt = now;
        lead.updatedAt = now;

        appendObject_(sheet, lead, LEAD_HEADERS);
        keyToLead[key] = lead;
        created++;
      }
    } catch (err) {
      skipped++;
      errors.push({
        row: index + 2,
        message: err.message
      });
    }
  });

  return {
    total: incoming.length,
    created,
    updated,
    skipped,
    errors
  };
}

function updateLead_(lead) {
  if (!lead.id) throw new Error('Lead ID가 없습니다.');

  const sheet = getOrCreateSheet_(LEAD_SHEET_NAME, LEAD_HEADERS);
  const row = findRowById_(sheet, lead.id);

  if (row < 0) throw new Error('수정할 Lead를 찾을 수 없습니다.');

  lead.updatedAt = new Date().toISOString();
  writeObjectRow_(sheet, row, lead, LEAD_HEADERS);

  return lead;
}

function deleteLead_(id) {
  const sheet = getOrCreateSheet_(LEAD_SHEET_NAME, LEAD_HEADERS);
  const row = findRowById_(sheet, id);

  if (row < 0) throw new Error('삭제할 Lead를 찾을 수 없습니다.');

  sheet.deleteRow(row);
  return id;
}

function saveVisitPage_(page) {
  if (!page.eventId) throw new Error('행사 ID가 없습니다.');
  const sheet = getOrCreateSheet_(VISIT_SHEET_NAME, VISIT_HEADERS);
  const obj = {
    eventId: String(page.eventId),
    title: String(page.title || '').slice(0, 120),
    intro: String(page.intro || '').slice(0, 1000),
    mode: ['auto', 'on', 'off'].indexOf(page.mode) >= 0 ? page.mode : 'auto',
    updatedAt: new Date().toISOString()
  };
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    // '지금 열기'는 한 번에 한 행사만 (다른 행사의 on 은 auto 로 돌림)
    if (obj.mode === 'on') {
      listRows_(sheet, VISIT_HEADERS).forEach(r => {
        if (String(r.eventId) !== obj.eventId && r.mode === 'on') {
          const row = findRowByKey_(sheet, 'eventId', r.eventId);
          if (row >= 2) writeObjectRow_(sheet, row, { mode: 'auto' }, VISIT_HEADERS);
        }
      });
    }
    const row = findRowByKey_(sheet, 'eventId', obj.eventId);
    if (row >= 2) writeObjectRow_(sheet, row, obj, VISIT_HEADERS);
    else appendObject_(sheet, obj, VISIT_HEADERS);
  } finally { lock.releaseLock(); }
  return obj;
}

function findRowByKey_(sheet, key, value) {
  if (sheet.getLastRow() < 2) return -1;
  const idx = headerMap_(sheet).map[key];
  if (idx === undefined) return -1;
  const values = sheet.getRange(2, idx + 1, sheet.getLastRow() - 1, 1).getValues().flat();
  const pos = values.findIndex(v => String(v) === String(value));
  return pos < 0 ? -1 : pos + 2;
}

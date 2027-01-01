// Apps Script web app behind alexturney.com/thelab (the ++Ideas sheet).
// No passcode in here: it's read from the Script Property SECRET.
//
// Install / update:
//   1. In the ++Ideas sheet: Extensions → Apps Script. Replace the script with this file.
//   2. Project Settings (gear) → Script Properties → add SECRET = your passcode
//      (the same one you type on the Lab page).
//   3. Deploy → Manage deployments → pencil on the existing web app → Version: New version → Deploy.
//      Editing the existing deployment keeps the same /exec URL the page uses.
//
// POST body is JSON sent as text/plain. Always answers HTTP 200 with { ok: true|false, ... }:
//   { secret, id }                                        delete the row whose column A equals id
//   { secret, action: 'add', idea: { A, links, description, mechanisms, classification } }
//                                                         append a row -> { ok, row }
//   { secret, action: 'star', starId, starred: true|false }
//                                                         set the "starred" column -> { ok, row }

const SHEET_NAME = 'Sheet1';

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const secret = PropertiesService.getScriptProperties().getProperty('SECRET');
    if (!secret || body.secret !== secret) return json({ ok: false, error: 'unauthorized' });

    const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
    if (body.action === 'add') return json(addIdea(sheet, body.idea || {}));
    if (body.action === 'star') return json(starIdea(sheet, body.starId, body.starred));
    if (body.action) return json({ ok: false, error: 'unknown action' });
    return json(deleteIdea(sheet, body.id));
  } catch (err) {
    return json({ ok: false, error: String((err && err.message) || err) });
  } finally {
    lock.releaseLock();
  }
}

function deleteIdea(sheet, id) {
  if (!id) return { ok: false, error: 'missing id' };
  const row = findRow(sheet, id);
  if (!row) return { ok: false, error: 'not found' };
  sheet.deleteRow(row);
  return { ok: true, deletedRow: row };
}

function addIdea(sheet, idea) {
  const text = String(idea.A || '').trim();
  if (!text) return { ok: false, error: 'missing idea' };
  if (findRow(sheet, text)) return { ok: false, error: 'duplicate' };

  const addedCol = column(sheet, 'added');
  const header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const values = header.map(function (name, i) {
    if (i === 0) return text;
    if (i + 1 === addedCol) return new Date();
    const key = String(name).trim();
    return ['links', 'description', 'mechanisms', 'classification'].indexOf(key) > -1 ? String(idea[key] || '').trim() : '';
  });
  sheet.appendRow(values);
  return { ok: true, row: sheet.getLastRow() };
}

function starIdea(sheet, id, starred) {
  if (!id) return { ok: false, error: 'missing id' };
  const row = findRow(sheet, id);
  if (!row) return { ok: false, error: 'not found' };
  sheet.getRange(row, column(sheet, 'starred')).setValue(starred ? 'yes' : '');
  return { ok: true, row: row };
}

// row number whose column A matches id (exactly, or ignoring surrounding spaces); 0 if none
function findRow(sheet, id) {
  const last = sheet.getLastRow();
  if (last < 2) return 0;
  const target = String(id);
  const values = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < values.length; i++) {
    const v = String(values[i][0]);
    if (v === target || v.trim() === target.trim()) return i + 2;
  }
  return 0;
}

// column number for a header name, adding the column at the end if it doesn't exist yet
function column(sheet, name) {
  const lastCol = sheet.getLastColumn();
  const header = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
  const i = header.indexOf(name);
  if (i > -1) return i + 1;
  sheet.getRange(1, lastCol + 1).setValue(name);
  return lastCol + 1;
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

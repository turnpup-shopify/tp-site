// Apps Script web app behind alexturney.com/thelab (the ++Ideas sheet).
// No passcode in here: it's read from the Script Property SECRET.
//
// Install / update:
//   1. In the ++Ideas sheet: Extensions → Apps Script. Replace the script with this file.
//   2. Project Settings (gear) → Script Properties → add SECRET = your passcode
//      (the same one you type on the Lab page). For "Riff on this" in Invent, also add
//      ANTHROPIC_API_KEY = your Claude API key. It stays here; the site never sees it.
//   3. Deploy → Manage deployments → pencil on the existing web app → Version: New version → Deploy.
//      Editing the existing deployment keeps the same /exec URL the page uses.
//
// POST body is JSON sent as text/plain. Always answers HTTP 200 with { ok: true|false, ... }:
//   { secret, id }                                        delete the row whose column A equals id
//   { secret, action: 'add', idea: { A, links, description, mechanisms, classification } }
//                                                         append a row -> { ok, row }
//   { secret, action: 'star', starId, starred: true|false }
//                                                         set the "starred" column -> { ok, row }
//   { secret, action: 'ideate', idea: { label, context }, spark: { name, insight, description } }
//                                                         three concepts from Claude -> { ok, concepts: [{ name, pitch, how, buyer }] }

const SHEET_NAME = 'Sheet1';
const CLAUDE_MODEL = 'claude-opus-5-5';

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json({ ok: false, error: 'bad request' });
  }
  const secret = PropertiesService.getScriptProperties().getProperty('SECRET');
  if (!secret || body.secret !== secret) return json({ ok: false, error: 'unauthorized' });

  // ideate doesn't touch the sheet, so it runs outside the lock and can't hold up edits while Claude thinks
  if (body.action === 'ideate') {
    try {
      return json(ideate(body.idea || {}, body.spark || {}));
    } catch (err) {
      return json({ ok: false, error: String((err && err.message) || err) });
    }
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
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

// Three concepts that combine the current idea with a spark, via the Claude Messages API
function ideate(idea, spark) {
  const key = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!key) return { ok: false, error: 'no api key' };
  const clip = function (v, n) { return String(v || '').trim().slice(0, n); };
  const label = clip(idea.label, 300), context = clip(idea.context, 1500);
  if (!clip(spark.name, 1)) return { ok: false, error: 'missing spark' };

  const prompt = [
    'I invent small products and businesses. Combine the idea below with the spark into three concrete concepts.',
    '',
    'Idea: ' + (label || '(nothing yet — start from the spark and make physical products)'),
    context ? 'Details: ' + context : '',
    '',
    'Spark: ' + clip(spark.name, 200),
    spark.insight ? 'Why it works: ' + clip(spark.insight, 600) : '',
    spark.description ? 'What it is: ' + clip(spark.description, 800) : '',
    '',
    'Each concept must keep what makes the idea itself and borrow the mechanism behind the spark, not its surface.',
    'Make the three different from each other. Plain words, no hype.',
    'name: 2 to 5 words. pitch: one sentence saying what it is. how: one or two sentences on how the spark\'s mechanism shows up.',
    'buyer: a specific person or business who would pay, not "everyone".'
  ].filter(function (line, i, all) { return line !== '' || all[i - 1] !== ''; }).join('\n');

  const concept = {
    type: 'object',
    properties: { name: { type: 'string' }, pitch: { type: 'string' }, how: { type: 'string' }, buyer: { type: 'string' } },
    required: ['name', 'pitch', 'how', 'buyer'],
    additionalProperties: false
  };
  const res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post',
    contentType: 'application/json',
    muteHttpExceptions: true,
    headers: {
      'x-api-key': key,
      'anthropic-version': '2026-10-21',
      // if a safety classifier declines, the API retries on a fallback model instead of refusing
      'anthropic-beta': 'server-side-fallback-2026-07-01'
    },
    payload: JSON.stringify({
      model: CLAUDE_MODEL,
      max_tokens: 16000,
      fallbacks: 'default',
      output_config: {
        effort: 'medium',
        format: {
          type: 'json_schema',
          schema: {
            type: 'object',
            properties: { concepts: { type: 'array', items: concept } },
            required: ['concepts'],
            additionalProperties: false
          }
        }
      },
      messages: [{ role: 'user', content: prompt }]
    })
  });
  const data = JSON.parse(res.getContentText() || '{}');
  if (res.getResponseCode() !== 200) return { ok: false, error: 'Claude: ' + ((data.error && data.error.message) || 'HTTP ' + res.getResponseCode()) };
  if (data.stop_reason === 'refusal') return { ok: false, error: 'Claude declined this one. Try another spark.' };
  if (data.stop_reason === 'max_tokens') return { ok: false, error: 'Claude ran out of room. Try again.' };
  const text = (data.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('');
  const concepts = (JSON.parse(text).concepts || []).slice(0, 3);
  return { ok: true, concepts: concepts };
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

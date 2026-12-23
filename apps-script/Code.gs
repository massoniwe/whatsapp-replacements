var SHEET_NAME = 'Замены';
var TOKEN = 'ВАШ_ТОКЕН';
var TZ = 'Asia/Almaty';
var TEACHERS_SPREADSHEET_ID = 'ID_ТАБЛИЦЫ_УЧИТЕЛЕЙ';
var STATUS_NEEDED = 'Ищем замену';
var STATUS_FOUND = 'Замена найдена';
var STATUS_OTHER = 'Не замена';
var STATUS_CHECK = 'Проверить';
var COLORS = {
  red: '#f4c7c3', yellow: '#fff2cc', green: '#b7e1cd', gray: '#d9d9d9', blue: '#c9e4f7'
};
var LEGEND = [
  ['red', 'Красный — замены нет, до урока меньше суток'],
  ['yellow', 'Жёлтый — замены нет, до урока больше суток'],
  ['green', 'Зелёный — замена найдена'],
  ['gray', 'Серый — сообщение со словом «замена», но это не заявка и не подтверждение (записано на всякий случай)'],
  ['blue', 'Голубой — нейросеть не ответила, сообщение нужно проверить вручную']
];
var HEADERS = [
  'Получено', 'Обновлено', 'Чат', 'Тренер', 'Заменяющий тренер', 'Дата замены', 'Время',
  'Филиал', 'Предмет', 'Причина', 'Группа', 'Статус', 'Кто искал', 'Кто нашёл',
  'Телефон закрывшего', 'Текст заявки', 'Текст подтверждения', 'Начало', 'Ключ', 'Ключ2'
];
var COL = {};
HEADERS.forEach(function (h, i) { COL[h] = i; });

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var data = JSON.parse(e.postData.contents);
    if (data.token !== TOKEN) return json({ ok: false, error: 'bad token' });
    if (data.action === 'teachers') return json({ ok: true, sheets: readTeachers() });
    if (data.action === 'list') return json(listRowsPayload());
    if (data.action === 'mergeOld') return json(mergeOldSheets());
    if (data.action === 'updateRow') return json(updateRow(data));
    if (data.action === 'createReport') return json({ ok: true, report: createReport(data.report) });
    if (data.action === 'compactRows') { compactRows(getSheet()); return json({ ok: true }); }
    return json({ ok: true, action: upsert(data.record) });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return json({ ok: true, service: 'whatsapp-replacements' });
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function colLetter(n) {
  var s = '';
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function startDate(date, time) {
  var m = String(date || '').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!m) return '';
  var t = String(time || '').match(/^(\d{2}:\d{2})/);
  return Utilities.parseDate(date + ' ' + (t ? t[1] : '00:00'), TZ, 'dd.MM.yyyy HH:mm');
}

function applyColors(sh) {
  var st = '$' + colLetter(COL['Статус'] + 1) + '2';
  var start = '$' + colLetter(COL['Начало'] + 1) + '2';
  var range = sh.getRange('A2:' + colLetter(HEADERS.length));
  function rule(formula, color) {
    return SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied(formula).setBackground(color).setRanges([range]).build();
  }
  sh.setConditionalFormatRules([
    rule('=' + st + '="' + STATUS_FOUND + '"', COLORS.green),
    rule('=AND(' + st + '="' + STATUS_NEEDED + '",ISNUMBER(' + start + '),' + start + '-NOW()<1)', COLORS.red),
    rule('=' + st + '="' + STATUS_NEEDED + '"', COLORS.yellow),
    rule('=' + st + '="' + STATUS_OTHER + '"', COLORS.gray),
    rule('=' + st + '="' + STATUS_CHECK + '"', COLORS.blue)
  ]);
}

function ensureLegend(sh) {
  var col = HEADERS.length + 2;
  if (sh.getRange(1, col).getValue() === 'Легенда') return;
  var rowsCount = sh.getMaxRows() - 1;
  sh.getRange(2, 1, rowsCount, HEADERS.length).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  sh.setRowHeights(2, rowsCount, 21);
  sh.getRange(1, col).setValue('Легенда').setFontWeight('bold');
  LEGEND.forEach(function (item, i) {
    sh.getRange(i + 2, col).setBackground(COLORS[item[0]]);
    sh.getRange(i + 2, col + 1).setValue(item[1]);
  });
  sh.setColumnWidth(col, 120);
  sh.setColumnWidth(col + 1, 620);
}

function getSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_NAME);
  if (sh) {
    var oldHeaders = HEADERS.filter(function (h) { return h !== 'Телефон закрывшего'; });
    if (sh.getLastColumn() >= oldHeaders.length &&
        sh.getRange(1, 1, 1, oldHeaders.length).getValues()[0].join('|') === oldHeaders.join('|')) {
      var insertAfter = COL['Кто нашёл'] + 1;
      sh.insertColumnAfter(insertAfter);
      sh.getRange(1, insertAfter + 1).setValue('Телефон закрывшего').setFontWeight('bold');
      sh.getRange(2, insertAfter + 1, sh.getMaxRows() - 1, 1).setNumberFormat('@');
      applyColors(sh);
    }
  }
  if (!sh) {
    ss.setSpreadsheetTimeZone(TZ);
    sh = ss.insertSheet(SHEET_NAME);
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    [COL['Дата замены'], COL['Время'], COL['Группа'], COL['Ключ'], COL['Ключ2']].forEach(function (c) {
      sh.getRange(2, c + 1, sh.getMaxRows() - 1, 1).setNumberFormat('@');
    });
    sh.getRange(2, COL['Начало'] + 1, sh.getMaxRows() - 1, 1).setNumberFormat('dd.MM.yyyy HH:mm');
    sh.hideColumns(COL['Начало'] + 1, 3);
    applyColors(sh);
  }
  if (ss.getSpreadsheetLocale() !== 'en_US') {
    ss.setSpreadsheetLocale('en_US');
    applyColors(sh);
  }
  if (sh.getConditionalFormatRules().length !== 5) applyColors(sh);
  ensureLegend(sh);
  return sh;
}

function compactRows(sh) {
  var n = sh.getMaxRows() - 1;
  sh.getRange(2, 1, n, HEADERS.length).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  sh.setRowHeightsForced(2, n, 21);
}

function compactRow(sh, row) {
  sh.getRange(row, 1, 1, HEADERS.length).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  sh.setRowHeightsForced(row, 1, 21);
}

function lastDataRow(sh) {
  var v = sh.getRange(1, 1, sh.getMaxRows(), 1).getValues();
  for (var i = v.length - 1; i >= 0; i--) {
    if (v[i][0] !== '') return i + 1;
  }
  return 1;
}

function upsert(r) {
  var sh = getSheet();
  var last = lastDataRow(sh);
  var rows = last > 1 ? sh.getRange(2, 1, last - 1, HEADERS.length).getValues() : [];
  var idx = -1;
  var plain = r.type === 'other' || r.type === 'check';

  for (var i = rows.length - 1; i >= 0 && !plain; i--) {
    if (String(rows[i][COL['Ключ']]) === r.key) { idx = i; break; }
  }

  if (idx < 0 && r.type === 'found') {
    var candidates = [];
    for (var j = 0; j < rows.length; j++) {
      if (String(rows[j][COL['Ключ2']]) === r.key2 && rows[j][COL['Статус']] === STATUS_NEEDED) candidates.push(j);
    }
    if (candidates.length === 1) idx = candidates[0];
  }

  if (idx >= 0) {
    var rowNum = idx + 2;
    if (r.type === 'found') {
      var row = rows[idx];
      row[COL['Обновлено']] = r.receivedAt;
      row[COL['Заменяющий тренер']] = r.substitute;
      row[COL['Статус']] = r.status;
      row[COL['Кто нашёл']] = r.sender;
      row[COL['Телефон закрывшего']] = r.senderPhone || '';
      row[COL['Текст подтверждения']] = r.text;
      sh.getRange(rowNum, 1, 1, HEADERS.length).setNumberFormat('@').setValues([row]);
      sh.getRange(rowNum, COL['Начало'] + 1).setNumberFormat('dd.MM.yyyy HH:mm').setValue(row[COL['Начало']]);
      compactRow(sh, rowNum);
      return 'updated';
    }
    return 'duplicate';
  }

  var out = new Array(HEADERS.length).fill('');
  out[COL['Получено']] = r.receivedAt;
  out[COL['Обновлено']] = r.receivedAt;
  out[COL['Чат']] = r.chat;
  out[COL['Тренер']] = r.trainer;
  out[COL['Заменяющий тренер']] = r.substitute;
  out[COL['Дата замены']] = r.date;
  out[COL['Время']] = r.time || '';
  out[COL['Филиал']] = r.branch;
  out[COL['Предмет']] = r.subject;
  out[COL['Причина']] = r.reason;
  out[COL['Группа']] = r.group;
  out[COL['Статус']] = r.status;
  if (r.type === 'found') {
    out[COL['Кто нашёл']] = r.sender;
    out[COL['Телефон закрывшего']] = r.senderPhone || '';
    out[COL['Текст подтверждения']] = r.text;
  } else {
    out[COL['Кто искал']] = r.sender;
    out[COL['Текст заявки']] = r.text;
  }
  out[COL['Ключ']] = r.key;
  out[COL['Ключ2']] = r.key2;

  var target = last + 1;
  if (target > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 200);
  sh.getRange(target, 1, 1, HEADERS.length).setNumberFormat('@').setValues([out]);
  var start = startDate(r.date, r.time);
  if (start) sh.getRange(target, COL['Начало'] + 1).setNumberFormat('dd.MM.yyyy HH:mm').setValue(start);
  compactRow(sh, target);
  return 'inserted';
}

function readTeachers() {
  var ss = SpreadsheetApp.openById(TEACHERS_SPREADSHEET_ID);
  return ss.getSheets().map(function (sh) {
    return { name: sh.getName(), values: sh.getDataRange().getDisplayValues() };
  });
}

function parseDateOnly(dateStr) {
  var m = String(dateStr || '').trim().match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!m) return null;
  return Number(m[3]) * 10000 + Number(m[2]) * 100 + Number(m[1]);
}

function todayYmd() {
  return Number(Utilities.formatDate(new Date(), TZ, 'yyyyMMdd'));
}

function closeExpiredRows(sh) {
  var last = lastDataRow(sh);
  if (last <= 1) return 0;
  var today = todayYmd();
  var nowStr = Utilities.formatDate(new Date(), TZ, 'dd.MM.yyyy, HH:mm');
  var display = sh.getRange(2, 1, last - 1, HEADERS.length).getDisplayValues();
  var raw = sh.getRange(2, 1, last - 1, HEADERS.length).getValues();
  var updated = 0;

  for (var i = 0; i < display.length; i++) {
    if (display[i][COL['Статус']] !== STATUS_NEEDED) continue;
    var ymd = parseDateOnly(display[i][COL['Дата замены']]);
    if (!ymd || ymd >= today) continue;

    var rowNum = i + 2;
    var row = raw[i];
    row[COL['Статус']] = STATUS_FOUND;
    row[COL['Обновлено']] = nowStr;
    if (!String(row[COL['Текст подтверждения']] || '').trim()) {
      row[COL['Текст подтверждения']] = 'Дата прошла';
    }
    sh.getRange(rowNum, 1, 1, HEADERS.length).setNumberFormat('@').setValues([row]);
    if (row[COL['Начало']]) {
      sh.getRange(rowNum, COL['Начало'] + 1).setNumberFormat('dd.MM.yyyy HH:mm').setValue(row[COL['Начало']]);
    }
    compactRow(sh, rowNum);
    updated++;
  }
  return updated;
}

function listRows() {
  var sh = getSheet();
  closeExpiredRows(sh);
  var last = sh.getLastRow();
  if (last <= 1) return [];
  var values = sh.getRange(2, 1, last - 1, HEADERS.length).getDisplayValues();
  var out = [];
  for (var idx = 0; idx < values.length; idx++) {
    var r = values[idx];
    var hasAny = false;
    for (var c = 0; c < r.length; c++) {
      if (String(r[c] || '').trim() !== '') { hasAny = true; break; }
    }
    if (!hasAny) continue;
    out.push({
      rowIndex: idx + 2,
      receivedAt: r[COL['Получено']],
      updatedAt: r[COL['Обновлено']],
      chat: r[COL['Чат']],
      trainer: r[COL['Тренер']],
      substitute: r[COL['Заменяющий тренер']],
      date: r[COL['Дата замены']],
      time: r[COL['Время']],
      branch: r[COL['Филиал']],
      subject: r[COL['Предмет']],
      reason: r[COL['Причина']],
      group: r[COL['Группа']],
      status: r[COL['Статус']],
      searchedBy: r[COL['Кто искал']],
      foundBy: r[COL['Кто нашёл']],
      foundByPhone: r[COL['Телефон закрывшего']],
      requestText: r[COL['Текст заявки']],
      confirmText: r[COL['Текст подтверждения']],
      start: r[COL['Начало']],
      key: r[COL['Ключ']],
      key2: r[COL['Ключ2']]
    });
  }
  return out;
}

function listRowsPayload() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheets = ss.getSheets().map(function (s) { return { name: s.getName(), lastRow: s.getLastRow() }; });
  return { ok: true, rows: listRows(), sheets: sheets };
}

function mergeOldSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var main = getSheet();
  var olds = ss.getSheets().filter(function (s) { return s.getName().indexOf(SHEET_NAME + ' (старая') === 0; });
  if (!olds.length) return { ok: true, merged: 0, total: listRows().length };

  function readMapped(sh) {
    var last = sh.getLastRow();
    if (last <= 1) return [];
    var maxCol = Math.min(sh.getLastColumn(), HEADERS.length + 2);
    var hdr = sh.getRange(1, 1, 1, maxCol).getDisplayValues()[0];
    var map = {};
    hdr.forEach(function (h, i) { if (h) map[String(h).trim()] = i; });
    var vals = sh.getRange(2, 1, last - 1, maxCol).getDisplayValues();
    var out = [];
    for (var i = 0; i < vals.length; i++) {
      var r = vals[i];
      var rowObj = new Array(HEADERS.length).fill('');
      var hasAny = false;
      for (var c = 0; c < HEADERS.length; c++) {
        var idx = map[HEADERS[c]];
        var v = idx !== undefined ? r[idx] : '';
        rowObj[c] = v;
        if (String(v || '').trim() !== '') hasAny = true;
      }
      if (hasAny) out.push(rowObj);
    }
    return out;
  }

  var existing = readMapped(main);
  var seen = {};
  var combined = [];
  function sig(row) {
    return [row[COL['Получено']], row[COL['Тренер']], row[COL['Дата замены']], row[COL['Ключ']]].join('|');
  }

  for (var o = 0; o < olds.length; o++) {
    var oldRows = readMapped(olds[o]);
    for (var i = 0; i < oldRows.length; i++) {
      var s = sig(oldRows[i]);
      if (!seen[s]) { seen[s] = true; combined.push(oldRows[i]); }
    }
  }
  for (var j = 0; j < existing.length; j++) {
    var s2 = sig(existing[j]);
    if (!seen[s2]) { seen[s2] = true; combined.push(existing[j]); }
  }

  var mainLast = main.getLastRow();
  if (mainLast > 1) {
    main.getRange(2, 1, mainLast - 1, HEADERS.length).clearContent();
  }
  if (combined.length) {
    if (combined.length + 1 > main.getMaxRows()) main.insertRowsAfter(main.getMaxRows(), combined.length + 50);
    main.getRange(2, 1, combined.length, HEADERS.length).setNumberFormat('@').setValues(combined);
    for (var k = 0; k < combined.length; k++) {
      var st = startDate(combined[k][COL['Дата замены']], combined[k][COL['Время']]);
      if (st) main.getRange(k + 2, COL['Начало'] + 1).setNumberFormat('dd.MM.yyyy HH:mm').setValue(st);
      compactRow(main, k + 2);
    }
  }
  for (var d = 0; d < olds.length; d++) {
    ss.deleteSheet(olds[d]);
  }
  return { ok: true, merged: combined.length };
}

function updateRow(data) {
  var sh = getSheet();
  var last = lastDataRow(sh);
  if (last <= 1) return { ok: false, error: 'Таблица пуста' };

  var rowNum = Number(data.rowIndex || 0);
  if (rowNum < 2 || rowNum > last) rowNum = 0;
  if (rowNum && data.key) {
    var currentKey = String(sh.getRange(rowNum, COL['Ключ'] + 1).getValue());
    if (currentKey && currentKey !== String(data.key)) rowNum = 0;
  }
  if (!rowNum && data.key) {
    var keys = sh.getRange(2, COL['Ключ'] + 1, last - 1, 1).getValues();
    for (var i = keys.length - 1; i >= 0; i--) {
      if (String(keys[i][0]) === String(data.key)) { rowNum = i + 2; break; }
    }
  }
  if (!rowNum) return { ok: false, error: 'Строка не найдена' };

  var row = sh.getRange(rowNum, 1, 1, HEADERS.length).getValues()[0];
  var u = data.updates || {};
  if (u.updatedAt !== undefined) row[COL['Обновлено']] = u.updatedAt;
  if (u.status !== undefined) row[COL['Статус']] = u.status;
  if (u.substitute !== undefined) row[COL['Заменяющий тренер']] = u.substitute;
  if (u.foundBy !== undefined) row[COL['Кто нашёл']] = u.foundBy;
  if (u.foundByPhone !== undefined) row[COL['Телефон закрывшего']] = u.foundByPhone;
  if (u.confirmText !== undefined) row[COL['Текст подтверждения']] = u.confirmText;

  sh.getRange(rowNum, 1, 1, HEADERS.length).setNumberFormat('@').setValues([row]);
  if (row[COL['Начало']]) {
    sh.getRange(rowNum, COL['Начало'] + 1).setNumberFormat('dd.MM.yyyy HH:mm').setValue(row[COL['Начало']]);
  }
  compactRow(sh, rowNum);
  return { ok: true, action: 'updated', rowIndex: rowNum };
}

function createReport(p) {
  var ss = SpreadsheetApp.create(p.title);
  ss.setSpreadsheetTimeZone(TZ);
  var sh = ss.getSheets()[0];
  sh.setName('Заявки');
  var n = p.headers.length;
  var all = [p.headers].concat(p.rows);
  sh.getRange(1, 1, all.length, n).setNumberFormat('@').setValues(all);
  sh.getRange(1, 1, 1, n).setFontWeight('bold').setBackground('#eeeeee');
  sh.setFrozenRows(1);
  p.colors.forEach(function (c, i) {
    if (c) sh.getRange(i + 2, 1, 1, n).setBackground(c);
  });
  sh.getRange(2, n, p.rows.length, 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  sh.autoResizeColumns(1, n - 1);
  sh.setColumnWidth(n, 420);
  var sum = ss.insertSheet('Сводка');
  var w = p.summary.reduce(function (m, r) { return Math.max(m, r.length); }, 1);
  sum.getRange(1, 1, p.summary.length, w).setValues(p.summary);
  sum.getRange(1, 1, p.summary.length, 1).setFontWeight('bold');
  sum.setColumnWidth(1, 330);
  sum.setColumnWidth(2, 600);
  var colors = ['#b7e1cd', '#f4c7c3', '#fff2cc'];
  [3, 4, 5].forEach(function (r, i) { sum.getRange(r, 1).setBackground(colors[i]); });
  [8, 9, 10].forEach(function (r, i) { sum.getRange(r, 1).setBackground(colors[i]); });
  return { url: ss.getUrl(), id: ss.getId() };
}

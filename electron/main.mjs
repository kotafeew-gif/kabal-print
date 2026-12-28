import { app, BrowserWindow, ipcMain, Menu, shell } from 'electron';
import { google } from 'googleapis';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { DOC_EXTENSIONS, pickOrderDocument, readTextFile, escapeHtml } from './documents.mjs';
import { setupUpdater } from './updater.mjs';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SPREADSHEET_ID = '1TZkMbDMhx0XhK3Y-DOS4AgpbakmotaugXEPGKF_xLok';
// Листы заявок: менеджерская программа раскладывает заявки по ГОДУ даты сдачи
// («Печать_2026», «Печать_2027», …). Печатник читает ВСЕ такие листы сразу —
// в декабре работают и по заказам на январь. Базовое имя нужно только как
// фолбэк, когда листа с годом ещё нет.
const BASE_SHEET_TITLE = 'Печать_2026';
const YEAR_SHEET_RE = /^Печать_\d{4}$/;
const KEY_PATH = app.isPackaged
  ? path.join(process.resourcesPath, 'google-key.json')
  : path.join(__dirname, '../credentials/google-key.json');
// Печатники и статусы производства теперь редактируются в настройках программы
// и хранятся в скрытом служебном листе таблицы (см. ниже). Эти списки — только
// значения по умолчанию, пока листа настроек ещё нет.
const DEFAULT_PRINTERS = [
  { key: 'в', label: 'Валера', color: '#c27ba0' },
  { key: 'к', label: 'Андрей', color: '#00ffff' },
  { key: 'm', label: 'Коля', color: '#4a86e8' },
  { key: 'с', label: 'Савелий', color: '#808000' },
];
const DEFAULT_STATUSES = [
  { id: 'Монтаж', label: 'Монтаж', color: '#22c55e' },
  { id: 'Печать', label: 'Печать', color: '#3b82f6' },
  { id: 'На ламинации', label: 'На ламинации', color: '#6b4423' },
  { id: 'На резке', label: 'На резке', color: '#86198f' },
  { id: 'Сборка', label: 'Сборка', color: '#8b5cf6' },
  { id: 'Согласование', label: 'Согласование', color: '#eab308' },
  { id: 'Подряд', label: 'Подряд', color: '#f97316' },
  { id: 'Пока стоп', label: 'Пока стоп', color: '#ef4444' },
];
const SETTINGS_SHEET_TITLE = '__PRINT_SETTINGS__';
const SETTINGS_HEADERS = ['Тип', 'Ключ', 'Название', 'Цвет'];
const SETTINGS_COLUMN_COUNT = SETTINGS_HEADERS.length;
// Метка «заявка готова, но нужна бумага»: чужой печатник нажал «Завершить» на
// заявке владельца без заполненной бумаги (F/G/H). Завершение не происходит —
// метка ложится в скрытый лист и подсвечивает заявку у владельца.
const READY_SHEET_TITLE = '__PRINT_READY__';
const READY_HEADERS = ['Строка', 'Заявка', 'Лист', 'Кто отметил', 'Когда'];
const READY_COLUMN_COUNT = READY_HEADERS.length;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const DONE_COLOR = { red: 1, green: 1, blue: 0 }; // #ffff00

/** #rrggbb → { red, green, blue } в долях 0..1 (формат Google Sheets API). */
function hexToSheetsColor(hex) {
  const h = String(hex || '').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return { red: 0.6, green: 0.6, blue: 0.6 };
  return {
    red: parseInt(h.slice(0, 2), 16) / 255,
    green: parseInt(h.slice(2, 4), 16) / 255,
    blue: parseInt(h.slice(4, 6), 16) / 255,
  };
}

function defaultSettings() {
  return {
    printers: DEFAULT_PRINTERS.map((p) => ({ ...p })),
    statuses: DEFAULT_STATUSES.map((s) => ({ ...s })),
  };
}

/** Строки листа настроек (A2:D) → { printers, statuses }. Пусто → значения по умолчанию. */
function parseSettingsRows(rows) {
  const printers = [];
  const statuses = [];
  for (const row of rows) {
    const type = String(row[0] || '').trim().toLowerCase();
    const key = String(row[1] || '').trim();
    const label = String(row[2] || '').trim();
    const color = String(row[3] || '').trim();
    if (!label) continue;
    const hex = HEX_COLOR_RE.test(color) ? color.toLowerCase() : '#94a3b8';
    if (type === 'printer' && key) {
      if (printers.some((p) => p.key === key || p.label === label)) continue;
      printers.push({ key, label, color: hex });
    } else if (type === 'status') {
      const id = key || label;
      if (statuses.some((s) => s.id === id || s.label === label)) continue;
      statuses.push({ id, label, color: hex });
    }
  }
  if (!printers.length && !statuses.length) return defaultSettings();
  return {
    printers: printers.length ? printers : defaultSettings().printers,
    statuses: statuses.length ? statuses : defaultSettings().statuses,
  };
}

/** Активные печатники: буква → { label, color } для claimRow (цвет в долях 0..1). */
function printerConfigMap(settings) {
  const map = {};
  for (const p of settings.printers) {
    map[p.key] = { label: p.label, color: hexToSheetsColor(p.color), hex: p.color };
  }
  return map;
}

/**
 * Имя из столбца Y → буква печатника. Старые имена из DEFAULT_PRINTERS тоже
 * понимаем: если печатника переименовали или удалили из настроек, уже взятые
 * и завершённые заявки не должны потерять владельца.
 */
function printerNameMap(settings) {
  const map = {};
  for (const p of DEFAULT_PRINTERS) map[p.label] = p.key;
  for (const p of settings.printers) map[p.label] = p.key;
  return map;
}

function knownPrinterKeys(settings) {
  return new Set([...DEFAULT_PRINTERS.map((p) => p.key), ...settings.printers.map((p) => p.key)]);
}

/** Строгая проверка настроек перед записью в лист; бросает Error с текстом для печатника. */
function normalizeSettingsInput(input) {
  if (!input || typeof input !== 'object') throw new Error('Не переданы настройки');
  const rawPrinters = Array.isArray(input.printers) ? input.printers : [];
  const rawStatuses = Array.isArray(input.statuses) ? input.statuses : [];

  const printers = [];
  for (const raw of rawPrinters) {
    const key = String(raw?.key ?? '').trim();
    const label = String(raw?.label ?? '').trim();
    const color = String(raw?.color ?? '').trim();
    if (!label) throw new Error('У каждого печатника должно быть имя');
    if (!key) throw new Error(`У печатника «${label}» не указана буква (столбец J)`);
    if (key.length > 2) throw new Error(`Буква печатника «${label}» — не больше двух символов`);
    if (!HEX_COLOR_RE.test(color)) throw new Error(`Неверный цвет у печатника «${label}»`);
    if (printers.some((p) => p.key === key)) throw new Error(`Буква «${key}» указана у двух печатников`);
    if (printers.some((p) => p.label === label)) throw new Error(`Имя «${label}» указано дважды`);
    printers.push({ key, label, color: color.toLowerCase() });
  }

  const statuses = [];
  for (const raw of rawStatuses) {
    const label = String(raw?.label ?? '').trim();
    const id = String(raw?.id ?? '').trim() || label;
    const color = String(raw?.color ?? '').trim();
    if (!label) throw new Error('У каждого статуса должно быть название');
    if (!HEX_COLOR_RE.test(color)) throw new Error(`Неверный цвет у статуса «${label}»`);
    if (statuses.some((s) => s.id === id)) throw new Error(`Статус «${label}» повторяет ключ «${id}»`);
    if (statuses.some((s) => s.label === label)) throw new Error(`Название «${label}» указано дважды`);
    statuses.push({ id, label, color: color.toLowerCase() });
  }

  if (!printers.length) throw new Error('Нужен хотя бы один печатник');
  if (!statuses.length) throw new Error('Нужен хотя бы один статус');
  return { printers, statuses };
}

/** Создаёт скрытый лист настроек, если его ещё нет, и следит за числом столбцов. */
async function ensureSettingsSheet(sheets) {
  const meta = await getSheetsMeta(sheets);
  const existing = meta.find((item) => item.title === SETTINGS_SHEET_TITLE);

  if (!existing) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId: SPREADSHEET_ID, requestBody: { requests: [
      { addSheet: { properties: { title: SETTINGS_SHEET_TITLE, hidden: true, gridProperties: { rowCount: 100, columnCount: SETTINGS_COLUMN_COUNT } } } },
    ] } });
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `'${SETTINGS_SHEET_TITLE}'!A1:D1`,
      valueInputOption: 'RAW',
      requestBody: { values: [SETTINGS_HEADERS] },
    });
    forgetSheetsMeta();
    return;
  }

  if ((existing.columnCount || 0) < SETTINGS_COLUMN_COUNT) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId: SPREADSHEET_ID, requestBody: { requests: [
      { updateSheetProperties: { properties: { sheetId: existing.sheetId, gridProperties: { columnCount: SETTINGS_COLUMN_COUNT } }, fields: 'gridProperties.columnCount' } },
    ] } });
    forgetSheetsMeta();
  }
  if (existing.hidden === false) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId: SPREADSHEET_ID, requestBody: { requests: [
      { updateSheetProperties: { properties: { sheetId: existing.sheetId, hidden: true }, fields: 'hidden' } },
    ] } });
    forgetSheetsMeta();
  }
}

async function loadSettings(sheets) {
  const meta = await getSheetsMeta(sheets);
  const sheet = meta.find((item) => item.title === SETTINGS_SHEET_TITLE);
  if (!sheet) return defaultSettings();
  try {
    const result = await sheets.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID,
      range: `'${SETTINGS_SHEET_TITLE}'!A2:D`,
    });
    return parseSettingsRows(result.data.values || []);
  } catch {
    // лист могли удалить между запросами — живём на значениях по умолчанию
    forgetSheetsMeta();
    return defaultSettings();
  }
}

async function saveSettings({ settings } = {}) {
  // Валидация ДО обращения к Sheets: кривой ввод не должен трогать лист
  const clean = normalizeSettingsInput(settings);
  const sheets = sheetsClient();
  await ensureSettingsSheet(sheets);
  await sheets.spreadsheets.values.clear({
    spreadsheetId: SPREADSHEET_ID,
    range: `'${SETTINGS_SHEET_TITLE}'!A2:D`,
  });
  const rows = [
    ...clean.printers.map((p) => ['printer', p.key, p.label, p.color]),
    ...clean.statuses.map((s) => ['status', s.id, s.label, s.color]),
  ];
  await sheets.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range: `'${SETTINGS_SHEET_TITLE}'!A2:D${rows.length + 1}`,
    valueInputOption: 'RAW',
    requestBody: { values: rows },
  });
  return { success: true, settings: clean };
}

// ── Метка «заявка готова, но нужна бумага» ───────────────────────────────────
/** Те же правила, что isPaperComplete в src/orderConfig.ts. */
function isPaperCompleteRow(f, g, h) {
  const split = (value) => {
    const text = String(value ?? '').replace(/\r\n/g, '\n').replace(/\n+$/, '');
    if (!text.trim()) return [];
    return text.split('\n').map((line) => line.trim());
  };
  const qty = split(f);
  const density = split(g);
  const color = split(h);
  const rows = Math.max(qty.length, density.length, color.length);
  if (!rows) return false;
  for (let i = 0; i < rows; i += 1) {
    if (!qty[i] || !density[i] || !color[i]) return false;
  }
  return true;
}

function formatLocalDateTime(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Создаёт скрытый лист меток готовности, если его ещё нет. */
async function ensureReadySheet(sheets) {
  const meta = await getSheetsMeta(sheets);
  const existing = meta.find((item) => item.title === READY_SHEET_TITLE);

  if (!existing) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId: SPREADSHEET_ID, requestBody: { requests: [
      { addSheet: { properties: { title: READY_SHEET_TITLE, hidden: true, gridProperties: { rowCount: 1000, columnCount: READY_COLUMN_COUNT } } } },
    ] } });
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `'${READY_SHEET_TITLE}'!A1:E1`,
      valueInputOption: 'RAW',
      requestBody: { values: [READY_HEADERS] },
    });
    forgetSheetsMeta();
    return;
  }

  if ((existing.columnCount || 0) < READY_COLUMN_COUNT) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId: SPREADSHEET_ID, requestBody: { requests: [
      { updateSheetProperties: { properties: { sheetId: existing.sheetId, gridProperties: { columnCount: READY_COLUMN_COUNT } }, fields: 'gridProperties.columnCount' } },
    ] } });
    forgetSheetsMeta();
  }
  if (existing.hidden === false) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId: SPREADSHEET_ID, requestBody: { requests: [
      { updateSheetProperties: { properties: { sheetId: existing.sheetId, hidden: true }, fields: 'hidden' } },
    ] } });
    forgetSheetsMeta();
  }
}

/** Строки листа меток → Map<`лист|строка`, { orderNumber, by, at }>. */
function parseReadyMap(rows) {
  const map = new Map();
  for (const row of rows) {
    const rowNumber = Number.parseInt(String(row[0] || '').trim(), 10);
    if (!rowNumber) continue;
    const orderNumber = String(row[1] || '').trim();
    const sheet = String(row[2] || '').trim() || BASE_SHEET_TITLE;
    const by = String(row[3] || '').trim();
    const at = String(row[4] || '').trim();
    if (!by) continue;
    map.set(`${sheet}|${rowNumber}`, { orderNumber, by, at });
  }
  return map;
}

/** Записать/обновить метку для строки (одна строка на лист+строку). */
async function setReadyMark(sheets, sheetTitle, rowNumber, orderNumber, by, at) {
  await ensureReadySheet(sheets);
  const existing = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: `'${READY_SHEET_TITLE}'!A:E` });
  const rows = existing.data.values || [];
  const index = rows.findIndex((item, i) => i > 0
    && Number.parseInt(String(item[0] || '').trim(), 10) === rowNumber
    && (String(item[2] || '').trim() || BASE_SHEET_TITLE) === sheetTitle);
  const values = [[String(rowNumber), String(orderNumber), sheetTitle, by, at]];
  if (index === -1) {
    await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: `'${READY_SHEET_TITLE}'!A:E`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values },
    });
  } else {
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `'${READY_SHEET_TITLE}'!A${index + 1}:E${index + 1}`,
      valueInputOption: 'RAW',
      requestBody: { values },
    });
  }
}

/** Снять метку готовности (заявка завершена, отменена или строка переиспользована). */
async function clearReadyMark(sheets, sheetTitle, rowNumber) {
  const title = String(sheetTitle || '').trim() || BASE_SHEET_TITLE;
  try {
    const meta = await getSheetsMeta(sheets);
    if (!meta.some((item) => item.title === READY_SHEET_TITLE)) return;
    const existing = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: `'${READY_SHEET_TITLE}'!A:E` });
    const rows = existing.data.values || [];
    const index = rows.findIndex((item, i) => i > 0
      && Number.parseInt(String(item[0] || '').trim(), 10) === rowNumber
      && (String(item[2] || '').trim() || BASE_SHEET_TITLE) === title);
    if (index === -1) return;
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `'${READY_SHEET_TITLE}'!A${index + 1}:E${index + 1}`,
      valueInputOption: 'RAW',
      requestBody: { values: [['', '', '', '', '']] },
    });
  } catch {
    // листа нет — снимать нечего
  }
}

/**
 * Отметить чужую заявку как «готова, но нужна бумага». Завершение при этом не
 * происходит: метка подсвечивает заявку у владельца, который заполнит бумагу и
 * закроет её. Если бумага уже заполнена — завершать можно сразу (ошибка-подсказка).
 */
async function markOrderReady({ rowNumber, orderNumber, sheet, printer }) {
  const row = Number.parseInt(String(rowNumber || ''), 10);
  const caller = String(printer || '').trim();
  const orderNumberClean = String(orderNumber || '').trim();
  if (!row || row < 2) throw new Error('Неверный номер строки');
  if (!caller || caller.length > 2) throw new Error('Не выбран печатник');

  const sheets = sheetsClient();
  const settings = await loadSettings(sheets);
  if (!printerConfigMap(settings)[caller]) throw new Error('Неизвестный печатник');
  const meta = await getSheetsMeta(sheets);
  const target = resolveOrderSheet(meta, sheet);

  const current = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `'${target.title}'!A${row}:Y${row}`,
  });
  const cells = current.data.values?.[0] || [];
  const sheetNumber = String(cells[0] || '').trim();
  if (orderNumberClean && sheetNumber && sheetNumber !== orderNumberClean) {
    throw new Error('Заявка в строке уже другая — обновите список');
  }
  const yValue = String(cells[24] || '').trim();
  if (yValue === 'Готово') throw new Error('Заявка уже завершена');
  const nameToKey = printerNameMap(settings);
  const knownKeys = knownPrinterKeys(settings);
  let ownerKey = String(cells[9] || '').trim();
  if (!knownKeys.has(ownerKey)) ownerKey = nameToKey[yValue] || ownerKey;
  if (!ownerKey || yValue === 'не в работе') throw new Error('Заявка ещё не взята в работу');
  if (ownerKey === caller) throw new Error('Это ваша заявка — заполните бумагу и завершите её');
  if (isPaperCompleteRow(cells[5], cells[6], cells[7])) {
    throw new Error('Данные по бумаге заполнены — заявку можно завершить сразу');
  }

  const at = formatLocalDateTime();
  await setReadyMark(sheets, target.title, row, orderNumberClean || sheetNumber, caller, at);
  return { success: true, readyBy: caller, readyAt: at };
}

/**
 * Снять метку «готова, но нужна бумага» вручную — на случай, если нажали
 * «Готово» случайно. Снимать может любой печатник; снимаем только метку,
 * относящуюся к той же заявке (номер сверяется, чтобы не задеть новую заявку
 * в переиспользованной строке).
 */
async function unmarkOrderReady({ rowNumber, orderNumber, sheet }) {
  const row = Number.parseInt(String(rowNumber || ''), 10);
  if (!row || row < 2) throw new Error('Неверный номер строки');
  const orderNumberClean = String(orderNumber || '').trim();
  const sheets = sheetsClient();
  const meta = await getSheetsMeta(sheets);
  const target = resolveOrderSheet(meta, sheet);
  if (!meta.some((item) => item.title === READY_SHEET_TITLE)) return { success: true, cleared: false };
  const existing = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: `'${READY_SHEET_TITLE}'!A:E` });
  const rows = existing.data.values || [];
  const index = rows.findIndex((item, i) => i > 0
    && Number.parseInt(String(item[0] || '').trim(), 10) === row
    && (String(item[2] || '').trim() || BASE_SHEET_TITLE) === target.title
    && (!orderNumberClean || !String(item[1] || '').trim() || String(item[1] || '').trim() === orderNumberClean));
  if (index === -1) return { success: true, cleared: false };
  await sheets.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range: `'${READY_SHEET_TITLE}'!A${index + 1}:E${index + 1}`,
    valueInputOption: 'RAW',
    requestBody: { values: [['', '', '', '', '']] },
  });
  return { success: true, cleared: true };
}

// Статусы производства («Подряд», «Монтаж», …) хранятся в отдельном служебном
// листе. Основной лист Печать_2026 не трогаем: там своя структура, а столбец Z
// занят брошью менеджерской программы. Ключ записи — номер строки + номер
// заявки, поэтому при переиспользовании строки под новый заказ старый статус
// не «прилипает».
const STATUS_SHEET_TITLE = '__PRINT_STATUS__';
// Четвёртый столбец — лист заявки: номера строк в «Печать_2026» и «Печать_2027»
// совпадают, и без листа статус строки 5 из одного года «прилипал» бы к другому.
const STATUS_HEADERS = ['Строка', 'Заявка', 'Статус', 'Лист'];
const STATUS_COLUMN_COUNT = STATUS_HEADERS.length;

function sheetsClient() {
  const auth = new google.auth.GoogleAuth({ keyFile: KEY_PATH, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  return google.sheets({ version: 'v4', auth });
}

const COL_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z'];
const LAST_COL_INDEX = COL_LETTERS.length; // 26 => A..Z

// Paints A..Z of one row. If the whole range is rejected (protected ranges),
// falls back to painting column by column and reports which ones were skipped.
async function paintRow(sheets, sheetId, rowNumber, color) {
  try {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId: SPREADSHEET_ID, requestBody: { requests: [
      { repeatCell: { range: { sheetId, startRowIndex: rowNumber - 1, endRowIndex: rowNumber, startColumnIndex: 0, endColumnIndex: LAST_COL_INDEX }, cell: { userEnteredFormat: { backgroundColor: color } }, fields: 'userEnteredFormat.backgroundColor' } },
    ] } });
    return [];
  } catch (e) {
    const skipped = [];
    for (let col = 0; col < COL_LETTERS.length; col++) {
      try {
        await sheets.spreadsheets.batchUpdate({ spreadsheetId: SPREADSHEET_ID, requestBody: { requests: [
          { repeatCell: { range: { sheetId, startRowIndex: rowNumber - 1, endRowIndex: rowNumber, startColumnIndex: col, endColumnIndex: col + 1 }, cell: { userEnteredFormat: { backgroundColor: color } }, fields: 'userEnteredFormat.backgroundColor' } },
        ] } });
      } catch {
        skipped.push(COL_LETTERS[col]);
      }
    }
    if (skipped.length) console.warn('KabalPrint: protected columns skipped:', skipped.join(', '));
    return skipped;
  }
}

// ── Метаданные таблицы: один запрос на 10 минут, а не на каждый тик ──────────
// Таблица опрашивается раз в 15 секунд. Пока на каждый тик уходило ТРИ запроса
// (метаданные + значения + статусы), второй лист заявок удвоил бы нагрузку и
// упёрся в лимит Google: у всех печатников один сервисный аккаунт, а чтений
// разрешено 60 в минуту. Поэтому метаданные кэшируются, а все диапазоны
// (оба листа заявок + служебный лист статусов) читаются ОДНИМ batchGet.
const META_TTL_MS = 10 * 60 * 1000;
let sheetsMetaCache = null; // { at: number, sheets: [{ title, sheetId, columnCount }] }

async function getSheetsMeta(sheets, opts = {}) {
  const now = Date.now();
  if (!opts.force && sheetsMetaCache && now - sheetsMetaCache.at < META_TTL_MS) return sheetsMetaCache.sheets;
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID, includeGridData: false });
  const list = (meta.data.sheets || []).map((item) => ({
    title: String(item.properties?.title || ''),
    sheetId: item.properties?.sheetId,
    columnCount: item.properties?.gridProperties?.columnCount ?? 0,
    hidden: Boolean(item.properties?.hidden),
  }));
  sheetsMetaCache = { at: now, sheets: list };
  return list;
}

function forgetSheetsMeta() {
  sheetsMetaCache = null;
}

/** Лист для записи по его названию: иначе понятная ошибка, а не молчаливый откат. */
function resolveOrderSheet(list, sheetTitle) {
  const title = String(sheetTitle || '').trim() || BASE_SHEET_TITLE;
  const found = list.find((item) => item.title === title);
  if (!found) throw new Error(`Лист «${title}» не найден в Google Таблице`);
  return found;
}

/** Листы заявок по годам (Печать_2026, Печать_2027, …); пусто — базовый лист. */
function orderSheetTitles(list) {
  const titles = list.filter((item) => YEAR_SHEET_RE.test(item.title)).map((item) => item.title).sort();
  if (!titles.length) titles.push(BASE_SHEET_TITLE);
  return titles;
}

async function getOrders() {
  const sheets = sheetsClient();

  const readAll = async (forceMeta) => {
    const meta = await getSheetsMeta(sheets, { force: Boolean(forceMeta) });
    const titles = orderSheetTitles(meta);
    const hasStatusSheet = meta.some((item) => item.title === STATUS_SHEET_TITLE);
    // Настройки печатников и статусов читаем ТЕМ ЖЕ batchGet — ноль лишних запросов
    const hasSettingsSheet = meta.some((item) => item.title === SETTINGS_SHEET_TITLE);
    const hasReadySheet = meta.some((item) => item.title === READY_SHEET_TITLE);
    const ranges = titles.map((title) => `'${title}'!A:Y`);
    if (hasStatusSheet) ranges.push(`'${STATUS_SHEET_TITLE}'!A2:D`);
    if (hasSettingsSheet) ranges.push(`'${SETTINGS_SHEET_TITLE}'!A2:D`);
    if (hasReadySheet) ranges.push(`'${READY_SHEET_TITLE}'!A2:E`);
    const result = await sheets.spreadsheets.values.batchGet({ spreadsheetId: SPREADSHEET_ID, ranges });
    return { meta, titles, hasStatusSheet, hasSettingsSheet, hasReadySheet, valueRanges: result.data.valueRanges || [] };
  };

  let data;
  try {
    data = await readAll(false);
  } catch (error) {
    // Лист могли переименовать или добавить прямо сейчас — кэш метаданных
    // устарел, пробуем ещё раз со свежими метаданными.
    forgetSheetsMeta();
    data = await readAll(true);
  }

  const statusValues = data.hasStatusSheet
    ? data.valueRanges[data.titles.length]?.values || []
    : [];
  const statusMap = parseStatusMap(statusValues);

  const settingsRange = data.hasSettingsSheet
    ? data.valueRanges.find((range) => String(range.range || '').includes(SETTINGS_SHEET_TITLE))
    : null;
  const settings = data.hasSettingsSheet
    ? parseSettingsRows(settingsRange?.values || [])
    : defaultSettings();
  const readyRange = data.hasReadySheet
    ? data.valueRanges.find((range) => String(range.range || '').includes(READY_SHEET_TITLE))
    : null;
  const readyMap = data.hasReadySheet ? parseReadyMap(readyRange?.values || []) : new Map();
  const nameToKey = printerNameMap(settings);
  const knownKeys = knownPrinterKeys(settings);

  const orders = [];
  data.titles.forEach((title, sheetIndex) => {
    const sheetId = data.meta.find((item) => item.title === title)?.sheetId;
    const rows = data.valueRanges[sheetIndex]?.values || [];
    rows.forEach((row, index) => {
      const rowNumber = index + 1;
      const orderNumber = String(row[0] || '').trim();
      if (!orderNumber) return;
      const yValue = String(row[24] || '').trim();
      const isCompleted = yValue === 'Готово';
      let printerKey = nameToKey[yValue] || '';
      // Имя в Y не из настроек (печатника переименовали или удалили), а заявка
      // взята/завершена — буква печатника осталась в J, берём её.
      if (!printerKey && yValue && yValue !== 'не в работе') {
        const jLetter = String(row[9] || '').trim();
        if (knownKeys.has(jLetter)) printerKey = jLetter;
      }
      // Статус принимаем только если он записан для этой же заявки и ЭТОГО листа —
      // иначе строка уже переиспользована под новый заказ и статус устарел
      const statusEntry = statusMap.get(`${title}|${rowNumber}`);
      const status = statusEntry && (!statusEntry.orderNumber || statusEntry.orderNumber === orderNumber)
        ? statusEntry.status
        : '';
      const readyEntry = readyMap.get(`${title}|${rowNumber}`);
      const ready = readyEntry && (!readyEntry.orderNumber || readyEntry.orderNumber === orderNumber)
        ? readyEntry
        : null;
      orders.push({
        rowNumber,
        sheet: title,
        orderNumber,
        client: String(row[1] || '').trim(),
        created: String(row[2] || '').trim(),
        deadline: String(row[3] || '').trim(),
        tz: String(row[4] || '').trim(),
        paperQuantity: String(row[5] || '').trim(),
        paperType: String(row[6] || '').trim(),
        colorMode: String(row[7] || '').trim(),
        note: String(row[8] || '').trim(),
        printer: printerKey,
        manager: String(row[10] || '').trim(),
        completed: isCompleted,
        status,
        // Столбец X (индекс 23) — пометка менеджерской программы о правках заявки.
        // Только читаем: KabalPrint в X не пишет никогда (J, Y, F–I — его столбцы).
        editMark: String(row[23] || '').trim(),
        // Метка «готова, но нужна бумага» (скрытый лист __PRINT_READY__)
        readyBy: ready?.by || '',
        readyAt: ready?.at || '',
        sheetId,
      });
    });
  });
  return { orders: orders.filter((order) => order.orderNumber && order.tz), settings };
}

/**
 * Лист со статусами может отсутствовать — тогда статусов ещё не выставляли.
 * Старый лист знал только три столбца (Строка/Заявка/Статус), поэтому при
 * первом же обращении сетка расширяется на «Лист»: без него статусы разных
 * годов ссылались бы на одну и ту же строку.
 */
async function ensureStatusSheet(sheets) {
  const meta = await getSheetsMeta(sheets);
  const existing = meta.find((item) => item.title === STATUS_SHEET_TITLE);

  if (!existing) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId: SPREADSHEET_ID, requestBody: { requests: [
      { addSheet: { properties: { title: STATUS_SHEET_TITLE, gridProperties: { rowCount: 1000, columnCount: STATUS_COLUMN_COUNT } } } },
    ] } });
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `'${STATUS_SHEET_TITLE}'!A1:D1`,
      valueInputOption: 'RAW',
      requestBody: { values: [STATUS_HEADERS] },
    });
    forgetSheetsMeta();
    return;
  }

  if ((existing.columnCount || 0) < STATUS_COLUMN_COUNT) {
    await sheets.spreadsheets.batchUpdate({ spreadsheetId: SPREADSHEET_ID, requestBody: { requests: [
      { updateSheetProperties: { properties: { sheetId: existing.sheetId, gridProperties: { columnCount: STATUS_COLUMN_COUNT } }, fields: 'gridProperties.columnCount' } },
    ] } });
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `'${STATUS_SHEET_TITLE}'!D1`,
      valueInputOption: 'RAW',
      requestBody: { values: [['Лист']] },
    });
    forgetSheetsMeta();
  }
}

/**
 * Статусы из строк листа → Map<`лист|строка`, { orderNumber, status }>.
 * Старые записи без четвёртого столбца относятся к базовому листу — они
 * появились до разделения заявок по годам.
 */
function parseStatusMap(rows) {
  const map = new Map();
  for (const row of rows) {
    const rowNumber = Number.parseInt(String(row[0] || '').trim(), 10);
    const status = String(row[2] || '').trim();
    if (!rowNumber || !status) continue;
    const sheet = String(row[3] || '').trim() || BASE_SHEET_TITLE;
    map.set(`${sheet}|${rowNumber}`, { orderNumber: String(row[1] || '').trim(), status });
  }
  return map;
}

async function setOrderStatus({ rowNumber, orderNumber, status, sheet }) {
  const row = Number.parseInt(String(rowNumber || ''), 10);
  if (!row || row < 2) throw new Error('Неверный номер строки');
  const value = String(status || '').trim();
  const order = String(orderNumber || '').trim();
  const sheetTitle = String(sheet || '').trim() || BASE_SHEET_TITLE;
  const sheets = sheetsClient();
  await ensureStatusSheet(sheets);

  const existing = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: `'${STATUS_SHEET_TITLE}'!A:D` });
  const rows = existing.data.values || [];
  const index = rows.findIndex((item, i) => i > 0
    && Number.parseInt(String(item[0] || '').trim(), 10) === row
    && (String(item[3] || '').trim() || BASE_SHEET_TITLE) === sheetTitle);
  const values = [[String(row), order, value, sheetTitle]];

  if (index === -1) {
    await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: `'${STATUS_SHEET_TITLE}'!A:D`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values },
    });
  } else {
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `'${STATUS_SHEET_TITLE}'!A${index + 1}:D${index + 1}`,
      valueInputOption: 'RAW',
      requestBody: { values },
    });
  }
  return { success: true };
}

/** Сбрасывает статус строки (при отказе от заявки статус уже неактуален). */
async function clearOrderStatus(sheets, sheetTitle, rowNumber) {
  const title = String(sheetTitle || '').trim() || BASE_SHEET_TITLE;
  try {
    const existing = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: `'${STATUS_SHEET_TITLE}'!A:D` });
    const rows = existing.data.values || [];
    const index = rows.findIndex((item, i) => i > 0
      && Number.parseInt(String(item[0] || '').trim(), 10) === rowNumber
      && (String(item[3] || '').trim() || BASE_SHEET_TITLE) === title);
    if (index === -1) return;
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `'${STATUS_SHEET_TITLE}'!A${index + 1}:D${index + 1}`,
      valueInputOption: 'RAW',
      requestBody: { values: [['', '', '', '']] },
    });
  } catch {
    // листа нет — чистить нечего
  }
}

/**
 * Взятие одной строки: буква печатника в J, имя в Y, заливка A..Z цветом печатника.
 * Возвращает { ok, error?, skipped } — вызывается и одиночным, и пакетным взятием,
 * чтобы правила проверки владельца были ровно одни.
 */
async function claimRow(sheets, sheet, rowNumber, printer, config, nameToKey) {
  const sheetId = sheet.sheetId;
  const current = await sheets.spreadsheets.values.get({ spreadsheetId: SPREADSHEET_ID, range: `'${sheet.title}'!Y${rowNumber}` });
  const ownerName = String(current.data.values?.[0]?.[0] || '').trim();
  if (ownerName === 'Готово') return { ok: false, error: 'Заявка уже завершена', skipped: [] };
  // Имя в Y → буква печатника (карта из настроек + старые имена по умолчанию).
  // Незнакомое имя — тоже «уже взята»: не перезаписываем чужую заявку.
  const ownerKey = (nameToKey && nameToKey[ownerName]) || '';
  if (ownerKey && ownerKey !== printer) return { ok: false, error: `Заявка уже взята: ${ownerName}`, skipped: [] };
  if (!ownerKey && ownerName && ownerName !== 'не в работе') {
    return { ok: false, error: `Заявка уже взята: ${ownerName}`, skipped: [] };
  }

  // Critical: write printer letter to J and name to Y
  await sheets.spreadsheets.batchUpdate({ spreadsheetId: SPREADSHEET_ID, requestBody: { requests: [
    { updateCells: { start: { sheetId, rowIndex: rowNumber - 1, columnIndex: 9 }, rows: [{ values: [{ userEnteredValue: { stringValue: printer } }] }], fields: 'userEnteredValue' } },
    { updateCells: { start: { sheetId, rowIndex: rowNumber - 1, columnIndex: 24 }, rows: [{ values: [{ userEnteredValue: { stringValue: config.label }, userEnteredFormat: { backgroundColor: config.color } }] }], fields: 'userEnteredValue,userEnteredFormat.backgroundColor' } },
  ] } });

  // Paint row A-Z with printer color; protected columns are skipped and reported
  const skipped = await paintRow(sheets, sheetId, rowNumber, config.color);
  return { ok: true, skipped };
}

async function claimOrder({ rowNumber, printer, sheet }) {
  // Дешёвая проверка до обращения к Sheets (используется и в пробах)
  if (!printer || typeof printer !== 'string' || printer.length > 2) throw new Error('Неизвестный печатник');
  const sheets = sheetsClient();
  const settings = await loadSettings(sheets);
  const config = printerConfigMap(settings)[printer];
  if (!config) throw new Error('Неизвестный печатник');
  const meta = await getSheetsMeta(sheets);
  const target = resolveOrderSheet(meta, sheet);

  const result = await claimRow(sheets, target, rowNumber, printer, config, printerNameMap(settings));
  if (!result.ok) return { success: false, error: result.error };
  const warning = result.skipped.length
    ? `Заявка взята. Не удалось покрасить защищённые столбцы: ${result.skipped.join(', ')}`
    : '';
  return { success: true, warning };
}

/**
 * Пакетное взятие: у заказчика часто несколько заявок сразу. Мета листа и клиент
 * Sheets берутся один раз, строки обрабатываются по очереди; занятые/завершённые
 * не роняют весь пакет — они возвращаются в failed.
 *
 * Строки приходят парами «лист + номер строки»: выделить можно заявки из разных
 * годов (в декабре работают и по 2026, и по 2027), а номер строки в разных листах
 * совпадает. Старый формат { rowNumbers } поддерживается — это базовый лист.
 */
async function claimOrders({ targets, rowNumbers, printer }) {
  if (!printer || typeof printer !== 'string' || printer.length > 2) throw new Error('Неизвестный печатник');

  const source = Array.isArray(targets)
    ? targets
    : (Array.isArray(rowNumbers) ? rowNumbers : []).map((value) => ({ rowNumber: value }));
  const rows = source
    .map((item) => ({
      rowNumber: Number.parseInt(String(item?.rowNumber ?? ''), 10),
      sheet: String(item?.sheet || '').trim() || BASE_SHEET_TITLE,
    }))
    .filter((item) => Number.isFinite(item.rowNumber) && item.rowNumber >= 2);
  if (!rows.length) return { success: false, error: 'Не выбрано ни одной заявки' };

  const sheets = sheetsClient();
  const settings = await loadSettings(sheets);
  const config = printerConfigMap(settings)[printer];
  if (!config) throw new Error('Неизвестный печатник');
  const meta = await getSheetsMeta(sheets);
  const nameToKey = printerNameMap(settings);

  const claimed = [];
  const failed = [];
  const skippedCols = [];
  for (const target of rows) {
    try {
      const sheet = resolveOrderSheet(meta, target.sheet);
      const result = await claimRow(sheets, sheet, target.rowNumber, printer, config, nameToKey);
      if (!result.ok) {
        failed.push({ rowNumber: target.rowNumber, sheet: target.sheet, error: result.error });
        continue;
      }
      claimed.push({ rowNumber: target.rowNumber, sheet: target.sheet });
      if (result.skipped.length) skippedCols.push(`${target.sheet}, строка ${target.rowNumber}: ${result.skipped.join(', ')}`);
    } catch (error) {
      failed.push({ rowNumber: target.rowNumber, sheet: target.sheet, error: error.message });
    }
  }

  const warning = skippedCols.length
    ? `Не удалось покрасить защищённые столбцы (строка — столбцы): ${skippedCols.join('; ')}`
    : '';
  return { success: true, claimed, failed, warning };
}

async function completeOrder({ rowNumber, orderNumber, sheet, printer, paperQty, paperDensity, colorMode, postpress }) {
  const row = Number.parseInt(String(rowNumber || ''), 10);
  if (!row || row < 2) throw new Error('Неверный номер строки');
  const sheets = sheetsClient();
  const meta = await getSheetsMeta(sheets);
  const target = resolveOrderSheet(meta, sheet);
  const sheetId = target.sheetId;
  if (!sheetId && sheetId !== 0) throw new Error(`Лист «${target.title}» не найден в Google Таблице`);
  rowNumber = row;

  // Чужую заявку можно завершить только с полностью заполненной бумагой (F/G/H):
  // иначе завершение не происходит — владелец заполнит бумагу и закроет заявку.
  const settings = await loadSettings(sheets);
  const current = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `'${target.title}'!A${row}:Y${row}`,
  });
  const cells = current.data.values?.[0] || [];
  const sheetNumber = String(cells[0] || '').trim();
  if (orderNumber && sheetNumber && sheetNumber !== String(orderNumber).trim()) {
    throw new Error('Заявка в строке уже другая — обновите список');
  }
  const yValue = String(cells[24] || '').trim();
  if (yValue === 'Готово') throw new Error('Заявка уже завершена');
  const nameToKey = printerNameMap(settings);
  const knownKeys = knownPrinterKeys(settings);
  let ownerKey = String(cells[9] || '').trim();
  if (!knownKeys.has(ownerKey)) ownerKey = nameToKey[yValue] || ownerKey;
  const caller = String(printer || '').trim();
  if (caller && ownerKey && ownerKey !== caller && !isPaperCompleteRow(cells[5], cells[6], cells[7])) {
    throw new Error('В заявке не заполнены все данные по бумаге (F/G/H) — чужую заявку завершить нельзя');
  }

  // F=5 кол-во листов, G=6 плотность/тип бумаги, H=7 цветность, I=8 послепечатные работы.
  // Пустые значения не пишем — чтобы не затереть уже заполненные ячейки.
  const filled = [
    { col: 5, value: paperQty },
    { col: 6, value: paperDensity },
    { col: 7, value: colorMode },
    { col: 8, value: postpress },
  ].filter((f) => f.value !== undefined && f.value !== null && String(f.value).trim() !== '');

  const requests = filled.map((f) => ({
    updateCells: {
      start: { sheetId, rowIndex: rowNumber - 1, columnIndex: f.col },
      rows: [{ values: [{ userEnteredValue: { stringValue: String(f.value) } }] }],
      fields: 'userEnteredValue',
    },
  }));
  // Статус «Готово» в Y
  requests.push({
    updateCells: {
      start: { sheetId, rowIndex: rowNumber - 1, columnIndex: 24 },
      rows: [{ values: [{ userEnteredValue: { stringValue: 'Готово' } }] }],
      fields: 'userEnteredValue',
    },
  });

  await sheets.spreadsheets.batchUpdate({ spreadsheetId: SPREADSHEET_ID, requestBody: { requests } });

  const skipped = await paintRow(sheets, sheetId, rowNumber, DONE_COLOR);
  // Заявка завершена — метка «готова, но нужна бумага» больше не нужна
  await clearReadyMark(sheets, target.title, rowNumber);
  const warning = skipped.length
    ? `Заявка завершена. Не удалось покрасить защищённые столбцы: ${skipped.join(', ')}`
    : '';
  return { success: true, warning };
}

// Запись использованной бумаги (F = кол-во листов, G = плотность/тип,
// H = цветность) без завершения заявки. Печатник фиксирует расход бумаги прямо
// из карточки, не дожидаясь окна завершения. Статус (Y), печатник (J) и заливка
// строки НЕ меняются. Несколько видов бумаги — несколько строк, склеенных
// переводом строки, как в completeOrder: массивы qty/density/color идут
// параллельно по строкам, поэтому у каждой бумаги своя цветность.
async function savePaperQty({ rowNumber, sheet, paperQty, paperDensity, paperColor }) {
  // Валидация ДО sheetsClient() — чтобы проба падала до обращения к Sheets
  const row = Number(rowNumber);
  if (!Number.isInteger(row) || row < 2) throw new Error('Некорректный номер строки');
  const qty = String(paperQty ?? '');
  const density = String(paperDensity ?? '');
  const color = String(paperColor ?? '');
  if (!qty.trim() && !density.trim() && !color.trim()) throw new Error('Укажите количество бумаги');

  const sheets = sheetsClient();
  const meta = await getSheetsMeta(sheets);
  const target = resolveOrderSheet(meta, sheet);
  const sheetId = target.sheetId;

  // F = 5 «Кол-во листов бумаги», G = 6 «Плотность / тип бумаги», H = 7 «Цветность».
  // Ячейки перезаписываются тем, что в редакторе карточки: пустая строка — это
  // намеренная очистка значения печатником, а не «нет данных» (как при завершении).
  const cells = [
    { col: 5, value: qty },
    { col: 6, value: density },
    { col: 7, value: color },
  ];

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: SPREADSHEET_ID,
    requestBody: {
      requests: cells.map((c) => ({
        updateCells: {
          start: { sheetId, rowIndex: row - 1, columnIndex: c.col },
          rows: [{ values: [{ userEnteredValue: { stringValue: c.value } }] }],
          fields: 'userEnteredValue',
        },
      })),
    },
  });
  return { success: true };
}

async function unclaimOrder({ rowNumber, sheet }) {
  const sheets = sheetsClient();
  const meta = await getSheetsMeta(sheets);
  const target = resolveOrderSheet(meta, sheet);
  const sheetId = target.sheetId;
  if (!sheetId && sheetId !== 0) throw new Error(`Лист «${target.title}» не найден в Google Таблице`);
  const WHITE = { red: 1, green: 1, blue: 1 };
  // Critical: clear J and reset Y
  await sheets.spreadsheets.batchUpdate({ spreadsheetId: SPREADSHEET_ID, requestBody: { requests: [
    { updateCells: { start: { sheetId, rowIndex: rowNumber - 1, columnIndex: 9 }, rows: [{ values: [{ userEnteredValue: { stringValue: '' } }] }], fields: 'userEnteredValue' } },
    { updateCells: { start: { sheetId, rowIndex: rowNumber - 1, columnIndex: 24 }, rows: [{ values: [{ userEnteredValue: { stringValue: 'не в работе' }, userEnteredFormat: { backgroundColor: WHITE } }] }], fields: 'userEnteredValue,userEnteredFormat.backgroundColor' } },
  ] } });

  // Clear row A-K background; protected columns are skipped
  await paintRow(sheets, sheetId, rowNumber, WHITE);
  // Заявка вернулась в свободные — статус производства больше не актуален
  await clearOrderStatus(sheets, target.title, rowNumber);
  // …и метка «готова, но нужна бумага» тоже
  await clearReadyMark(sheets, target.title, rowNumber);
  return { success: true };
}

// ─────────────────────────────────────────────────────────────────────────────
// Печать ТЗ из папки заказа.
// Программа менеджеров кладёт в папку заказа текстовый документ с полной
// техкартой. Печатаем именно его, а не сгенерированное представление.
// ─────────────────────────────────────────────────────────────────────────────

/** Печатает текстовый файл через скрытое окно — без внешних программ. */
async function printTextFile(filePath, title) {
  const text = await readTextFile(filePath);
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  @page { size: A4; margin: 12mm; }
  body { font-family: "Segoe UI", Arial, sans-serif; font-size: 11pt; color: #000; margin: 0; }
  pre { white-space: pre-wrap; word-wrap: break-word; font-family: "Consolas", "Courier New", monospace; font-size: 10.5pt; line-height: 1.35; margin: 0; }
</style></head><body><pre>${escapeHtml(text)}</pre></body></html>`;

  const tmpFile = path.join(os.tmpdir(), `kabal-print-${Date.now()}.html`);
  await fs.writeFile(tmpFile, html, 'utf8');

  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: { offscreen: false, sandbox: true },
  });

  try {
    await win.loadFile(tmpFile);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const printed = await new Promise((resolve) => {
      win.webContents.print({ silent: false, printBackground: true }, (ok, reason) => resolve({ ok, reason }));
    });
    return printed;
  } finally {
    if (!win.isDestroyed()) win.destroy();
    fs.unlink(tmpFile).catch(() => {});
  }
}

/** Печатает готовую HTML-страницу (раскрой для резчика) через скрытое окно. */
async function printCutLayout({ html, title }) {
  const markup = String(html || '');
  if (!markup.trim()) return { success: false, error: 'Пустой документ раскроя' };

  const tmpFile = path.join(os.tmpdir(), `kabal-cut-${Date.now()}.html`);
  await fs.writeFile(tmpFile, markup, 'utf8');

  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: { offscreen: false, sandbox: true },
  });

  try {
    await win.loadFile(tmpFile);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const printed = await new Promise((resolve) => {
      win.webContents.print({ silent: false, printBackground: true }, (ok, reason) => resolve({ ok, reason }));
    });
    if (!printed.ok) {
      return { success: false, error: `Печать отменена или не удалась: ${printed.reason || ''}`.trim() };
    }
    return { success: true, printedTitle: String(title || '') };
  } finally {
    if (!win.isDestroyed()) win.destroy();
    fs.unlink(tmpFile).catch(() => {});
  }
}

/** Печатает документ Word/PDF системным обработчиком (глагол Print). */
async function printWithShell(filePath) {
  const escaped = filePath.replace(/'/g, "''");
  await execFileAsync('powershell', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `Start-Process -FilePath '${escaped}' -Verb Print`,
  ], { windowsHide: true, timeout: 60000 });
}

async function printOrderDocument({ folderPath, orderNumber }) {
  const target = String(folderPath || '').trim();
  if (!target) return { success: false, error: 'В ТЗ заявки не указан путь к папке' };
  if (/^https?:\/\//i.test(target)) {
    return { success: false, error: 'Интернет-ссылка не содержит локального файла техкарты', noDocument: true };
  }

  let entries;
  try {
    entries = await fs.readdir(target, { withFileTypes: true });
  } catch (error) {
    return { success: false, error: `Не удалось открыть папку: ${error.message}` };
  }

  const doc = pickOrderDocument(entries, orderNumber);
  if (!doc) {
    return { success: false, error: 'В папке заявки не найден файл техкарты', noDocument: true };
  }

  const fullPath = path.join(target, doc.name);
  const ext = path.extname(doc.name).toLowerCase();

  try {
    if (ext === '.txt') {
      const result = await printTextFile(fullPath, doc.name);
      if (!result.ok) return { success: false, error: `Печать отменена или не удалась: ${result.reason || ''}`.trim(), printedFile: doc.name };
      return { success: true, printedFile: doc.name };
    }
    if (ext === '.html' || ext === '.htm') {
      const win = new BrowserWindow({ show: false, width: 900, height: 1200 });
      try {
        await win.loadFile(fullPath);
        await new Promise((resolve) => setTimeout(resolve, 300));
        const printed = await new Promise((resolve) => {
          win.webContents.print({ silent: false, printBackground: true }, (ok, reason) => resolve({ ok, reason }));
        });
        if (!printed.ok) return { success: false, error: `Печать не удалась: ${printed.reason || ''}`.trim(), printedFile: doc.name };
        return { success: true, printedFile: doc.name };
      } finally {
        if (!win.isDestroyed()) win.destroy();
      }
    }
    await printWithShell(fullPath);
    return { success: true, printedFile: doc.name };
  } catch (error) {
    return { success: false, error: `Не удалось напечатать «${doc.name}»: ${error.message}`, printedFile: doc.name };
  }
}

ipcMain.handle('load-orders', async () => { try { const data = await getOrders(); return { success: true, orders: data.orders, settings: data.settings }; } catch (error) { return { success: false, error: error.message }; } });
ipcMain.handle('save-settings', async (_event, data) => { try { return await saveSettings(data || {}); } catch (error) { return { success: false, error: error.message }; } });
ipcMain.handle('claim-order', async (_event, data) => { try { return await claimOrder(data); } catch (error) { return { success: false, error: error.message }; } });
ipcMain.handle('claim-orders', async (_event, data) => { try { return await claimOrders(data || {}); } catch (error) { return { success: false, error: error.message }; } });
ipcMain.handle('unclaim-order', async (_event, data) => { try { return await unclaimOrder(data); } catch (error) { return { success: false, error: error.message }; } });
ipcMain.handle('complete-order', async (_event, data) => { try { return await completeOrder(data); } catch (error) { return { success: false, error: error.message }; } });
ipcMain.handle('save-paper-qty', async (_event, data) => { try { return await savePaperQty(data || {}); } catch (error) { return { success: false, error: error.message }; } });
ipcMain.handle('set-order-status', async (_event, data) => { try { return await setOrderStatus(data || {}); } catch (error) { return { success: false, error: error.message }; } });
ipcMain.handle('mark-order-ready', async (_event, data) => { try { return await markOrderReady(data || {}); } catch (error) { return { success: false, error: error.message }; } });
ipcMain.handle('clear-order-ready', async (_event, data) => { try { return await unmarkOrderReady(data || {}); } catch (error) { return { success: false, error: error.message }; } });
ipcMain.handle('print-order-document', async (_event, data) => { try { return await printOrderDocument(data || {}); } catch (error) { return { success: false, error: error.message }; } });
ipcMain.handle('print-cut-layout', async (_event, data) => { try { return await printCutLayout(data || {}); } catch (error) { return { success: false, error: error.message }; } });
ipcMain.handle('open-folder', async (_event, folderPath) => {
  try {
    const target = String(folderPath || '').trim();
    if (!target) return { success: false, error: 'Путь к папке не указан' };
    if (/^https?:\/\//i.test(target)) {
      await shell.openExternal(target);
      return { success: true };
    }
    const errorMessage = await shell.openPath(target);
    return errorMessage ? { success: false, error: errorMessage } : { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

let mainWindow = null;
let updater = null;

// Иконку задаём явно и в собранном приложении: Windows берёт её для окна
// и панели задач (иначе кэш показывает старую иконку из предыдущей версии).
// В собранном приложении иконка кладётся в resources (extraResources).
const APP_ICON = app.isPackaged
  ? path.join(process.resourcesPath, 'icon.png')
  : path.join(__dirname, '../build/icon.png');

async function createWindow() {
  Menu.setApplicationMenu(null);
  const window = new BrowserWindow({
    width: 1400,
    height: 900,
    icon: APP_ICON,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false },
  });
  mainWindow = window;
  window.webContents.on('did-fail-load', (_event, code, description, url) => console.error('KabalPrint renderer load failed:', code, description, url));
  window.webContents.on('console-message', (_event, level, message, line, source) => console.log(`[KabalPrint renderer:${level}] ${message} (${source}:${line})`));
  window.on('closed', () => { if (mainWindow === window) mainWindow = null; });
  await window.loadFile(path.join(__dirname, '../dist/index.html'));

  // Автообновление: проверяем при запуске, через 5 секунд после отрисовки
  updater = setupUpdater({
    getWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined),
  });
  setTimeout(() => updater?.check(), 5000);
}

ipcMain.handle('get-update-state', () => updater?.getState() ?? null);
ipcMain.handle('check-updates', async () => { await updater?.check(true); return updater?.getState() ?? null; });
ipcMain.handle('download-update', () => { updater?.download(); return true; });
ipcMain.handle('dismiss-update', () => { updater?.dismiss(); return true; });
ipcMain.handle('install-update', () => { updater?.install(); return true; });
ipcMain.handle('app-version', () => app.getVersion());

app.whenReady().then(createWindow).catch((error) => console.error('KabalPrint startup failed:', error));
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// Связывает окно с идентификатором приложения: иконка в панели задач и группировка
// кнопки берутся из AppUserModelID, а не из устаревшего кэша Windows.
app.setAppUserModelId('com.oskarprint.kabalprint');

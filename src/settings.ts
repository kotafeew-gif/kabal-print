// ─────────────────────────────────────────────────────────────────────────────
// Настройки программы: печатники и статусы производства.
//
// Раньше печатники и статусы были зашиты в коде (orderConfig.ts и main.mjs),
// поэтому «Савелий уволился» или «нужен новый статус» требовали правки кода
// и новой сборки. Теперь списки редактируются в окне «Настройки» и хранятся
// в скрытом служебном листе Google Таблицы (`__PRINT_SETTINGS__`) — правка
// действует сразу у всех печатников. Если листа ещё нет, работают значения
// по умолчанию (DEFAULT_SETTINGS).
//
// Здесь же — вычисление цветов бейджей из hex: цветали раньше управляли
// CSS-классы `status-montazh`, `badge-valera`, …, которые не умеют работать
// с произвольным статусом/печатником из настроек.
// ─────────────────────────────────────────────────────────────────────────────
import { createContext, useContext } from 'react';

/** Печатник: key — буква в столбце J, label — имя в столбце Y (статус заявки). */
export interface PrinterConfig {
  key: string;
  label: string;
  color: string;
}

/** Статус производства: id — то, что лежит в листе статусов, label — подпись в интерфейсе. */
export interface StatusConfig {
  id: string;
  label: string;
  color: string;
}

export interface AppSettings {
  printers: PrinterConfig[];
  statuses: StatusConfig[];
}

export const DEFAULT_PRINTERS: PrinterConfig[] = [
  { key: 'в', label: 'Валера', color: '#c27ba0' },
  { key: 'к', label: 'Андрей', color: '#00ffff' },
  { key: 'm', label: 'Коля', color: '#4a86e8' },
  // Савелий: оливковый — самый далёкий по цвету от «наших» и от статусов.
  { key: 'с', label: 'Савелий', color: '#808000' },
];

export const DEFAULT_STATUSES: StatusConfig[] = [
  { id: 'Монтаж', label: 'Монтаж', color: '#22c55e' },
  { id: 'Печать', label: 'Печать', color: '#3b82f6' },
  { id: 'На ламинации', label: 'На ламинации', color: '#6b4423' },
  { id: 'На резке', label: 'На резке', color: '#86198f' },
  { id: 'Сборка', label: 'Сборка', color: '#8b5cf6' },
  { id: 'Согласование', label: 'Согласование', color: '#eab308' },
  { id: 'Подряд', label: 'Подряд', color: '#f97316' },
  { id: 'Пока стоп', label: 'Пока стоп', color: '#ef4444' },
];

export const DEFAULT_SETTINGS: AppSettings = {
  printers: DEFAULT_PRINTERS,
  statuses: DEFAULT_STATUSES,
};

export const FALLBACK_COLOR = '#94a3b8';
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

/** Помощник: при «неизвестном» цвете бережём интерфейс от битого стиля. */
export function normalizeHexColor(value: unknown): string | null {
  const color = String(value ?? '').trim();
  if (HEX_RE.test(color)) return color.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(color)) {
    return `#${color[1]}${color[1]}${color[2]}${color[2]}${color[3]}${color[3]}`.toLowerCase();
  }
  return null;
}

function cleanColor(value: unknown, fallback = FALLBACK_COLOR): string {
  return normalizeHexColor(value) || fallback;
}

function cloneDefaults(): AppSettings {
  return {
    printers: DEFAULT_PRINTERS.map((p) => ({ ...p })),
    statuses: DEFAULT_STATUSES.map((s) => ({ ...s })),
  };
}

/**
 * Приводит настройки (из листа, localStorage, IPC) к валидному виду.
 * Пустой/битый список заменяется значениями по умолчанию — приложение
 * не должно оставаться без печатников или статусов из-за кривых данных.
 */
export function normalizeSettings(raw: any): AppSettings {
  const printers: PrinterConfig[] = [];
  const statuses: StatusConfig[] = [];

  if (raw && Array.isArray(raw.printers)) {
    for (const item of raw.printers) {
      const key = String(item?.key ?? '').trim();
      const label = String(item?.label ?? '').trim();
      if (!key || !label) continue;
      if (printers.some((p) => p.key === key || p.label === label)) continue;
      printers.push({ key, label, color: cleanColor(item?.color) });
    }
  }

  if (raw && Array.isArray(raw.statuses)) {
    for (const item of raw.statuses) {
      const label = String(item?.label ?? '').trim();
      const id = String(item?.id ?? '').trim() || label;
      if (!label || !id) continue;
      if (statuses.some((s) => s.id === id || s.label === label)) continue;
      statuses.push({ id, label, color: cleanColor(item?.color) });
    }
  }

  return {
    printers: printers.length ? printers : DEFAULT_PRINTERS.map((p) => ({ ...p })),
    statuses: statuses.length ? statuses : DEFAULT_STATUSES.map((s) => ({ ...s })),
  };
}

/** Человекочитаемая проверка перед сохранением; пустая строка = всё хорошо. */
export function validateSettings(settings: AppSettings): string {
  const printers = settings?.printers || [];
  const statuses = settings?.statuses || [];

  if (!printers.length) return 'Нужен хотя бы один печатник';
  const keys = new Set<string>();
  const labels = new Set<string>();
  for (const p of printers) {
    const key = String(p.key || '').trim();
    const label = String(p.label || '').trim();
    if (!label) return 'У каждого печатника должно быть имя';
    if (!key) return `У печатника «${label}» не указана буква (столбец J)`;
    if (key.length > 2) return `Буква печатника «${label}» — не больше двух символов`;
    if (keys.has(key)) return `Буква «${key}» указана у двух печатников`;
    if (labels.has(label)) return `Имя «${label}» указано дважды`;
    if (!normalizeHexColor(p.color)) return `Неверный цвет у печатника «${label}»`;
    keys.add(key);
    labels.add(label);
  }

  if (!statuses.length) return 'Нужен хотя бы один статус';
  const ids = new Set<string>();
  const statusLabels = new Set<string>();
  for (const s of statuses) {
    const label = String(s.label || '').trim();
    const id = String(s.id || '').trim() || label;
    if (!label) return 'У каждого статуса должно быть название';
    if (ids.has(id)) return `Статус «${label}» повторяет ключ «${id}»`;
    if (statusLabels.has(label)) return `Название «${label}» указано дважды`;
    if (!normalizeHexColor(s.color)) return `Неверный цвет у статуса «${label}»`;
    ids.add(id);
    statusLabels.add(label);
  }

  return '';
}

// ── Локальное хранилище (веб-режим и кэш до ответа приложения) ──────────────
export const SETTINGS_STORAGE_KEY = 'kabal-settings';

export function loadLocalSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return cloneDefaults();
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return cloneDefaults();
  }
}

export function saveLocalSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {}
}

// ── Цвета бейджей из произвольного hex ──────────────────────────────────────
/** Смешивает два #rrggbb: weightA — доля первого цвета (0..1). */
export function mixHex(a: string, b: string, weightA: number): string {
  const wa = Math.min(1, Math.max(0, weightA));
  const pa = (normalizeHexColor(a) || FALLBACK_COLOR).slice(1);
  const pb = (normalizeHexColor(b) || FALLBACK_COLOR).slice(1);
  const channel = (offset: number) => {
    const va = parseInt(pa.slice(offset, offset + 2), 16);
    const vb = parseInt(pb.slice(offset, offset + 2), 16);
    return Math.round(va * wa + vb * (1 - wa));
  };
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${hex(channel(0))}${hex(channel(2))}${hex(channel(4))}`;
}

function hexLuminance(hex: string): number {
  const h = (normalizeHexColor(hex) || FALLBACK_COLOR).slice(1);
  const linear = (offset: number) => {
    const v = parseInt(h.slice(offset, offset + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(0) + 0.7152 * linear(2) + 0.0722 * linear(4);
}

/** Тёмный текст того же оттенка: затемняем, пока контраст с подложкой не станет читаемым. */
function readableTextColor(base: string): string {
  for (const weight of [0.62, 0.55, 0.48, 0.42, 0.36, 0.3, 0.24, 0.2]) {
    const candidate = mixHex(base, '#000000', weight);
    if (hexLuminance(candidate) <= 0.16) return candidate;
  }
  return mixHex(base, '#000000', 0.2);
}

/**
 * Стиль «таблетки» в цвет статуса/печатника: светлая подложка, приглушённая
 * рамка, тёмный текст. Формулы подобраны так, чтобы для штатных цветов
 * результат совпадал с прежними CSS-классами (было #dcfce7/#15803d/#86efac
 * у «Монтажа»), а для любого нового цвета из настроек — оставался читаемым.
 */
export function badgeStyle(color?: string): Record<string, string> {
  const base = normalizeHexColor(color) || FALLBACK_COLOR;
  return {
    backgroundColor: mixHex(base, '#ffffff', 0.14),
    borderColor: mixHex(base, '#ffffff', 0.55),
    color: readableTextColor(base),
  };
}

// ── Контекст настроек для вкладок и карточек ───────────────────────────────
export interface SettingsRuntime {
  settings: AppSettings;
  /** Активные печатники по порядку из настроек */
  printerList: PrinterConfig[];
  /** Активные печатники: буква → конфиг (только они предлагаются в выборе/фильтрах) */
  printers: Record<string, PrinterConfig>;
  /** Активные статусы по порядку из настроек */
  statuses: StatusConfig[];
  statusesById: Record<string, StatusConfig>;
  statusSortIndex: Map<string, number>;
  /**
   * Печатник для ОТОБРАЖЕНИЯ заявки: если он уже удалён из настроек, но в
   * таблице остались его заявки — показываем старые имя и цвет, а не голую букву.
   */
  getPrinter: (key?: string) => PrinterConfig | undefined;
  /** Статус для ОТОБРАЖЕНИЯ: удалённый из настроек статус тоже должен читаться. */
  getStatus: (id?: string) => StatusConfig | undefined;
}

export function createRuntime(settings: AppSettings): SettingsRuntime {
  const safe = normalizeSettings(settings);
  const printers: Record<string, PrinterConfig> = {};
  for (const p of safe.printers) printers[p.key] = p;
  const statusesById: Record<string, StatusConfig> = {};
  for (const status of safe.statuses) statusesById[status.id] = status;
  const statusSortIndex = new Map(safe.statuses.map((s, index) => [s.id, index]));

  const legacyPrinter = (key: string): PrinterConfig | undefined =>
    DEFAULT_PRINTERS.find((p) => p.key === key);

  const legacyStatus = (id: string): StatusConfig | undefined =>
    DEFAULT_STATUSES.find((s) => s.id === id);

  return {
    settings: safe,
    printerList: safe.printers,
    printers,
    statuses: safe.statuses,
    statusesById,
    statusSortIndex,
    getPrinter: (key) => {
      const k = String(key || '').trim();
      if (!k) return undefined;
      return printers[k] || legacyPrinter(k) || { key: k, label: k, color: FALLBACK_COLOR };
    },
    getStatus: (id) => {
      const s = String(id || '').trim();
      if (!s) return undefined;
      return statusesById[s] || legacyStatus(s) || { id: s, label: s, color: FALLBACK_COLOR };
    },
  };
}

const DEFAULT_RUNTIME = createRuntime(DEFAULT_SETTINGS);

export const SettingsContext = createContext<SettingsRuntime>(DEFAULT_RUNTIME);

export function useSettings(): SettingsRuntime {
  return useContext(SettingsContext);
}

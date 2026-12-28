// ─────────────────────────────────────────────────────────────────────────────
// Общая конфигурация заявок: печатники, статусы производства, цвета.
// Вынесено из App.tsx в отдельный модуль, чтобы Канбан-доска брала те же
// настройки без циклического импорта (App → KanbanBoard → App).
// ─────────────────────────────────────────────────────────────────────────────

export interface Order {
  rowNumber: number;
  /** Лист Google Таблицы, на котором лежит заявка: «Печать_2026», «Печать_2027», … */
  sheet?: string;
  orderNumber: string;
  client: string;
  created: string;
  deadline: string;
  tz: string;
  paperQuantity: string;
  paperType: string;
  colorMode: string;
  note: string;
  printer: string;
  manager: string;
  completed: boolean;
  /** Статус производства: id из настроек («Монтаж», «Печать», …) */
  status?: string;
  sheetId?: number;
  /**
   * Пометка менеджерской программы об изменении заявки (столбец X листа).
   * Одна или несколько строк через \n: «ИЗМЕНЕНО 28.12.2026 22:19: ТИРАЖ: 5 экз. → 7 экз.»
   */
  editMark?: string;
  /**
   * Заявку отметил готовой другой печатник (скрытый лист `__PRINT_READY__`),
   * потому что она его, но в ней не заполнена бумага (F/G/H). Владелец видит
   * подсветку «готова — заполни бумагу и заверши»; завершение/отказ метку снимают.
   */
  readyBy?: string;
  readyAt?: string;
}

/** Колонка «Без статуса» на доске: заявки, которым статус ещё не назначен. */
export const NO_STATUS_COLOR = '#94a3b8';

/**
 * Заполнены ли ВСЕ данные по бумаге (F — кол-во листов, G — плотность/тип,
 * H — цветность). Проверяем построчно: у каждого вида бумаги должны быть все
 * три поля — иначе чужую заявку завершать нельзя (заполнит только владелец).
 * Источник — значения из листа (order.paperQuantity/paperType/colorMode), а НЕ
 * подсказка из ТЗ: печатник должен реально внести расход.
 */
export function splitPaperLines(value?: string): string[] {
  const text = String(value ?? '').replace(/\r\n/g, '\n').replace(/\n+$/, '');
  if (!text.trim()) return [];
  return text.split('\n').map((line) => line.trim());
}

export function isPaperComplete(
  order: Pick<Order, 'paperQuantity' | 'paperType' | 'colorMode'>,
): boolean {
  const qty = splitPaperLines(order.paperQuantity);
  const density = splitPaperLines(order.paperType);
  const color = splitPaperLines(order.colorMode);
  const rows = Math.max(qty.length, density.length, color.length);
  if (rows === 0) return false;
  for (let i = 0; i < rows; i += 1) {
    if (!qty[i] || !density[i] || !color[i]) return false;
  }
  return true;
}

/** #rrggbb → rgba(r, g, b, alpha) — для мягкой подкраски строк и колонок. */
export function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Срок сдачи из ячейки таблицы → timestamp. NaN, если даты нет.
 *
 * ВАЖНО: реальный формат ячеек — «12.01.26\n15.00»: год ДВУЗНАЧНЫЙ, а время
 * отделено переводом строки и пишется через точку. Старый regex ждал
 * `\d{4}` и `[ \t]+`, поэтому не парсил почти ни одну живую дату — сортировка
 * по сроку молча не работала, а карточки на доске шли «вразнобой».
 *
 * Допускаем: DD.MM.YYYY и DD.MM.YY, время через пробел/табуляцию/перевод
 * строки, разделитель времени «:» или «.», час из одной цифры («8.06»).
 * Берём ПЕРВУЮ дату в ячейке: в дедлайнах бывает несколько вех
 * («06.01.2026 образец / 23.01.26 готовность / 05.02.26»).
 */
const DEADLINE_RE = /(\d{1,2})\.(\d{1,2})\.(\d{2,4})(?:[ \t\n]*(\d{1,2})[:.](\d{2}))?/;

export function parseDeadlineMs(value: string): number {
  const m = String(value || '').match(DEADLINE_RE);
  if (!m) return Number.NaN;
  let year = Number(m[3]);
  if (m[3].length === 2) year += 2000;
  const day = Number(m[1]);
  const month = Number(m[2]) - 1;
  const hour = Number(m[4] || 0);
  const minute = Number(m[5] || 0);
  if (month < 0 || month > 11 || day < 1 || day > 31) return Number.NaN;
  return new Date(year, month, day, hour, minute).getTime();
}

export type DeadlineState = 'none' | 'future' | 'today' | 'overdue';

/** Базовый лист заявок: используется, если листа с годом в таблице нет. */
export const BASE_SHEET_TITLE = 'Печать_2026';

/**
 * Уникальный ключ заявки. Номер строки сам по себе НЕ уникален: заявки лежат на
 * листах по годам («Печать_2026», «Печать_2027»), и строка 5 есть в каждом.
 * Все локальные карты (разобранное ТЗ, черновики, редактор бумаги, выделение)
 * ключуются этим значением, а в лист по-прежнему уходит rowNumber + sheet.
 */
export function orderId(order: { sheet?: string; rowNumber: number }): string {
  return `${order.sheet || BASE_SHEET_TITLE}|${order.rowNumber}`;
}

/** Состояние срока: сегодня / просрочено / впереди / нет даты. */
export function getDeadlineState(deadline: string): DeadlineState {
  const ms = parseDeadlineMs(deadline);
  if (Number.isNaN(ms)) return 'none';
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const todayEnd = todayStart + 24 * 60 * 60 * 1000 - 1;
  if (ms >= todayStart && ms <= todayEnd) return 'today';
  if (ms < todayStart) return 'overdue';
  return 'future';
}

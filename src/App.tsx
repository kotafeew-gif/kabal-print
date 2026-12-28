import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  Filter,
  ChevronDown,
  ChevronUp,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Printer as PrinterIcon,
  FileText,
  User,
  Users,
  Copy,
  Layers,
  Sparkles,
  RefreshCw,
  Check,
  Undo2,
  Calendar,
  Package,
  Tag,
  FolderOpen,
  Globe2,
  Grid2x2,
  Settings
} from 'lucide-react';
import './style.css';
import { TAG_BY_ID, TAGS_BY_CATEGORY, CATEGORY_LABELS, CATEGORY_ORDER, PRODUCT_TYPES, type TagCategory } from './dictionaries';
import { parseTz, type ParsedTz } from './parseTz';
import { paperRowsFromTz, type PaperRow } from './paperRows';
import { mathHint, normalizeMathField } from './mathEval';
import CutCalculator from './CutCalculator';
import PaperCutCalculator from './PaperCutCalculator';

export type { ParsedTz };

import {
  hexToRgba,
  parseDeadlineMs,
  getDeadlineState,
  isPaperComplete,
  orderId,
  BASE_SHEET_TITLE,
  type Order,
} from './orderConfig';
import {
  SettingsContext,
  badgeStyle,
  createRuntime,
  loadLocalSettings,
  normalizeSettings,
  saveLocalSettings,
  type AppSettings,
  type SettingsRuntime,
} from './settings';
import KanbanBoard from './KanbanBoard';
import CalendarBoard from './CalendarBoard';
import ModalShell from './Modal';
import SettingsModal from './SettingsModal';
import { EditMarkBadge, EditMarkList } from './EditMark';

export type { Order } from './orderConfig';
export { DEFAULT_PRINTERS, DEFAULT_STATUSES } from './settings';

declare global {
  interface Window {
    kabalAPI?: {
      loadOrders: () => Promise<{ success: boolean; orders?: Order[]; settings?: AppSettings; error?: string }>;
      claimOrder: (data: { rowNumber: number; sheet?: string; printer: string }) => Promise<{ success: boolean; error?: string; warning?: string }>;
      claimOrders?: (data: {
        /** Заявки выделяются и из разных листов: строка 5 есть в каждом году */
        targets: Array<{ rowNumber: number; sheet?: string }>;
        printer: string;
      }) => Promise<{
        success: boolean;
        error?: string;
        warning?: string;
        claimed?: Array<{ rowNumber: number; sheet?: string }>;
        failed?: Array<{ rowNumber: number; sheet?: string; error: string }>;
      }>;
      unclaimOrder?: (data: { rowNumber: number; sheet?: string }) => Promise<{ success: boolean; error?: string; warning?: string }>;
      savePaperQty?: (data: { rowNumber: number; sheet?: string; paperQty?: string; paperDensity?: string; paperColor?: string }) => Promise<{ success: boolean; error?: string }>;
      setOrderStatus?: (data: { rowNumber: number; sheet?: string; orderNumber: string; status: string }) => Promise<{ success: boolean; error?: string }>;
      markOrderReady?: (data: { rowNumber: number; sheet?: string; orderNumber?: string; printer: string }) => Promise<{ success: boolean; readyBy?: string; readyAt?: string; error?: string }>;
      clearOrderReady?: (data: { rowNumber: number; sheet?: string; orderNumber?: string }) => Promise<{ success: boolean; cleared?: boolean; error?: string }>;
      saveSettings?: (data: { settings: AppSettings }) => Promise<{ success: boolean; settings?: AppSettings; error?: string }>;
      completeOrder: (data: {
        rowNumber: number;
        sheet?: string;
        orderNumber?: string;
        /** Кто завершает: нужен, чтобы проверить правило чужой заявки (бумага F/G/H) */
        printer?: string;
        paperQty?: string;
        paperDensity?: string;
        colorMode?: string;
        postpress?: string;
      }) => Promise<{ success: boolean; error?: string; warning?: string }>;
      openFolder: (folderPath: string) => Promise<{ success: boolean; error?: string }>;
      printOrderDocument: (data: {
        folderPath?: string;
        orderNumber?: string;
      }) => Promise<{ success: boolean; error?: string; printedFile?: string; noDocument?: boolean }>;
      printCutLayout?: (data: { html: string; title?: string }) => Promise<{ success: boolean; error?: string }>;
      getUpdateState: () => Promise<UpdateState | null>;
      checkUpdates: () => Promise<UpdateState | null>;
      downloadUpdate: () => Promise<boolean>;
      dismissUpdate: () => Promise<boolean>;
      installUpdate: () => Promise<boolean>;
      getAppVersion: () => Promise<string>;
      onUpdateStatus: (callback: (state: UpdateState | null) => void) => () => void;
    };
  }
}

export interface UpdateState {
  status: 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'error' | 'dev';
  version?: string;
  percent?: number;
  transferred?: number;
  total?: number;
  bytesPerSecond?: number;
  error?: string;
}

/** 82773744 → «79,0 МБ» */
function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 МБ';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1).replace('.', ',')} МБ`;
  return `${Math.round(bytes / 1024)} КБ`;
}

function isRemoteResource(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

// Подсказка встроенного калькулятора под полем бумаги: «155+53» → «= 208»,
// «155+» → «неверное выражение». Обычные числа/текст подсказку не показывают.
function CalcHint({ value }: { value: string }) {
  const hint = mathHint(value);
  if (!hint.result && !hint.error) return null;
  return (
    <span className={`calc-hint${hint.error ? ' calc-hint-err' : ''}`}>
      {hint.error ? 'неверное выражение' : `= ${hint.result}`}
    </span>
  );
}

function parseDateTimeValue(value: string): number {
  // Общий разбор дат: двузначный год и время через перевод строки (реальный формат ячеек)
  return parseDeadlineMs(value);
}

const INITIAL_MOCK_ORDERS: Order[] = [
  {
    rowNumber: 2,
    orderNumber: '4821',
    client: 'ООО "Арт-Медиа"',
    created: '17.10.2026 10:15',
    deadline: '17.10.2026 18:00',
    tz: '\\\\Print\\2022\\1АК\\2025\\12.12 Лак\\печать\nЛистовки А5 4+4\nТираж: 2000 экз.\nБумага: 130г мелованная глянец\nЛаминация: без ламинации\nПорезка в размер',
    paperQuantity: '1000 листов SRA3',
    paperType: '130г/м² глянец',
    colorMode: '4+4',
    note: 'Срочно в утреннюю отгрузку клиенту',
    status: 'Подряд',
    printer: '',
    manager: 'Елена',
    completed: false,
    editMark: 'ИЗМЕНЕНО 28.12.2026 22:19: ТИРАЖ: 5 экз. → 7 экз.\nИЗМЕНЕНО 28.12.2026 22:20: Бумага: Мелованная 130 г/м² → Мелованная 170 г/м²; Добавлено: «Ламинация : Матовая, 30 мк, 1+1»',
  },
  {
    rowNumber: 3,
    orderNumber: '4822',
    client: 'Кафе "Корица"',
    created: '17.10.2026 11:30',
    deadline: '18.10.2026 14:00',
    tz: 'Меню-буклет А4 2 фальца\nТираж: 300 экз.\nБумага: 250г мелованная матовая\nЛаминация: софт-тач 1+1 (32 мкм)\nБиговка 2 линии, фальцовка',
    paperQuantity: '320 листов SRA3',
    paperType: '250г/м² матовая',
    colorMode: '4+4',
    note: 'Клиент заберет самовывозом в 15:00',
    status: 'Печать',
    printer: 'в',
    manager: 'Максим',
    completed: false,
  },
  {
    rowNumber: 4,
    orderNumber: '4823',
    client: 'Фитнес-клуб "Титан"',
    created: '16.10.2026 15:00',
    deadline: '19.10.2026 12:00',
    tz: 'Визитки 90х50\nТираж: 1000 шт (10 комплектов по 100)\nБумага: 300г Color Copy\nЛаминация: матовая 32 мкм 1+1\nСкругление углов 3мм',
    paperQuantity: '50 листов SRA3',
    paperType: '300г/м² Color Copy',
    colorMode: '4+0',
    note: 'Проверить метки реза перед тиражом',
    status: 'Монтаж',
    printer: 'к',
    manager: 'Дмитрий',
    completed: false,
  },
  {
    rowNumber: 5,
    orderNumber: '4824',
    client: 'Студия "Стиль"',
    created: '17.10.2026 12:10',
    deadline: '17.10.2026 16:30',
    tz: 'Наклейки контурные круглая форма 50мм\nТираж: 1500 шт.\nБумага: самоклейка полуглянец Raflatac\nЛаминация: глянцевая 25 мкм\nПлоттерная резка',
    paperQuantity: '75 листов SRA3',
    paperType: 'Самоклейка Raflatac',
    colorMode: '4+0',
    note: 'Файл в кривых, контур реза выверен',
    printer: '',
    manager: 'Елена',
    completed: false,
  },
  {
    rowNumber: 6,
    orderNumber: '4825',
    client: 'IT-Конференция DevFest',
    created: '15.10.2026 09:20',
    deadline: '16.10.2026 18:00',
    tz: 'Бейджи 100х140 на ленту\nТираж: 400 шт.\nБумага: 300г мелованная матовая\nЛаминация: матовая 125 мкм (пакетная)\nСверление отверстия под клипсу 5мм',
    paperQuantity: '110 листов SRA3',
    paperType: '300г/м² матовая',
    colorMode: '4+4',
    note: 'Персонализация по списку участников',
    status: 'Согласование',
    printer: 'm',
    manager: 'Максим',
    completed: false,
  },
  {
    rowNumber: 7,
    orderNumber: '4819',
    client: 'Типография "Спектр"',
    created: '16.10.2026 08:30',
    deadline: '17.10.2026 11:00',
    tz: 'Плакаты А3 4+0\nТираж: 150 экз.\nБумага: 170г мелованная глянец\nЛаминация: нет',
    paperQuantity: '160 листов SRA3',
    paperType: '170г/м²',
    colorMode: '4+0',
    note: 'Упаковать в тубусы по 50 шт',
    printer: 'm',
    manager: 'Елена',
    completed: true,
  },
  {
    rowNumber: 8,
    orderNumber: '4826',
    client: 'Сеть стоматологий "Дент"',
    created: '17.10.2026 14:00',
    deadline: '20.10.2026 10:00',
    tz: 'Блокноты А5 на металлической пружине\nТираж: 100 шт.\nОбложка: 300г мелованная матовая + ламинация Soft-Touch\nБлок: 50 листов 80г офсет 1+0 в клетку\nПодложка: картон 300г без печати\nПружина белая по короткой стороне',
    paperQuantity: 'Обложки 25 листов SRA3, блок 5 пачек 80г',
    paperType: '300г + офсет 80г',
    colorMode: '4+0 / 1+0',
    note: 'Пружину зажимать аккуратно, без замятия',
    status: 'Пока стоп',
    printer: '',
    manager: 'Дмитрий',
    completed: false,
  },
  {
    // Заявка на листе СЛЕДУЮЩЕГО года и с тем же номером строки (2), что у первой
    // заявки: так в веб-режиме видно, что карточки, редактор бумаги и выделение
    // не склеиваются между листами. В таблице такие заявки уже появляются.
    rowNumber: 2,
    sheet: 'Печать_2027',
    orderNumber: '3',
    client: 'ООО "Январь-Медиа"',
    created: '16.12.2026 09:10',
    deadline: '15.01.2027 12:00',
    tz: 'Каталог А4, 8 страниц на скрепке\nТираж: 500 экз.\nБумага: обложка 250г мелованная глянец, блок 130г мелованная матовая\nЛаминация: обложка глянцевая 1+0 32 мкм',
    paperQuantity: '',
    paperType: '',
    colorMode: '',
    note: '',
    status: 'Монтаж',
    printer: '',
    manager: 'Елена',
    completed: false,
  },
];

let localMockOrders = [...INITIAL_MOCK_ORDERS];


export default function App() {
  // Настройки: печатники и статусы производства (редактируются в окне «Настройки»,
  // в приложении приходят из служебного листа таблицы вместе с заявками).
  const [settings, setSettings] = useState<AppSettings>(() => loadLocalSettings());
  const runtime: SettingsRuntime = useMemo(() => createRuntime(settings), [settings]);
  // Локальные псевдонимы: весь остальной код App читает активные списки отсюда.
  const PRINTERS_CONFIG = runtime.printers;
  const ORDER_STATUSES = runtime.statuses;
  const STATUS_BY_ID = runtime.statusesById;
  const STATUS_SORT_INDEX = runtime.statusSortIndex;
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [orders, setOrders] = useState<Order[]>([]);
  const [printer, setPrinter] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  // Поле поиска и сам фильтр — разные состояния. В таблице больше 6000 строк:
  // фильтровать их на каждую введённую букву — это и был «лаг» при вводе.
  // Ввод обновляется мгновенно, а фильтр — через паузу после набора.
  const [queryInput, setQueryInput] = useState('');
  const searchPending = queryInput.trim() !== query.trim();

  useEffect(() => {
    const next = queryInput;
    if (next.trim() === query.trim()) return;
    const timer = setTimeout(() => setQuery(next), 300);
    return () => clearTimeout(timer);
  }, [queryInput, query]);
  const [sortBy, setSortBy] = useState<string>('deadline');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  // Значение — id фильтра ('all'/'free'/'my'/'my-free') либо ключ печатника из PRINTERS_CONFIG
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [materialFilter, setMaterialFilter] = useState<string>('all');
  const [laminationFilter, setLaminationFilter] = useState<string>('all');
  const [laminationKind, setLaminationKind] = useState<string>('all');
  const [productFilter, setProductFilter] = useState<string>('all');
  const [showCompleted, setShowCompleted] = useState(false);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagPanelOpen, setTagPanelOpen] = useState(false);
  const [tagSearch, setTagSearch] = useState('');
  const [expandedCats, setExpandedCats] = useState<Record<string, boolean>>({ operation: true });
  // Активная вкладка: таблица заявок, Канбан-доска или Календарь (запоминается между запусками)
  const [view, setView] = useState<'table' | 'kanban' | 'calendar'>(() => {
    try {
      const saved = localStorage.getItem('kabal-view');
      if (saved === 'kanban' || saved === 'calendar') return saved;
      return 'table';
    } catch {
      return 'table';
    }
  });
  // Пока карточку тащат по доске, автообновление приостановлено, иначе строка
  // «убегает» из-под курсора при перерисовке
  const draggingRef = React.useRef(false);

  // Защита от «отката»: 15-секундный опрос не должен перезаписывать экран
  // старыми данными в момент, когда пользователь жмёт «Готово»/«Взять в
  // работу»/меняет статус и запись ещё не дошла до таблицы. Пока идёт запись —
  // опрос пропускает тики (глубина: несколько записей одновременно держат
  // защиту включённой), а ответы опроса, стартовавшего ДО записи, отбрасываются
  // по счётчику: они читали лист до неё и вернули бы устаревшее состояние.
  const mutationDepthRef = React.useRef(0);
  const mutationTickRef = React.useRef(0);

  // Выделение нескольких заявок сразу: у одного заказчика часто несколько заявок,
  // их надо взять в работу одним действием. Храним номера строк листа.
  const [selectedRows, setSelectedRows] = useState<number[]>([]);
  const [isBulkClaiming, setIsBulkClaiming] = useState(false);

  // Перетаскивание границы колонки не должно заодно сортировать: браузер присылает
  // click по заголовку сразу после mouseup. Гасим сортировку на 250 мс —
  // тот же приём, что justDraggedRef на Канбан-доске.
  const justResizedRef = React.useRef(false);

  // Форма завершения заявки (F/G/H/I)
  const [completeTarget, setCompleteTarget] = useState<Order | null>(null);
  const [completePapers, setCompletePapers] = useState<PaperRow[]>([{ qty: '', density: '', color: '' }]);
  const [completePostpress, setCompletePostpress] = useState('');
  const [isCompleting, setIsCompleting] = useState(false);

  // Бумага в карточке заявки: строки { qty, density, color }, как в окне завершения —
  // несколько видов бумаги = несколько строк. Ключ — orderId (лист + номер строки):
  // строка 5 существует и в «Печать_2026», и в «Печать_2027».
  const [paperRowsByOrder, setPaperRowsByOrder] = useState<Record<string, PaperRow[]>>({});

  // Окно «Раскрой»: калькулятор раскроя бумаги (paper-calc-pro).
  const [cutTarget, setCutTarget] = useState<Order | null>(null);

  // Окно «Предрасчёт»: сколько изделий влезает на печатный лист и сколько листов.
  const [precalcTarget, setPrecalcTarget] = useState<Order | null>(null);

  // Черновик формы завершения: если закрыть окно, не завершив заявку, введённое
  // сохранится в localStorage именно для этой заявки (ключ — номер строки листа).
  const completeDraftKey = (order: Order) => `kabal-complete-draft-${orderId(order)}`;
  // Черновики, сохранённые до разделения заявок по годам, лежали под ключом
  // «kabal-complete-draft-<строка>» — читаем их как черновик базового листа.
  const legacyDraftKey = (order: Order) => `kabal-complete-draft-${order.rowNumber}`;

  const loadCompleteDraft = (order: Order): { papers: PaperRow[] | null; postpress: string } | null => {
    try {
      const raw = localStorage.getItem(completeDraftKey(order))
        ?? (order.sheet ? null : localStorage.getItem(legacyDraftKey(order)));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const papers = Array.isArray(parsed.papers) && parsed.papers.length
        ? (parsed.papers as Array<{ qty?: string; density?: string; color?: string }>).map((row, index) => ({
            qty: String(row?.qty ?? ''),
            density: String(row?.density ?? ''),
            // В старом черновике цветность была одна на всю заявку — она
            // относилась к первой строке бумаги.
            color: String(row?.color ?? (index === 0 ? parsed.color ?? '' : '')),
          }))
        : null;
      return {
        papers,
        postpress: typeof parsed.postpress === 'string' ? parsed.postpress : '',
      };
    } catch {
      return null;
    }
  };

  const clearCompleteDraft = (order: Order) => {
    try {
      localStorage.removeItem(completeDraftKey(order));
      localStorage.removeItem(legacyDraftKey(order));
    } catch {}
  };

  // Автосохранение черновика при любом изменении полей формы.
  // Заодно синхронизируем бумагу обратно в блок карточки: правка в форме
  // завершения должна быть видна в карточке, иначе при следующем открытии
  // формы карточка (как более приоритетный источник) вернёт старое значение.
  useEffect(() => {
    if (!completeTarget) return;
    try {
      localStorage.setItem(
        completeDraftKey(completeTarget),
        JSON.stringify({ papers: completePapers, postpress: completePostpress }),
      );
    } catch {}
    setPaperRowsByOrder((prev) => ({
      ...prev,
      [orderId(completeTarget)]: completePapers.map((p) => ({ ...p })),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [completePapers, completePostpress, completeTarget]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [isElectron, setIsElectron] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  // Первая загрузка: пока лист не прочитан, показываем спиннер, а не пустой экран.
  const [initialLoading, setInitialLoading] = useState(true);
  // Инфинити-скролл: в архиве бывают тысячи строк, рендерим порциями.
  const [visibleCount, setVisibleCount] = useState(40);
  const [copiedOrderId, setCopiedOrderId] = useState<string | null>(null);
  const [appVersion, setAppVersion] = useState('');
  const [updateState, setUpdateState] = useState<UpdateState | null>(null);

  // Колонки: [чекбокс] № · Срок · Заказчик · Продукция · Тираж · Папка · Материал · Работы · Печатник · Статус · Действие
  const DEFAULT_COL_WIDTHS = [34, 85, 170, 150, 140, 105, 74, 235, 165, 108, 132, 120];
  const [colWidths, setColWidths] = useState<number[]>(() => {
    try {
      const saved = localStorage.getItem('kabal-col-widths');
      const parsed = saved ? JSON.parse(saved) : null;
      return Array.isArray(parsed) && parsed.length === DEFAULT_COL_WIDTHS.length ? parsed : DEFAULT_COL_WIDTHS;
    } catch {
      return DEFAULT_COL_WIDTHS;
    }
  });
  const [resizing, setResizing] = useState<{ index: number; startX: number; startWidth: number } | null>(null);

  const load = async (opts?: { force?: boolean }) => {
    // Не перерисовываем список, пока пользователь тащит карточку на доске
    if (draggingRef.current) return;
    // Опрос (интервал) пропускает тик, пока идёт запись в таблицу — обработчики
    // записей сами перезагружают список по завершении (load({ force: true })).
    if (!opts?.force && mutationDepthRef.current > 0) return;
    // Момент старта: если за время загрузки началась запись, ответ устарел.
    const startTick = mutationTickRef.current;
    setIsRefreshing(true);
    try {
      if (window.kabalAPI) {
        setIsElectron(true);
        const result = await window.kabalAPI.loadOrders();
        if (result.success && result.orders) {
          // Во время загрузки началась запись — лист читали до неё, данные
          // старые, экран не перезаписываем; свежее придёт после записи.
          if (mutationTickRef.current !== startTick) return;
          setOrders(result.orders);
          if (result.settings) {
            // Настройки приходят тем же запросом, что и заявки: правка на другом
            // компьютере доезжает сюда за один тик опроса. Сравниваем, чтобы не
            // перестраивать списки каждый тик впустую.
            setSettings((prev) => {
              const next = normalizeSettings(result.settings);
              return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
            });
          }
          setError('');
        } else {
          setError(result.error || 'Ошибка загрузки заказов из Google Таблицы');
        }
      } else {
        // Веб-режим / демонстрационный режим для браузера
        setIsElectron(false);
        setOrders([...localMockOrders]);
        setError('');
      }
    } catch (e: any) {
      setError(e.message || 'Ошибка соединения');
    } finally {
      setInitialLoading(false);
      setTimeout(() => setIsRefreshing(false), 300);
    }
  };

  // Column resize handlers
  const handleResizeStart = (index: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    // Взводим защиту: click по заголовку после ресайза не должен менять сортировку
    justResizedRef.current = true;
    setResizing({ index, startX: e.clientX, startWidth: colWidths[index] });
  };

  useEffect(() => {
    if (!resizing) return;
    const handleMouseMove = (e: MouseEvent) => {
      const delta = e.clientX - resizing.startX;
      const newWidth = Math.max(40, resizing.startWidth + delta);
      setColWidths((prev) => {
        const next = [...prev];
        next[resizing.index] = newWidth;
        return next;
      });
    };
    const handleMouseUp = () => {
      setColWidths((prev) => {
        localStorage.setItem('kabal-col-widths', JSON.stringify(prev));
        return prev;
      });
      setResizing(null);
      // click приходит сразу после mouseup — снимаем защиту чуть позже
      window.setTimeout(() => {
        justResizedRef.current = false;
      }, 250);
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [resizing]);

  const gridStyle = { gridTemplateColumns: colWidths.map((w) => `${w}px`).join(' ') };

  useEffect(() => {
    load();
    const id = setInterval(load, 15000);
    return () => clearInterval(id);
  }, []);

  // Версия приложения и подписка на статус обновлений
  useEffect(() => {
    const api = window.kabalAPI;
    if (!api) return;
    api.getAppVersion?.().then((v) => setAppVersion(v)).catch(() => {});
    api.getUpdateState?.().then((s) => s && setUpdateState(s)).catch(() => {});
    const unsubscribe = api.onUpdateStatus?.((s) => setUpdateState(s));
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  // Печатника могли удалить из настроек (например, уволился) — сбрасываем выбор
  // и фильтр, иначе в селекте окажется значение, которого больше нет в списке.
  useEffect(() => {
    if (printer && !runtime.printers[printer]) setPrinter('');
  }, [printer, runtime]);

  useEffect(() => {
    const special = ['all', 'free', 'my', 'my-free'];
    if (!special.includes(statusFilter) && !runtime.printers[statusFilter]) {
      setStatusFilter('all');
    }
  }, [statusFilter, runtime]);

  // Сохранение настроек: в приложении — в скрытый лист таблицы (общие для всех),
  // в веб-режиме — в localStorage. Список заявок перечитываем, чтобы значения
  // статусов/печатников в строках сразу перерисовались по новым цветам.
  const handleSaveSettings = async (next: AppSettings): Promise<{ success: boolean; error?: string }> => {
    if (window.kabalAPI?.saveSettings) {
      const result = await window.kabalAPI.saveSettings({ settings: next });
      if (!result.success) {
        return { success: false, error: result.error || 'Не удалось сохранить настройки' };
      }
      const normalized = normalizeSettings(result.settings || next);
      setSettings(normalized);
      saveLocalSettings(normalized);
      setSettingsOpen(false);
      await load({ force: true });
      return { success: true };
    }
    const normalized = normalizeSettings(next);
    setSettings(normalized);
    saveLocalSettings(normalized);
    setSettingsOpen(false);
    return { success: true };
  };

  // Claim Order
  async function handleClaim(order: Order, e?: React.MouseEvent) {
    if (e) e.stopPropagation();
    if (!printer) {
      setError('Сначала выберите себя (печатника) в верхнем меню');
      return;
    }
    setError('');
    setNotice('');
    if (window.kabalAPI) {
      // Пока запись идёт, опрос не должен перезаписывать экран старыми данными
      mutationDepthRef.current += 1;
      mutationTickRef.current += 1;
      try {
        const result = await window.kabalAPI.claimOrder({ rowNumber: order.rowNumber, sheet: order.sheet, printer });
        if (!result.success) {
          setError(result.error || 'Не удалось взять заявку');
          return;
        }
        if (result.warning) setNotice(result.warning);
        await load({ force: true });
      } finally {
        mutationDepthRef.current -= 1;
      }
    } else {
      const current = localMockOrders.find((o) => orderId(o) === orderId(order));
      if (current && current.printer && current.printer !== printer) {
        setError(`Заявка уже взята печатником: ${PRINTERS_CONFIG[current.printer]?.label || current.printer}`);
        return;
      }
      localMockOrders = localMockOrders.map((o) => (orderId(o) === orderId(order) ? { ...o, printer } : o));
      setOrders([...localMockOrders]);
    }
  }

  // ── Пакетное взятие: выделение нескольких заявок сразу ──────────────────────
  const toggleRowSelection = (order: Order) => {
    const id = orderId(order);
    setSelectedRows((prev) => (prev.includes(id) ? prev.filter((r) => r !== id) : [...prev, id]));
  };

  /** Выделить все свободные заявки одного заказчика (частый случай: несколько видов продукции) */
  const selectClientOrders = (client: string) => {
    const rows = orders
      .filter((o) => !o.completed && !o.printer && o.client === client)
      .map((o) => orderId(o));
    if (!rows.length) return;
    setSelectedRows((prev) => Array.from(new Set([...prev, ...rows])));
  };

  async function handleClaimMany(rows: string[]) {
    if (!printer) {
      setError('Сначала выберите себя (печатника) в верхнем меню');
      return;
    }
    // Берём только свободные заявки из текущего списка: занятые и готовые пропускаем
    const targets = orders.filter((o) => rows.includes(orderId(o)) && !o.completed && !o.printer);
    if (!targets.length) {
      setError('Среди выбранных нет свободных заявок');
      setSelectedRows([]);
      return;
    }

    setError('');
    setNotice('');
    setIsBulkClaiming(true);
    mutationDepthRef.current += 1;
    mutationTickRef.current += 1;
    try {
      if (window.kabalAPI?.claimOrders) {
        const result = await window.kabalAPI.claimOrders({
          targets: targets.map((o) => ({ rowNumber: o.rowNumber, sheet: o.sheet })),
          printer,
        });
        if (!result.success) {
          setError(result.error || 'Не удалось взять заявки');
          return;
        }
        const failed = result.failed || [];
        const claimedCount = result.claimed?.length || 0;
        if (failed.length) {
          const details = failed.map((f) => {
            const order = orders.find((o) => o.rowNumber === f.rowNumber && (o.sheet || '') === (f.sheet || ''));
            return `${order ? `№ ${order.orderNumber}` : `строка ${f.rowNumber}${f.sheet ? ` (${f.sheet.replace('Печать_', '')})` : ''}`} — ${f.error}`;
          });
          setError(`Взято: ${claimedCount}. Не удалось взять: ${details.join('; ')}`);
        }
        if (result.warning) {
          setNotice(result.warning);
        } else if (!failed.length) {
          setNotice(`Взято в работу: ${claimedCount} (${PRINTERS_CONFIG[printer]?.label || printer})`);
        }
        setSelectedRows([]);
        await load({ force: true });
      } else {
        localMockOrders = localMockOrders.map((o) =>
          targets.some((t) => orderId(t) === orderId(o)) ? { ...o, printer } : o,
        );
        setOrders([...localMockOrders]);
        setSelectedRows([]);
        setNotice(`Взято в работу: ${targets.length} (${PRINTERS_CONFIG[printer]?.label || printer})`);
      }
    } catch (err: any) {
      setError(err?.message || 'Не удалось взять заявки');
    } finally {
      setIsBulkClaiming(false);
      mutationDepthRef.current -= 1;
    }
  }

  // Смена статуса производства («Монтаж», «Печать», …)
  async function handleSetStatus(order: Order, status: string, e?: React.SyntheticEvent) {
    if (e) e.stopPropagation();
    if ((order.status || '') === status) return;
    setError('');
    setNotice('');

    // Сразу показываем выбранный статус, откат — если запись не удалась
    mutationDepthRef.current += 1;
    mutationTickRef.current += 1;
    try {
      setOrders((prev) => prev.map((o) => (orderId(o) === orderId(order) ? { ...o, status } : o)));

      if (window.kabalAPI?.setOrderStatus) {
        const result = await window.kabalAPI.setOrderStatus({
          rowNumber: order.rowNumber,
          sheet: order.sheet,
          orderNumber: order.orderNumber,
          status,
        });
        if (!result.success) {
          setError(result.error || 'Не удалось сохранить статус заявки');
          await load({ force: true });
        }
      } else {
        localMockOrders = localMockOrders.map((o) => (orderId(o) === orderId(order) ? { ...o, status } : o));
        setOrders([...localMockOrders]);
      }
    } finally {
      mutationDepthRef.current -= 1;
    }
  }

  // Unclaim Order (Release)
  async function handleUnclaim(order: Order, e?: React.MouseEvent) {
    if (e) e.stopPropagation();
    setError('');
    setNotice('');
    if (window.kabalAPI && window.kabalAPI.unclaimOrder) {
      mutationDepthRef.current += 1;
      mutationTickRef.current += 1;
      try {
        const result = await window.kabalAPI.unclaimOrder({ rowNumber: order.rowNumber, sheet: order.sheet });
        if (!result.success) {
          setError(result.error || 'Не удалось освободить заявку');
          return;
        }
        if (result.warning) setNotice(result.warning);
        await load({ force: true });
      } finally {
        mutationDepthRef.current -= 1;
      }
    } else {
      localMockOrders = localMockOrders.map((o) => (orderId(o) === orderId(order) ? { ...o, printer: '', readyBy: '', readyAt: '' } : o));
      setOrders([...localMockOrders]);
    }
  }

  // Отметить чужую заявку «готова, но нужна бумага»: завершение НЕ происходит,
  // метка ложится в скрытый лист и подсвечивает заявку у её владельца.
  async function markOrderReady(order: Order) {
    if (!printer) {
      setError('Сначала выберите себя (печатника) в верхнем меню');
      return;
    }
    setError('');
    setNotice('');
    const ownerLabel = runtime.getPrinter(order.printer)?.label || order.printer || 'владелец';
    const doneText = `Заявка № ${order.orderNumber} отмечена как готовая. Заполнить бумагу и завершить её должен ${ownerLabel}.`;
    mutationDepthRef.current += 1;
    mutationTickRef.current += 1;
    try {
      if (window.kabalAPI?.markOrderReady) {
        const result = await window.kabalAPI.markOrderReady({
          rowNumber: order.rowNumber,
          sheet: order.sheet,
          orderNumber: order.orderNumber,
          printer,
        });
        if (!result.success) {
          setError(result.error || 'Не удалось отметить заявку готовой');
          await load({ force: true });
          return;
        }
        setOrders((prev) =>
          prev.map((o) =>
            orderId(o) === orderId(order)
              ? { ...o, readyBy: result.readyBy || printer, readyAt: result.readyAt || '' }
              : o,
          ),
        );
        setNotice(doneText);
        await load({ force: true });
      } else {
        localMockOrders = localMockOrders.map((o) =>
          orderId(o) === orderId(order) ? { ...o, readyBy: printer, readyAt: 'только что' } : o,
        );
        setOrders([...localMockOrders]);
        setNotice(doneText);
      }
    } finally {
      mutationDepthRef.current -= 1;
    }
  }

  // Снять метку «готова, но нужна бумага» вручную (нажали «Готово» случайно)
  async function handleClearReady(order: Order, e?: React.MouseEvent) {
    if (e) e.stopPropagation();
    setError('');
    setNotice('');
    mutationDepthRef.current += 1;
    mutationTickRef.current += 1;
    try {
      if (window.kabalAPI?.clearOrderReady) {
        const result = await window.kabalAPI.clearOrderReady({
          rowNumber: order.rowNumber,
          sheet: order.sheet,
          orderNumber: order.orderNumber,
        });
        if (!result.success) {
          setError(result.error || 'Не удалось снять метку готовности');
          return;
        }
        setOrders((prev) =>
          prev.map((o) => (orderId(o) === orderId(order) ? { ...o, readyBy: '', readyAt: '' } : o)),
        );
        if (result.cleared !== false) {
          setNotice(`Метка готовности снята с заявки № ${order.orderNumber}`);
        }
        await load({ force: true });
      } else {
        localMockOrders = localMockOrders.map((o) =>
          orderId(o) === orderId(order) ? { ...o, readyBy: '', readyAt: '' } : o,
        );
        setOrders([...localMockOrders]);
        setNotice(`Метка готовности снята с заявки № ${order.orderNumber}`);
      }
    } finally {
      mutationDepthRef.current -= 1;
    }
  }

  // Complete Order: своя заявка — всегда форма завершения; чужая — только если
  // вся бумага (F/G/H) заполнена. Иначе не завершаем, а ставим метку владельцу.
  function handleComplete(order: Order, e?: React.MouseEvent) {
    if (e) e.stopPropagation();
    if (order.printer && printer && order.printer !== printer && !isPaperComplete(order)) {
      void markOrderReady(order);
      return;
    }
    openCompleteForm(order, e);
  }

  // Обновление: загрузка и установка
  const handleUpdateNow = () => {
    window.kabalAPI?.downloadUpdate?.();
  };

  const handleUpdateLater = () => {
    window.kabalAPI?.dismissUpdate?.();
    setUpdateState({ status: 'idle' });
  };

  // Открыть форму завершения с предзаполнением из ТЗ
  const openCompleteForm = (order: Order, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();

    const parsed = parsedOrdersMap.get(orderId(order)) || parseTz(order.tz);
    // Бумага: приоритет тому, что печатник уже записал — в карточке заявки
    // (локальные строки) или ранее сохранённому в F/G. Только если там пусто —
    // подтягиваем виды бумаги из ТЗ. getPaperRows учитывает оба случая.
    const cardRows = getPaperRows(order).map((r) => ({ ...r }));

    // Если форму для этой заявки уже открывали и закрывали без завершения —
    // в localStorage лежит черновик. Он НЕ должен перебивать бумагу, введённую
    // в карточке: карточка — свежие данные (печатник пишет расход на монтажах).
    // Поэтому строки сливаются: непустое значение из карточки, иначе из черновика.
    const draft = loadCompleteDraft(order);
    if (draft) {
      setCompletePapers(mergePaperRows(cardRows, draft.papers));
      setCompletePostpress(draft.postpress);
      setCompleteTarget(order);
      setError('');
      setNotice('');
      return;
    }

    setCompletePapers(cardRows);

    const opLabels = parsed.tags
      .map((id) => TAG_BY_ID[id])
      .filter((t) => t && t.category === 'operation')
      .map((t) => t!.label);
    // Ламинация — первой: короткий код «лам мат30 -2», чтобы печатнику не пришлось
    // выписывать её вручную из длинного текста ТЗ.
    const lamShort = parsed.laminationShort;
    setCompletePostpress(lamShort ? [lamShort, ...opLabels].join(', ') : opLabels.join(', '));

    setCompleteTarget(order);
    setError('');
    setNotice('');
  };

  const closeCompleteForm = () => {
    setCompleteTarget(null);
    setIsCompleting(false);
  };

  // Подтвердить завершение — записать F/G/H/I и закрыть заявку
  async function submitComplete() {
    if (!completeTarget) return;
    // Выражения в полях бумаги («155+53») считаем до записи («208»)
    const papers = completePapers
      .filter((p) => p.qty.trim() || p.density.trim() || p.color.trim())
      .map((p) => ({
        qty: normalizeMathField(p.qty),
        density: normalizeMathField(p.density),
        color: p.color.trim(),
      }));
    const paperQty = papers.map((p) => p.qty.trim()).filter(Boolean).join('\n');
    const paperDensity = papers.map((p) => p.density.trim()).filter(Boolean).join('\n');
    // Цветность — построчно, как F и G: у разных бумаг она разная (4+4 и 1+0).
    const paperColor = papers.map((p) => p.color).filter(Boolean).join('\n');

    setIsCompleting(true);
    mutationDepthRef.current += 1;
    mutationTickRef.current += 1;
    try {
      if (window.kabalAPI) {
        const result = await window.kabalAPI.completeOrder({
          rowNumber: completeTarget.rowNumber,
          sheet: completeTarget.sheet,
          orderNumber: completeTarget.orderNumber,
          printer,
          paperQty,
          paperDensity,
          colorMode: paperColor,
          postpress: completePostpress.trim(),
        });
        if (!result.success) {
          setError(result.error || 'Не удалось завершить заявку');
          setIsCompleting(false);
          return;
        }
        if (result.warning) setNotice(result.warning);
      } else {
        localMockOrders = localMockOrders.map((o) =>
          orderId(o) === orderId(completeTarget)
            ? { ...o, completed: true, paperQuantity: paperQty, paperType: paperDensity, colorMode: paperColor, note: completePostpress, readyBy: '', readyAt: '' }
            : o,
        );
        setOrders([...localMockOrders]);
      }
      closeCompleteForm();
      clearCompleteDraft(completeTarget);
      await load({ force: true });
    } catch (err: any) {
      setError(err.message || 'Ошибка завершения заявки');
      setIsCompleting(false);
    } finally {
      mutationDepthRef.current -= 1;
    }
  }

  // Сохранение «Бумаги» из карточки: строки { qty, density, color } → F, G и H.
  // Печатник пишет расход бумаги на этапе монтажей, не дожидаясь окна завершения.
  async function savePaperQty(target: Order, rows: PaperRow[]) {
    // Выражения («155+53») считаем до записи («208») — в листе должны лежать
    // числа, а не арифметика. normalizeMathField оставляет обычный текст как есть.
    // Цветность («4+4») арифметикой НЕ считать — normalizeMathField её не трогает.
    rows = rows.map((r) => ({
      qty: normalizeMathField(r.qty),
      density: normalizeMathField(r.density),
      color: r.color.trim(),
    }));
    // Строки без данных отбрасываются, остальное склеивается переводом строки —
    // ровно как в completeOrder (F: «100 листов SRA3\n50 листов SRA3»).
    const filled = rows.filter((r) => r.qty.trim() || r.density.trim() || r.color.trim());
    const paperQty = filled.map((r) => r.qty.trim()).filter(Boolean).join('\n');
    const paperDensity = filled.map((r) => r.density.trim()).filter(Boolean).join('\n');
    const paperColor = filled.map((r) => r.color).filter(Boolean).join('\n');
    const order = orders.find((o) => orderId(o) === orderId(target));
    if (order && order.paperQuantity === paperQty && order.paperType === paperDensity && order.colorMode === paperColor) return;

    setError('');
    setNotice('');
    try {
      mutationDepthRef.current += 1;
      mutationTickRef.current += 1;
      if (window.kabalAPI?.savePaperQty) {
        const result = await window.kabalAPI.savePaperQty({
          rowNumber: target.rowNumber,
          sheet: target.sheet,
          paperQty,
          paperDensity,
          paperColor,
        });
        if (!result.success) {
          setError(result.error || 'Не удалось сохранить бумагу');
          return;
        }
      } else {
        localMockOrders = localMockOrders.map((o) =>
          orderId(o) === orderId(target)
            ? { ...o, paperQuantity: paperQty, paperType: paperDensity, colorMode: paperColor }
            : o,
        );
        setOrders([...localMockOrders]);
        return;
      }
      // Обновить в списке сразу, не дожидаясь 15-секундного опроса.
      // Уведомление не показываем: бумагу пишут по ходу работы, баннер только мешает.
      setOrders((prev) =>
        prev.map((o) => (orderId(o) === orderId(target)
          ? { ...o, paperQuantity: paperQty, paperType: paperDensity, colorMode: paperColor }
          : o)),
      );
    } catch (err: any) {
      setError(err.message || 'Ошибка сохранения бумаги');
    } finally {
      mutationDepthRef.current -= 1;
    }
  }

  // Строки бумаги для карточки заявки: из F (кол-во), G (плотность) и H (цветность)
  // по строкам. Если в листе ещё не записано — предзаполняем из ТЗ (paperRowsFromTz):
  // несколько видов бумаги = несколько строк, как окно завершения это делает.
  function rowsFromOrder(order?: Order): PaperRow[] {
    if (!order) return [{ qty: '', density: '', color: '' }];
    const qtyLines = (order.paperQuantity || '').split('\n').map((s) => s.trim());
    const denLines = (order.paperType || '').split('\n').map((s) => s.trim());
    const colorLines = (order.colorMode || '').split('\n').map((s) => s.trim());
    const count = Math.max(qtyLines.length, denLines.length, colorLines.length, 1);
    const rows = Array.from({ length: count }, (_, i) => ({
      qty: qtyLines[i] || '',
      density: denLines[i] || '',
      color: colorLines[i] || '',
    }));

    // В листе уже есть хотя бы одна запись бумаги — не трогаем, что введено
    if (rows.some((r) => r.qty || r.density || r.color)) return rows;

    // В листе пусто — подтягиваем виды бумаги из ТЗ, как в окне завершения.
    // Цветность из ТЗ подставляем ТОЛЬКО когда вид бумаги ровно один: иначе она
    // «одна на всех», а у разных материалов цветность разная (это и просили починить).
    const parsed = parsedOrdersMap.get(orderId(order)) || parseTz(order.tz);
    const fromTz = paperRowsFromTz(parsed);
    if (fromTz.length === 1 && parsed.color) fromTz[0].color = parsed.color;
    return fromTz;
  }

  // Слияние строк бумаги: непустое значение из primary (карточка) побеждает,
  // пустые поля добиваются из secondary (черновик формы). Число строк — максимум.
  function mergePaperRows(
    primary: PaperRow[] | null | undefined,
    secondary: PaperRow[] | null | undefined,
  ): PaperRow[] {
    const a = primary || [];
    const b = secondary || [];
    const len = Math.max(a.length, b.length, 1);
    return Array.from({ length: len }, (_, i) => ({
      qty: (a[i]?.qty || '').trim() ? a[i].qty : (b[i]?.qty || ''),
      density: (a[i]?.density || '').trim() ? a[i].density : (b[i]?.density || ''),
      color: (a[i]?.color || '').trim() ? a[i].color : (b[i]?.color || ''),
    }));
  }

  function getPaperRows(order: Order): PaperRow[] {
    return paperRowsByOrder[orderId(order)] ?? rowsFromOrder(order);
  }

  function updatePaperRow(order: Order, idx: number, field: 'qty' | 'density' | 'color', value: string) {
    setPaperRowsByOrder((prev) => {
      const base = prev[orderId(order)] ?? rowsFromOrder(orders.find((o) => orderId(o) === orderId(order)));
      const next = base.map((r, i) => (i === idx ? { ...r, [field]: value } : r));
      return { ...prev, [orderId(order)]: next };
    });
  }

  function addPaperRow(order: Order) {
    setPaperRowsByOrder((prev) => ({
      ...prev,
      [orderId(order)]: [
        ...(prev[orderId(order)] ?? rowsFromOrder(orders.find((o) => orderId(o) === orderId(order)))),
        { qty: '', density: '', color: '' },
      ],
    }));
  }

  function removePaperRow(order: Order, idx: number) {
    const base = paperRowsByOrder[orderId(order)] ?? rowsFromOrder(orders.find((o) => orderId(o) === orderId(order)));
    const next = base.filter((_, i) => i !== idx);
    setPaperRowsByOrder((prev) => ({ ...prev, [orderId(order)]: next }));
    void savePaperQty(order, next);
  }

  // Уход из поля бумаги в карточке: выражения («155+53») показываем посчитанными
  // («208») и сохраняем результат, а не исходную арифметику. Цветность («4+4»)
  // арифметикой не считается — она просто обрезается от пробелов.
  const handlePaperBlur = (order: Order) => {
    const base = paperRowsByOrder[orderId(order)] ?? rowsFromOrder(orders.find((o) => orderId(o) === orderId(order)));
    const normalized = base.map((r) => ({
      qty: normalizeMathField(r.qty),
      density: normalizeMathField(r.density),
      color: r.color.trim(),
    }));
    setPaperRowsByOrder((prev) => ({ ...prev, [orderId(order)]: normalized }));
    void savePaperQty(order, normalized);
  };

  // То же для строк бумаги в окне завершения.
  const handleCompletePaperBlur = (idx: number) => {
    setCompletePapers((prev) =>
      prev.map((p, i) =>
        i === idx
          ? { qty: normalizeMathField(p.qty), density: normalizeMathField(p.density), color: p.color.trim() }
          : p,
      ),
    );
  };

  const handleCopyOrder = (text: string, e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(text);
    setCopiedOrderId(text);
    setTimeout(() => setCopiedOrderId(null), 2000);
  };
  async function handleOpenFolder(folderPath: string, e: React.MouseEvent) {
    e.stopPropagation();
    setError('');
    setNotice('');
    if (!folderPath) {
      setError('В ТЗ заявки не указан путь к папке');
      return;
    }
    if (!window.kabalAPI?.openFolder) {
      setError('Открытие папки доступно только в приложении (не в браузере)');
      return;
    }
    const result = await window.kabalAPI.openFolder(folderPath);
    if (!result.success) {
      setError(`Не удалось открыть папку: ${result.error || 'неизвестная ошибка'}`);
    }
  }

  // Печать: сначала пробуем файл техкарты из папки заказа,
  // если его нет — печатаем сгенерированную карточку заявки.
  async function handlePrintCard(order: Order, e: React.MouseEvent) {
    e.stopPropagation();
    setError('');
    setNotice('');

    const parsed = parsedOrdersMap.get(orderId(order)) || parseTz(order.tz);

    if (window.kabalAPI?.printOrderDocument) {
      const result = await window.kabalAPI.printOrderDocument({
        folderPath: parsed.folderPath,
        orderNumber: order.orderNumber,
      });

      if (result.success) {
        setNotice(`Печатается файл техкарты: ${result.printedFile || 'документ из папки заявки'}`);
        return;
      }

      // Файла нет (или нет пути) — печатаем техкарту, собранную программой
      if (result.noDocument || !parsed.folderPath) {
        setNotice('Файл техкарты в папке не найден — печатается техкарта из программы');
        window.print();
        return;
      }

      setError(result.error || 'Не удалось напечатать файл техкарты');
      return;
    }

    window.print();
  }

  // Parsed cache
  const parsedOrdersMap = useMemo(() => {
    const map = new Map<string, ParsedTz>();
    for (const o of orders) {
      map.set(orderId(o), parseTz(o.tz, o.paperQuantity, o.paperType));
    }
    return map;
  }, [orders]);

  // Unique materials and products for filter dropdowns
  const availableMaterials = useMemo(() => {
    const set = new Set<string>();
    orders.forEach((o) => {
      const parsed = parsedOrdersMap.get(orderId(o));
      if (parsed?.paper && parsed.paper !== 'Не указана') {
        set.add(parsed.paper);
      }
    });
    return Array.from(set).sort();
  }, [orders, parsedOrdersMap]);

  const availableProducts = useMemo(() => {
    // Полный справочник видов продукции (как у менеджеров) + виды, найденные
    // в текущих заявках. «Другое...» — служебный пункт формы, в фильтр не попадает.
    const set = new Set<string>();
    orders.forEach((o) => {
      const parsed = parsedOrdersMap.get(orderId(o));
      if (parsed?.product) {
        set.add(parsed.product);
      }
    });
    PRODUCT_TYPES.forEach((p) => {
      if (p !== 'Другое...') set.add(p);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ru'));
  }, [orders, parsedOrdersMap]);

  // Status counts
  const stats = useMemo(() => {
    const active = orders.filter((o) => !o.completed);
    const free = active.filter((o) => !o.printer).length;
    const myOrders = printer ? active.filter((o) => o.printer === printer).length : 0;
    // «Мои и свободные» — рабочий экран печатника: свои заявки + то, что можно взять
    const myAndFree = printer ? active.filter((o) => !o.printer || o.printer === printer).length : free;
    const completed = orders.filter((o) => o.completed).length;
    return {
      totalActive: active.length,
      free,
      myOrders,
      myAndFree,
      completed,
    };
  }, [orders, printer]);

  // Filtered and sorted orders
  // Индекс поиска: всё, по чему ищем, приведено к нижнему регистру ОДИН раз,
  // а не на каждую введённую букву. Иначе поиск по 6000+ строкам каждый раз
  // переводил в нижний регистр мегабайты текста ТЗ.
  // Строится только когда поиск реально идёт (hasQuery), иначе 15-секундный
  // опрос каждый раз пересобирал бы индекс впустую.
  const hasQuery = query.trim() !== '';
  const searchIndex = useMemo(() => {
    const map = new Map<string, { number: string; client: string; hay: string }>();
    if (!hasQuery) return map;
    for (const o of orders) {
      const parsed = parsedOrdersMap.get(orderId(o));
      map.set(orderId(o), {
        number: (o.orderNumber || '').toLowerCase(),
        client: (o.client || '').toLowerCase(),
        hay: [o.tz, o.manager, o.paperType, parsed?.product]
          .map((v) => String(v || '').toLowerCase())
          .join('\n'),
      });
    }
    return map;
  }, [orders, parsedOrdersMap, hasQuery]);

  const filteredOrders = useMemo(() => {
    return orders
      .filter((order) => {
        const q = query.trim().toLowerCase();
        const idx = searchIndex.get(orderId(order));
        const matchNumber = q !== '' && Boolean(idx?.number.includes(q));
        const matchClient = q !== '' && Boolean(idx?.client.includes(q));

        // Completed toggle: если идёт поиск по номеру заявки или заказчику —
        // выполненные заявки показываем тоже, галочка «Показать архив» не нужна
        if (!showCompleted && order.completed && !matchNumber && !matchClient) return false;

        // Status Filter
        if (statusFilter === 'free' && order.printer) return false;
        if (statusFilter === 'my') {
          if (!printer || order.printer !== printer) return false;
        }
        // «Мои и свободные»: заявки выбранного печатника плюс ещё не взятые
        if (statusFilter === 'my-free') {
          if (!printer) return false;
          if (order.printer && order.printer !== printer) return false;
        }
        // Фильтр по конкретному печатнику: ключ берётся из PRINTERS_CONFIG,
        // чтобы новый печатник не требовал правки здесь.
        if (PRINTERS_CONFIG[statusFilter] && order.printer !== statusFilter) return false;

        const parsed = parsedOrdersMap.get(orderId(order));

        // Product Filter
        if (productFilter !== 'all' && parsed?.product !== productFilter) {
          return false;
        }

        // Material Filter
        if (materialFilter !== 'all') {
          if (!parsed?.paper.toLowerCase().includes(materialFilter.toLowerCase())) return false;
        }

        // Lamination Filter — источник истины тот же, что у тегов (detectLamination),
        // иначе дропдаун и панель тегов показывали разные наборы заявок.
        if (laminationFilter === 'with') {
          if (!parsed?.hasLamination) return false;
          // Уточнение по виду ламинации (тег из справочника)
          if (laminationKind !== 'all' && !(parsed?.tags || []).includes(laminationKind)) {
            return false;
          }
        } else if (laminationFilter === 'without') {
          if (parsed?.hasLamination) return false;
        }

        // Tag Filter: внутри категории — ИЛИ, между категориями — И
        if (selectedTags.length > 0) {
          const orderTags = parsed?.tags || [];
          const byCategory = new Map<TagCategory, string[]>();
          for (const id of selectedTags) {
            const def = TAG_BY_ID[id];
            if (!def) continue;
            const list = byCategory.get(def.category) || [];
            list.push(id);
            byCategory.set(def.category, list);
          }
          for (const ids of byCategory.values()) {
            if (!ids.some((id) => orderTags.includes(id))) return false;
          }
        }

        // Search Query
        if (q) {
          if (!matchNumber && !matchClient && !(idx && idx.hay.includes(q))) {
            return false;
          }
        }

        return true;
      })
      .sort((a, b) => {
        const parsedA = parsedOrdersMap.get(orderId(a));
        const parsedB = parsedOrdersMap.get(orderId(b));
        const countOperations = (tags?: string[]) =>
          (tags || []).filter((id) => TAG_BY_ID[id]?.category === 'operation').length;
        let cmp = 0;

        if (sortBy === 'number') {
          cmp = (Number(a.orderNumber) || 0) - (Number(b.orderNumber) || 0);
        } else if (sortBy === 'deadline') {
          const aDate = parseDateTimeValue(a.deadline);
          const bDate = parseDateTimeValue(b.deadline);
          cmp = Number.isNaN(aDate) || Number.isNaN(bDate)
            ? (a.deadline || '').localeCompare(b.deadline || '', 'ru')
            : aDate - bDate;
        } else if (sortBy === 'client') {
          cmp = (a.client || '').localeCompare(b.client || '', 'ru');
        } else if (sortBy === 'product') {
          cmp = (parsedA?.product || '').localeCompare(parsedB?.product || '', 'ru');
        } else if (sortBy === 'quantity') {
          cmp = (parsedA?.quantity || '').localeCompare(parsedB?.quantity || '', 'ru', { numeric: true });
        } else if (sortBy === 'paper') {
          cmp = (parsedA?.paper || '').localeCompare(parsedB?.paper || '', 'ru');
        } else if (sortBy === 'folder') {
          cmp = (parsedA?.folderPath || '').localeCompare(parsedB?.folderPath || '', 'ru');
        } else if (sortBy === 'operations') {
          cmp = countOperations(parsedA?.tags) - countOperations(parsedB?.tags);
        } else if (sortBy === 'printer') {
          cmp = (a.printer || '').localeCompare(b.printer || '', 'ru');
        } else if (sortBy === 'status') {
          // Порядок статусов как в выпадающем списке, без статуса — в конце
          const statusA = STATUS_SORT_INDEX.get(a.status || '') ?? 99;
          const statusB = STATUS_SORT_INDEX.get(b.status || '') ?? 99;
          cmp = statusA - statusB;
        }

        return sortDirection === 'asc' ? cmp : -cmp;
      });
  }, [
    orders,
    showCompleted,
    statusFilter,
    printer,
    productFilter,
    materialFilter,
    laminationFilter,
    laminationKind,
    selectedTags,
    query,
    sortBy,
    sortDirection,
    parsedOrdersMap,
    searchIndex,
    runtime,
  ]);

  // Свободные заявки текущего списка — только их можно выделить и взять пакетом
  const selectableFreeRows = useMemo(
    () => filteredOrders.filter((o) => !o.completed && !o.printer).map((o) => orderId(o)),
    [filteredOrders],
  );

  // ── Инфинити-скролл ───────────────────────────────────────────────────────
  // В архиве бывают тысячи строк: рендерим первые 40 и досыпаем по мере прокрутки.
  // Новый фильтр/сортировка — снова с первой порции, иначе пользователь
  // остаётся на «дне» старого списка.
  useEffect(() => {
    setVisibleCount(40);
  }, [query, statusFilter, productFilter, materialFilter, laminationFilter, laminationKind, showCompleted, printer, selectedTags, sortBy, sortDirection]);

  const visibleOrders = useMemo(
    () => filteredOrders.slice(0, visibleCount),
    [filteredOrders, visibleCount],
  );

  const loadMoreRef = React.useRef<HTMLDivElement | null>(null);
  const hasMore = visibleCount < filteredOrders.length;

  useEffect(() => {
    if (!hasMore) return;
    const node = loadMoreRef.current;
    if (!node) return;
    // root = контейнер списка: страница не скроллится целиком, скролл внутри main.
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => prev + 40);
        }
      },
      { rootMargin: '400px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, visibleCount, filteredOrders.length]);

  const selectedFreeRows = useMemo(
    () => selectedRows.filter((row) => selectableFreeRows.includes(row)),
    [selectedRows, selectableFreeRows],
  );

  const allFreeSelected = selectableFreeRows.length > 0 && selectedFreeRows.length === selectableFreeRows.length;

  const toggleSelectAllFree = () => {
    setSelectedRows(allFreeSelected ? [] : selectableFreeRows);
  };

  // После обновления таблицы выделение чистим от заявок, которые уже взяли или завершили
  useEffect(() => {
    setSelectedRows((prev) => {
      const next = prev.filter((id) =>
        orders.some((o) => orderId(o) === id && !o.completed && !o.printer),
      );
      return next.length === prev.length ? prev : next;
    });
  }, [orders]);

  const toggleSort = (field: string) => {
    // Ресайз границы колонки не должен заодно менять сортировку
    if (justResizedRef.current) return;
    if (sortBy === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortDirection('asc');
    }
  };

  const toggleTag = (id: string) => {
    setSelectedTags((prev) => (prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]));
  };

  const toggleCat = (cat: string) => {
    setExpandedCats((prev) => ({ ...prev, [cat]: !prev[cat] }));
  };

  // Сколько заявок содержит каждый тег — только ещё не готовые (архив не считаем)
  const tagCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const order of orders) {
      if (order.completed) continue;
      const tags = parsedOrdersMap.get(orderId(order))?.tags || [];
      for (const id of tags) map.set(id, (map.get(id) || 0) + 1);
    }
    return map;
  }, [orders, parsedOrdersMap]);

  // Срок сдачи «сегодня» — выделяем, чтобы сразу было видно, что заявка сдаётся сегодня.
  // Разбор дат общий с Канбаном (двузначный год, время через перевод строки).
  const isDeadlineToday = (deadline: string): boolean => getDeadlineState(deadline) === 'today';

  const getUrgencyBadge = (deadline: string) => {
    if (!deadline) return null;
    const lower = deadline.toLowerCase();
    // Quick heuristic
    if (lower.includes('сроч') || lower.includes('горит') || lower.includes('сегодня') || lower.includes('17.10')) {
      return <span className="urgency-badge urgent">Срочно</span>;
    }
    return null;
  };

  return (
    <SettingsContext.Provider value={runtime}>
    <div className="app-container">
      {/* Top Header */}
      <header className="app-header">
        <div className="header-brand">
          <div className="logo-icon">
            <PrinterIcon size={22} className="text-blue-600" />
          </div>
          <div>
            <div className="brand-title-wrap">
              <h1>Оскар-Принт Производство</h1>
              <button
                className={`version-pill ${updateState?.status === 'checking' ? 'checking' : ''}`}
                onClick={() => window.kabalAPI?.checkUpdates?.()}
                title={isElectron ? 'Проверить обновления' : 'Проверка обновлений доступна в приложении'}
              >
                v{appVersion || '1.0.0'}
              </button>
              {!isElectron && <span className="badge-preview">Веб-режим</span>}
              {updateState?.status === 'available' && (
                <span className="badge-update" title="Доступно обновление приложения">
                  Обновление {updateState.version}
                </span>
              )}
              {updateState?.status === 'downloading' && (
                <span className="badge-update" title="Идёт загрузка обновления">
                  Загрузка {updateState.percent ?? 0}%
                </span>
              )}
              {updateState?.status === 'downloaded' && (
                <span className="badge-update" title="Обновление загружено, перезапустите приложение">
                  Готово к установке
                </span>
              )}
            </div>
            <p className="brand-subtitle">Компактный диспетчер производственных заявок печати</p>
          </div>
        </div>

        {/* User Identity Selector + Настройки */}
        <div className="header-right">
        <div className="printer-identity-card">
          <div className="identity-label">
            <User size={15} />
            <span>Печатник:</span>
          </div>
          <select
            className="identity-select"
            value={printer}
            onChange={(e) => {
              setPrinter(e.target.value);
            }}
          >
            <option value="">-- Выберите себя --</option>
            {Object.entries(PRINTERS_CONFIG).map(([key, config]) => (
              <option key={key} value={key}>
                {config.label} ({key})
              </option>
            ))}
          </select>
          {printer && (
            <span className="printer-chip" style={badgeStyle(PRINTERS_CONFIG[printer]?.color)}>
              {PRINTERS_CONFIG[printer]?.label}
            </span>
          )}
        </div>
        <button
          type="button"
          className="btn-settings"
          onClick={() => setSettingsOpen(true)}
          title="Настройки: печатники и статусы производства"
        >
          <Settings size={16} />
          <span>Настройки</span>
        </button>
        </div>
      </header>

      {/* Stats Counter Bar */}
      <div className="stats-bar">
        <div
          className={`stat-pill ${statusFilter === 'all' ? 'active' : ''}`}
          onClick={() => setStatusFilter('all')}
        >
          <span className="stat-label">Всего активных:</span>
          <span className="stat-value">{stats.totalActive}</span>
        </div>

        <div
          className={`stat-pill free-pill ${statusFilter === 'free' ? 'active' : ''}`}
          onClick={() => setStatusFilter('free')}
        >
          <span className="stat-indicator green-dot" />
          <span className="stat-label">Свободные (ждут):</span>
          <span className="stat-value">{stats.free}</span>
        </div>

        {printer && (
          <div
            className={`stat-pill myfree-pill ${statusFilter === 'my-free' ? 'active' : ''}`}
            onClick={() => setStatusFilter('my-free')}
            title="Мои заявки плюс ещё свободные — рабочий список печатника"
          >
            <span className="stat-indicator violet-dot" />
            <span className="stat-label">Мои и свободные ({PRINTERS_CONFIG[printer]?.label}):</span>
            <span className="stat-value">{stats.myAndFree}</span>
          </div>
        )}

        {printer && (
          <div
            className={`stat-pill my-pill ${statusFilter === 'my' ? 'active' : ''}`}
            onClick={() => setStatusFilter('my')}
          >
            <span className="stat-indicator blue-dot" />
            <span className="stat-label">Мои в работе ({PRINTERS_CONFIG[printer]?.label}):</span>
            <span className="stat-value">{stats.myOrders}</span>
          </div>
        )}

        {/* Per-printer pills */}
        {Object.entries(PRINTERS_CONFIG).map(([key, config]) => {
          const count = orders.filter((o) => !o.completed && o.printer === key).length;
          return (
            <div
              key={key}
              className={`stat-pill ${statusFilter === key ? 'active' : ''}`}
              onClick={() => setStatusFilter(key as any)}
            >
              <span className="stat-label">{config.label}:</span>
              <span className="stat-value">{count}</span>
            </div>
          );
        })}

        <div
          className={`stat-pill done-pill ${showCompleted ? 'active' : ''}`}
          onClick={() => setShowCompleted(!showCompleted)}
        >
          <span className="stat-label">Выполненные:</span>
          <span className="stat-value">{stats.completed}</span>
        </div>

        <button
          className={`btn-refresh ${isRefreshing ? 'spinning' : ''}`}
          onClick={() => load()}
          title="Обновить таблицу из Google Sheets"
        >
          <RefreshCw size={15} />
          <span>{isRefreshing ? 'Синхронизация...' : 'Обновить'}</span>
        </button>
      </div>

      {error && (
        <div className="error-banner">
          <AlertTriangle size={18} />
          <span>{error}</span>
          <button onClick={() => setError('')}>✕</button>
        </div>
      )}

      {notice && (
        <div className="notice-banner">
          <AlertTriangle size={18} />
          <span>{notice}</span>
          <button onClick={() => setNotice('')}>✕</button>
        </div>
      )}

      {/* Control Panel: Filters, Search, Sorting */}
      <div className="control-panel">
        {/* Search */}
        <div className={`search-box ${searchPending ? 'search-busy' : ''}`}>
          <Search size={16} className="search-icon" />
          <input
            type="text"
            placeholder="Поиск по № заявки, клиенту, ТЗ, менеджеру, материалу..."
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
          />
          {searchPending && <RefreshCw size={14} className="search-spinner" />}
          {!searchPending && queryInput && (
            <button className="clear-search" onClick={() => { setQueryInput(''); setQuery(''); }}>
              ✕
            </button>
          )}
        </div>

        {/* Filters Group */}
        <div className="filters-group">
          {/* Status Filter Dropdown */}
          <div className="filter-item">
            <span className="filter-label">Статус:</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
            >
              <option value="all">Все статусы</option>
              <option value="free">🟢 Только свободные (не в работе)</option>
              {printer && <option value="my">👤 Только мои ({PRINTERS_CONFIG[printer]?.label})</option>}
              {printer && <option value="my-free">👤 Мои и свободные ({PRINTERS_CONFIG[printer]?.label})</option>}
              {Object.entries(PRINTERS_CONFIG).map(([key, config]) => (
                <option key={key} value={key}>
                  {config.label} ({key})
                </option>
              ))}
            </select>
          </div>

          {/* Product Filter */}
          <div className="filter-item">
            <span className="filter-label">Продукция:</span>
            <select
              value={productFilter}
              onChange={(e) => setProductFilter(e.target.value)}
            >
              <option value="all">Все виды</option>
              {availableProducts.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>

          {/* Material Filter */}
          <div className="filter-item">
            <span className="filter-label">Материал:</span>
            <select
              value={materialFilter}
              onChange={(e) => setMaterialFilter(e.target.value)}
            >
              <option value="all">Любой материал</option>
              <option value="мелован">Мелованная бумага</option>
              <option value="color copy">Color Copy</option>
              <option value="картон">Картон</option>
              <option value="самоклей">Самоклейка</option>
              <option value="офсет">Офсетная</option>
            </select>
          </div>

          {/* Lamination Filter */}
          <div className="filter-item">
            <span className="filter-label">Ламинация:</span>
            <select
              value={laminationFilter}
              onChange={(e) => {
                setLaminationFilter(e.target.value);
                // При смене режима сбрасываем уточнение, если оно больше не нужно
                if (e.target.value !== 'with') setLaminationKind('all');
              }}
            >
              <option value="all">Любая</option>
              <option value="with">С ламинацией</option>
              <option value="without">Без ламинации</option>
            </select>
          </div>

          {/* Вид ламинации — появляется только при выборе «С ламинацией» */}
          {laminationFilter === 'with' && (
            <div className="filter-item filter-item-sub">
              <span className="filter-label">Вид:</span>
              <select
                value={laminationKind}
                onChange={(e) => setLaminationKind(e.target.value)}
              >
                <option value="all">Любой вид</option>
                <option value="lam-glyantsevaya">Глянцевая</option>
                <option value="lam-matovaya">Матовая</option>
                <option value="lam-soft-touch">Софт-тач (Soft-Touch)</option>
              </select>
            </div>
          )}

          {/* Show Completed Toggle */}
          <label className="toggle-completed">
            <input
              type="checkbox"
              checked={showCompleted}
              onChange={(e) => setShowCompleted(e.target.checked)}
            />
            <span>Показать архив ({stats.completed})</span>
          </label>
        </div>

        {/* Tag Filter Panel */}
        <div className="tag-filter-panel">
          <button
            className={`tag-panel-toggle ${selectedTags.length ? 'has-active' : ''}`}
            onClick={() => setTagPanelOpen((v) => !v)}
          >
            <Tag size={14} />
            <span>Фильтр по работам, материалам и продукции</span>
            {selectedTags.length > 0 && <span className="tag-count-badge">{selectedTags.length}</span>}
            {tagPanelOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>

          {selectedTags.length > 0 && (
            <div className="tag-active-row">
              {selectedTags.map((id) => (
                <button key={id} className="tag-chip active" onClick={() => toggleTag(id)}>
                  {TAG_BY_ID[id]?.label}
                  <span className="tag-chip-x">✕</span>
                </button>
              ))}
              <button className="tag-clear" onClick={() => setSelectedTags([])}>
                Сбросить все
              </button>
            </div>
          )}

          {tagPanelOpen && (
            <div className="tag-panel-body">
              <div className="tag-search-box">
                <div className="tag-search-inner">
                  <Search size={15} className="tag-search-icon" />
                  <input
                    autoFocus
                    type="text"
                    placeholder="Найти тег: уф, биговка, мелованная…"
                    value={tagSearch}
                    onChange={(e) => setTagSearch(e.target.value)}
                  />
                  {tagSearch && (
                    <button className="tag-search-clear" onClick={() => setTagSearch('')} title="Очистить">
                      ✕
                    </button>
                  )}
                </div>
              </div>

              {(() => {
                const q = tagSearch.trim().toLowerCase();
                const groups = CATEGORY_ORDER.map((cat) => {
                  // По алфавиту, а не по числу заявок: печатник ищет глазами
                  // нужную операцию, а не самую частую.
                  const all = TAGS_BY_CATEGORY[cat]
                    .filter((t) => (tagCounts.get(t.id) || 0) > 0)
                    .sort((a, b) => a.label.localeCompare(b.label, 'ru'));
                  const matched = q ? all.filter((t) => t.label.toLowerCase().includes(q)) : all;
                  return { cat, matched, total: all.length };
                }).filter((g) => g.matched.length > 0);

                if (groups.length === 0) {
                  return <div className="tag-empty">Ничего не найдено по запросу «{tagSearch}»</div>;
                }

                return groups.map(({ cat, matched, total }) => {
                  const isOpen = q ? true : !!expandedCats[cat];
                  const activeInCat = matched.filter((t) => selectedTags.includes(t.id)).length;
                  return (
                    <div key={cat} className="tag-group-block">
                      <button className="tag-group-header" onClick={() => toggleCat(cat)}>
                        {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        <span className="tag-group-name">{CATEGORY_LABELS[cat]}</span>
                        <span className="tag-group-count">
                          {q ? `${matched.length} из ${total}` : total}
                        </span>
                        {activeInCat > 0 && <span className="tag-group-active">{activeInCat} выбрано</span>}
                      </button>
                      {isOpen && (
                        <div className="tag-group-chips">
                          {matched.map((tag) => {
                            const count = tagCounts.get(tag.id) || 0;
                            const active = selectedTags.includes(tag.id);
                            return (
                              <button
                                key={tag.id}
                                className={`tag-chip ${active ? 'active' : ''}`}
                                onClick={() => toggleTag(tag.id)}
                                title={`${tag.label} — заявок: ${count}`}
                              >
                                {tag.label}
                                <span className="tag-chip-count">{count}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                });
              })()}
            </div>
          )}
        </div>
      </div>

      {/* Переключатель вкладок: таблица и Канбан-доска */}
      <div className="view-tabs">
        <button
          className={`view-tab ${view === 'table' ? 'active' : ''}`}
          onClick={() => {
            setView('table');
            try {
              localStorage.setItem('kabal-view', 'table');
            } catch {}
          }}
        >
          Заявки
          <span className="view-tab-count">{filteredOrders.length}</span>
        </button>
        <button
          className={`view-tab ${view === 'kanban' ? 'active' : ''}`}
          onClick={() => {
            setView('kanban');
            try {
              localStorage.setItem('kabal-view', 'kanban');
            } catch {}
          }}
        >
          Канбан
          <span className="view-tab-count">{filteredOrders.filter((o) => !o.completed).length}</span>
        </button>
        <button
          className={`view-tab ${view === 'calendar' ? 'active' : ''}`}
          onClick={() => {
            setView('calendar');
            try {
              localStorage.setItem('kabal-view', 'calendar');
            } catch {}
          }}
        >
          Календарь
          <span className="view-tab-count">{orders.filter((o) => !o.completed).length}</span>
        </button>
      </div>

      {/* Пакетное взятие: появляется, когда выделены свободные заявки */}
      {view === 'table' && selectedFreeRows.length > 0 && (
        <div className="bulk-actions-bar">
          <span className="bulk-count">
            Выбрано заявок: <strong>{selectedFreeRows.length}</strong>
          </span>
          <button
            className="btn-claim-large bulk-claim"
            onClick={() => handleClaimMany(selectedFreeRows)}
            disabled={!printer || isBulkClaiming}
            title={printer ? `Взять все выбранные заявки на ${PRINTERS_CONFIG[printer]?.label}` : 'Выберите себя в меню «Печатник»'}
          >
            <User size={15} />
            {isBulkClaiming
              ? 'Берём…'
              : `Взять в работу${printer ? ` (${PRINTERS_CONFIG[printer]?.label})` : ''}`}
          </button>
          <button className="bulk-link" onClick={toggleSelectAllFree}>
            {allFreeSelected ? 'Снять выделение' : 'Выделить все свободные'}
          </button>
          <button className="bulk-link bulk-link-muted" onClick={() => setSelectedRows([])}>
            Сбросить
          </button>
        </div>
      )}

      {/* Main Table / Compact List */}
      {view === 'table' && (
      <main className="orders-wrapper">
        <div className="compact-table-container">
          {/* Table Header with interactive sort clicks */}
          <div className="compact-table-header" style={gridStyle}>
            <div className="col col-select" onClick={(e) => e.stopPropagation()}>
              <input
                type="checkbox"
                className="row-select-box"
                checked={allFreeSelected}
                disabled={selectableFreeRows.length === 0}
                onChange={toggleSelectAllFree}
                title="Выделить все свободные заявки"
                ref={(el) => {
                  if (el) el.indeterminate = selectedFreeRows.length > 0 && !allFreeSelected;
                }}
              />
            </div>
            <div className="col col-num" onClick={() => toggleSort('number')}>
              <span>№ Заявки</span>
              {sortBy === 'number' && (sortDirection === 'asc' ? ' ↑' : ' ↓')}
              <div className="resize-handle" onMouseDown={(e) => handleResizeStart(1, e)} />
            </div>
            <div className="col col-dates" onClick={() => toggleSort('deadline')}>
              <span>Срок сдачи</span>
              {sortBy === 'deadline' && (sortDirection === 'asc' ? ' ↑' : ' ↓')}
              <div className="resize-handle" onMouseDown={(e) => handleResizeStart(2, e)} />
            </div>
            <div className="col col-client" onClick={() => toggleSort('client')}>
              <span>Заказчик</span>
              {sortBy === 'client' && (sortDirection === 'asc' ? ' ↑' : ' ↓')}
              <div className="resize-handle" onMouseDown={(e) => handleResizeStart(3, e)} />
            </div>
            <div className="col col-product" onClick={() => toggleSort('product')}>
              <span>Вид продукции</span>
              {sortBy === 'product' && (sortDirection === 'asc' ? ' ↑' : ' ↓')}
              <div className="resize-handle" onMouseDown={(e) => handleResizeStart(4, e)} />
            </div>
            <div className="col col-qty" onClick={() => toggleSort('quantity')}>
              <span>Тираж</span>
              {sortBy === 'quantity' && (sortDirection === 'asc' ? ' ↑' : ' ↓')}
              <div className="resize-handle" onMouseDown={(e) => handleResizeStart(5, e)} />
            </div>
            <div className="col col-folder" onClick={() => toggleSort('folder')}>
              <span>Папка</span>
              {sortBy === 'folder' && (sortDirection === 'asc' ? ' ↑' : ' ↓')}
              <div className="resize-handle" onMouseDown={(e) => handleResizeStart(6, e)} />
            </div>
            <div className="col col-paper" onClick={() => toggleSort('paper')}>
              <span>Материал / Ламинация</span>
              {sortBy === 'paper' && (sortDirection === 'asc' ? ' ↑' : ' ↓')}
              <div className="resize-handle" onMouseDown={(e) => handleResizeStart(7, e)} />
            </div>
            <div className="col col-tags" onClick={() => toggleSort('operations')}>
              <span>Работы / Операции</span>
              {sortBy === 'operations' && (sortDirection === 'asc' ? ' ↑' : ' ↓')}
              <div className="resize-handle" onMouseDown={(e) => handleResizeStart(8, e)} />
            </div>
            <div className="col col-printer" onClick={() => toggleSort('printer')}>
              <span>Печатник</span>
              {sortBy === 'printer' && (sortDirection === 'asc' ? ' ↑' : ' ↓')}
              <div className="resize-handle" onMouseDown={(e) => handleResizeStart(9, e)} />
            </div>
            <div className="col col-status" onClick={() => toggleSort('status')}>
              <span>Статус</span>
              {sortBy === 'status' && (sortDirection === 'asc' ? ' ↑' : ' ↓')}
              <div className="resize-handle" onMouseDown={(e) => handleResizeStart(10, e)} />
            </div>
            <div className="col col-actions">
              <span>Действие</span>
            </div>
          </div>

          {/* Table Rows */}
          {initialLoading && orders.length === 0 ? (
            <div className="list-loading">
              <RefreshCw size={26} className="list-spinner" />
              <span>Загружаем заявки из таблицы…</span>
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="empty-state">
              <Package size={40} className="text-slate-400" />
              <h3>Заявок не найдено</h3>
              <p>Попробуйте сбросить фильтры или изменить поисковый запрос</p>
              <button
                className="btn-reset"
                onClick={() => {
                  setQueryInput('');
                  setQuery('');
                  setStatusFilter('all');
                  setProductFilter('all');
                  setMaterialFilter('all');
                  setLaminationFilter('all');
                  setShowCompleted(false);
                  setSelectedTags([]);
                }}
              >
                Сбросить фильтры
              </button>
            </div>
          ) : (
            <div className="compact-table-body">
              {visibleOrders.map((order) => {
                const parsed = parsedOrdersMap.get(orderId(order)) || parseTz(order.tz);
                const isExpanded = expandedId === orderId(order);
                const isMyOrder = printer && order.printer === printer;
                const printerConfig = runtime.getPrinter(order.printer);
                const statusConfig = runtime.getStatus(order.status);
                const statusInList = !order.status || Boolean(STATUS_BY_ID[order.status]);
                const paperComplete = isPaperComplete(order);
                // Метка «готова, но нужна бумага» (ставит чужой печатник, нажав «Завершить»)
                const readyMark = Boolean(order.readyBy) && !order.completed;
                const ownerReady = readyMark && Boolean(isMyOrder);
                const readyById = runtime.getPrinter(order.readyBy)?.label || order.readyBy || '';
                // Подкраска статусом: первые две ячейки (№ и срок) + плавный переход
                // в цвет печатника. Граница = отступ строки 14px + чекбокс + № + срок
                // и три зазора по 8px (колонка выделения теперь первая).
                const statusWashStop =
                  14 + (colWidths[0] || 0) + 8 + (colWidths[1] || 0) + 8 + (colWidths[2] || 0) + 8;
                const showStatusWash = Boolean(statusConfig) && !order.completed;

                return (
                  <div
                    key={orderId(order)}
                    className={`order-row-group ${isExpanded ? 'expanded' : ''} ${order.completed ? 'completed' : ''} ${order.printer ? 'claimed' : 'free'} ${selectedRows.includes(orderId(order)) ? 'selected' : ''} ${ownerReady ? 'owner-ready' : ''} ${readyMark && !ownerReady ? 'ready-waiting' : ''}`}
                    style={
                      order.printer && printerConfig && !order.completed
                        ? ({
                            '--row-tint': hexToRgba(printerConfig.color, 0.13),
                            '--row-tint-hover': hexToRgba(printerConfig.color, 0.2),
                            '--row-accent': printerConfig.color,
                          } as React.CSSProperties)
                        : undefined
                    }
                  >
                    {/* Compact Single-Line Row */}
                    <div
                      className="compact-row"
                      style={gridStyle}
                      onClick={() => setExpandedId(isExpanded ? null : orderId(order))}
                    >
                      {showStatusWash && statusConfig && (
                        <div
                          className="row-status-wash"
                          aria-hidden="true"
                          style={{
                            background: `linear-gradient(90deg, ${hexToRgba(statusConfig.color, 0.5)} 0px, ${hexToRgba(statusConfig.color, 0.5)} ${statusWashStop}px, ${hexToRgba(statusConfig.color, 0)} ${statusWashStop + 250}px)`,
                          }}
                        />
                      )}
                      {/* Выделение для пакетного взятия — только свободные заявки */}
                      <div className="col col-select" onClick={(e) => e.stopPropagation()}>
                        {!order.completed && !order.printer ? (
                          <input
                            type="checkbox"
                            className="row-select-box"
                            checked={selectedRows.includes(orderId(order))}
                            onChange={() => toggleRowSelection(order)}
                            title="Выбрать заявку для пакетного взятия в работу"
                          />
                        ) : (
                          <span className="row-select-empty" />
                        )}
                      </div>

                      {/* Order Number */}
                      <div className="col col-num">
                        <div className="order-num-tag">
                          <strong>№ {order.orderNumber}</strong>
                          {order.sheet && order.sheet !== BASE_SHEET_TITLE && (
                            <span className="sheet-year-tag" title={`Заявка на листе «${order.sheet}»`}>
                              {order.sheet.replace('Печать_', '')}
                            </span>
                          )}
                          <button
                            className="btn-copy-num"
                            title="Скопировать номер"
                            onClick={(e) => handleCopyOrder(order.orderNumber, e)}
                          >
                            {copiedOrderId === order.orderNumber ? <Check size={12} /> : <Copy size={12} />}
                          </button>
                        </div>
                        {order.manager && <span className="manager-tag">{order.manager}</span>}
                      </div>

                      {/* Dates */}
                      <div className="col col-dates">
                        <div className="dates-flow">
                          <span className={`date-deadline ${isDeadlineToday(order.deadline) ? 'today' : ''}`} title="Срок сдачи">
                            {order.deadline || '—'}
                          </span>
                        </div>
                        {isDeadlineToday(order.deadline) && <span className="urgency-badge today">Сегодня</span>}
                        {getUrgencyBadge(order.deadline)}
                      </div>

                      {/* Client */}
                      <div className="col col-client">
                        <span className="client-name" title={order.client}>
                          {order.client}
                        </span>
                      </div>

                      {/* Product — только вид продукции, без цветности и примечаний */}
                      <div className="col col-product">
                        <span className="product-badge" title={parsed.product}>
                          {parsed.product}
                        </span>
                      </div>

                      {/* Quantity */}
                      <div className="col col-qty">
                        <span className="qty-value" title={parsed.quantity}>
                          {parsed.quantity}
                        </span>
                        {order.paperQuantity && order.paperQuantity !== parsed.quantity && (
                          <span className="paper-qty-sub" title={order.paperQuantity}>
                            {order.paperQuantity}
                          </span>
                        )}
                      </div>

                      {/* Папка заказа */}
                      <div className="col col-folder">
                        {parsed.folderPath ? (
                          <button
                            className="btn-open-folder"
                            title={`Открыть папку: ${parsed.folderPath}`}
                            onClick={(e) => handleOpenFolder(parsed.folderPath, e)}
                          >
                            {isRemoteResource(parsed.folderPath) ? <Globe2 size={14} /> : <FolderOpen size={14} />}
                            <span>Открыть</span>
                          </button>
                        ) : (
                          <span className="folder-missing" title="В ТЗ не указан путь к папке">—</span>
                        )}
                      </div>

                      {/* Material & Lamination */}
                      <div className="col col-paper">
                        <span className="paper-text" title={parsed.paper}>
                          {parsed.paper}
                        </span>
                        {parsed.lamination && parsed.lamination !== '—' && (
                          <span className="lamination-tag" title={parsed.lamination}>
                            {parsed.lamination}
                          </span>
                        )}
                      </div>

                      {/* Работы / Операции */}
                      <div className="col col-tags">
                        {(() => {
                          const opTags = parsed.tags
                            .map((id) => TAG_BY_ID[id])
                            .filter((t) => t && t.category === 'operation');
                          if (opTags.length === 0) return <span className="tags-empty">—</span>;
                          const shown = opTags.slice(0, 3);
                          const rest = opTags.length - shown.length;
                          return (
                            <>
                              {shown.map((t) => (
                                <button
                                  key={t.id}
                                  className={`op-chip ${selectedTags.includes(t.id) ? 'selected' : ''}`}
                                  title={`Фильтровать по: ${t.label}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleTag(t.id);
                                  }}
                                >
                                  {t.label}
                                </button>
                              ))}
                              {rest > 0 && (
                                <span className="op-chip-more" title={opTags.map((t) => t.label).join(', ')}>
                                  +{rest}
                                </span>
                              )}
                            </>
                          );
                        })()}
                      </div>

                      {/* Печатник */}
                      <div className="col col-printer">
                        {order.printer ? (
                          <span
                            className="status-badge"
                            style={badgeStyle(printerConfig?.color)}
                          >
                            <User size={13} />
                            {printerConfig?.label || order.printer}
                          </span>
                        ) : (
                          <span className="status-badge badge-free">
                            <span className="pulse-dot" />
                            Свободна
                          </span>
                        )}
                      </div>

                      {/* Статус производства — выпадающий список в рамке статуса */}
                      <div
                        className={`col col-status ${order.editMark || readyMark ? 'has-edit-mark' : ''}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {readyMark && (
                          <span
                            className={`ready-chip ${ownerReady ? 'ready-chip-owner' : ''}`}
                            title={`Готовой заявку отметил ${readyById}${order.readyAt ? ` · ${order.readyAt}` : ''}${
                              paperComplete ? ' · бумага заполнена' : ' · бумага не заполнена'
                            }`}
                          >
                            <span>
                              {ownerReady
                                ? paperComplete
                                  ? 'Готова — заверши'
                                  : 'Готова — заполни бумагу'
                                : paperComplete
                                  ? 'Готова к завершению'
                                  : 'Готова — ждёт бумагу'}
                            </span>
                            <button
                              type="button"
                              className="ready-chip-x"
                              title="Снять метку готовности (если нажали случайно)"
                              onClick={(e) => handleClearReady(order, e)}
                            >
                              ✕
                            </button>
                          </span>
                        )}
                        {order.completed ? (
                          <span className="status-badge badge-done">
                            <CheckCircle2 size={13} />
                            Готово
                          </span>
                        ) : (
                          <select
                            className={`status-select ${statusConfig ? '' : 'status-empty'}`}
                            style={statusConfig ? badgeStyle(statusConfig.color) : undefined}
                            value={order.status || ''}
                            title="Статус заявки"
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => handleSetStatus(order, e.target.value)}
                          >
                            <option value="">— статус —</option>
                            {ORDER_STATUSES.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.label}
                              </option>
                            ))}
                            {!statusInList && order.status && (
                              <option value={order.status}>
                                {statusConfig?.label || order.status} (вне списка)
                              </option>
                            )}
                          </select>
                        )}
                        <EditMarkBadge mark={order.editMark} number={order.orderNumber} />
                      </div>

                      {/* Quick Action Button */}
                      <div className="col col-actions" onClick={(e) => e.stopPropagation()}>
                        {order.completed ? (
                          <span className="text-xs text-slate-400 font-medium">Сдана</span>
                        ) : !order.printer ? (
                          <button
                            className="btn-claim-compact"
                            onClick={(e) => handleClaim(order, e)}
                            disabled={!printer}
                            title={printer ? `Взять заказ на ${PRINTERS_CONFIG[printer]?.label}` : 'Выберите себя в меню'}
                          >
                            Взять
                          </button>
                        ) : isMyOrder ? (
                          <div className="actions-cluster">
                            <button
                              className="btn-done-compact"
                              onClick={(e) => handleComplete(order, e)}
                              title="Отметить заказ как выполненный"
                            >
                              Готово
                            </button>
                            <button
                              className="btn-unclaim-compact"
                              onClick={(e) => handleUnclaim(order, e)}
                              title="Отменить взятие заказа (вернуть в свободные)"
                            >
                              <Undo2 size={13} />
                            </button>
                          </div>
                        ) : !printer ? (
                          <span className="in-progress-note">В работе</span>
                        ) : (
                          <div className="actions-cluster">
                            <button
                              className={`btn-done-compact ${!paperComplete ? 'btn-done-ready' : ''}`}
                              onClick={(e) => handleComplete(order, e)}
                              title={
                                paperComplete
                                  ? 'Завершить чужую заявку — бумага заполнена'
                                  : 'Отметить как готовую: владелец заполнит бумагу и завершит'
                              }
                            >
                              Готово
                            </button>
                          </div>
                        )}

                        <button
                          className="btn-expand-toggle"
                          onClick={() =>
                            setExpandedId(isExpanded ? null : orderId(order))
                          }
                          title={isExpanded ? 'Свернуть' : 'Развернуть полное ТЗ'}
                        >
                          {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                        </button>
                      </div>
                    </div>

                    {/* Expandable Full Information Panel */}
                    {isExpanded && (
                      <div className="expanded-details-panel">
                        <div className="details-grid">
                          {/* Col 1: Summary Facts */}
                          <div className="details-col details-meta">
                            <h4>
                              <FileText size={16} /> Детали заявки № {order.orderNumber}
                            </h4>
                            <div className="meta-list">
                              <div className="meta-row">
                                <span className="meta-key">Заказчик:</span>
                                <span className="meta-val font-semibold">{order.client}</span>
                              </div>
                              <div className="meta-row">
                                <span className="meta-key">Менеджер:</span>
                                <span className="meta-val">{order.manager || '—'}</span>
                              </div>
                              <div className="meta-row">
                                <span className="meta-key">Печатник:</span>
                                <span className="meta-val">
                                  {order.printer && printerConfig ? (
                                    <span
                                      className="printer-chip"
                                      style={badgeStyle(printerConfig.color)}
                                    >
                                      {printerConfig.label}
                                    </span>
                                  ) : (
                                    '—'
                                  )}
                                </span>
                              </div>
                              <div className="meta-row">
                                <span className="meta-key">Статус:</span>
                                <span className="meta-val">
                                  {statusConfig ? (
                                    <span className="status-badge" style={badgeStyle(statusConfig.color)}>
                                      {statusConfig.label}
                                    </span>
                                  ) : (
                                    '—'
                                  )}
                                </span>
                              </div>
                              <div className="meta-row">
                                <span className="meta-key">Дата постановки:</span>
                                <span className="meta-val">{order.created || '—'}</span>
                              </div>
                              <div className="meta-row">
                                <span className="meta-key">Срок сдачи:</span>
                                <span className="meta-val text-red-700 font-semibold">{order.deadline || '—'}</span>
                              </div>
                              <div className="meta-row meta-row-paper">
                                <span className="meta-key">Бумага:</span>
                                {isMyOrder && !order.completed ? (
                                  <div className="card-paper-block">
                                    {getPaperRows(order).map((row, idx) => (
                                      <div className="card-paper-row" key={idx}>
                                        <div className="calc-field">
                                          <input
                                            className="card-paper-input"
                                            placeholder="листов"
                                            value={row.qty}
                                            onChange={(e) => updatePaperRow(order, idx, 'qty', e.target.value)}
                                            onBlur={() => handlePaperBlur(order)}
                                            onKeyDown={(e) => {
                                              if (e.key === 'Enter') {
                                                (e.target as HTMLInputElement).blur();
                                              }
                                            }}
                                          />
                                          <CalcHint value={row.qty} />
                                        </div>
                                        <div className="calc-field">
                                          <input
                                            className="card-paper-input"
                                            placeholder="плотность"
                                            value={row.density}
                                            onChange={(e) => updatePaperRow(order, idx, 'density', e.target.value)}
                                            onBlur={() => handlePaperBlur(order)}
                                            onKeyDown={(e) => {
                                              if (e.key === 'Enter') {
                                                (e.target as HTMLInputElement).blur();
                                              }
                                            }}
                                          />
                                          <CalcHint value={row.density} />
                                        </div>
                                        <div className="calc-field card-paper-color">
                                          <input
                                            className="card-paper-input"
                                            placeholder="цветность"
                                            title="Цветность этой бумаги — у разных материалов она бывает разной"
                                            value={row.color}
                                            onChange={(e) => updatePaperRow(order, idx, 'color', e.target.value)}
                                            onBlur={() => handlePaperBlur(order)}
                                            onKeyDown={(e) => {
                                              if (e.key === 'Enter') {
                                                (e.target as HTMLInputElement).blur();
                                              }
                                            }}
                                          />
                                        </div>
                                        <button
                                          className="btn-remove-paper"
                                          title="Удалить этот вид бумаги"
                                          disabled={getPaperRows(order).length === 1}
                                          onClick={() => removePaperRow(order, idx)}
                                        >
                                          ✕
                                        </button>
                                      </div>
                                    ))}
                                    <button
                                      className="btn-add-paper"
                                      onClick={() => addPaperRow(order)}
                                    >
                                      + Добавить вид бумаги
                                    </button>
                                  </div>
                                ) : (
                                  <span className="meta-val">
                                    {order.paperQuantity || '—'}
                                    {order.paperType && (
                                      <span className="paper-type-sub"> · {order.paperType}</span>
                                    )}
                                  </span>
                                )}
                              </div>
                              <div className="meta-row">
                                <span className="meta-key">Цветность:</span>
                                <span className="meta-val">
                                  {order.colorMode
                                    ? order.colorMode.split('\n').map((line) => line.trim()).filter(Boolean).join(' · ')
                                    : parsed.color || '—'}
                                </span>
                              </div>
                              {order.note && (
                                <div className="meta-row note-row">
                                  <span className="meta-key">
                                    {order.completed ? 'Послепечатные работы:' : 'Примечание:'}
                                  </span>
                                  <span className="meta-val text-amber-800">{order.note}</span>
                                </div>
                              )}
                              {parsed.folderPath && (
                                <div className="meta-row">
                                  <span className="meta-key">Папка:</span>
                                  <span className="meta-val">
                                    <button
                                      className="folder-link"
                                      title={parsed.folderPath}
                                      onClick={(e) => handleOpenFolder(parsed.folderPath, e)}
                                    >
                                      {isRemoteResource(parsed.folderPath) ? <Globe2 size={12} /> : <FolderOpen size={12} />}
                                      {parsed.folderPath}
                                    </button>
                                  </span>
                                </div>
                              )}
                              {parsed.tags.length > 0 && (
                                <div className="meta-row">
                                  <span className="meta-key">Теги:</span>
                                  <span className="meta-val flex gap-1 flex-wrap">
                                    {parsed.tags.map((id) => {
                                      const t = TAG_BY_ID[id];
                                      if (!t) return null;
                                      return (
                                        <button
                                          key={id}
                                          className={`detail-tag-chip cat-${t.category} ${selectedTags.includes(id) ? 'selected' : ''}`}
                                          title={`${CATEGORY_LABELS[t.category]}: ${t.label} — нажмите для фильтра`}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            toggleTag(id);
                                          }}
                                        >
                                          {t.label}
                                        </button>
                                      );
                                    })}
                                  </span>
                                </div>
                              )}
                            </div>

                            {/* Пометка менеджерской программы: заявку редактировали */}
                            {order.editMark && (
                              <div className="edit-mark-block">
                                <div className="edit-mark-block-title">
                                  <EditMarkBadge mark={order.editMark} number={order.orderNumber} />
                                  <span>Изменения от менеджера</span>
                                </div>
                                <EditMarkList mark={order.editMark} />
                              </div>
                            )}

                            {/* Другой печатник отметил заявку готовой, а бумага не заполнена */}
                            {readyMark && (
                              <div className={`ready-banner ${ownerReady ? 'for-owner' : ''}`}>
                                <AlertTriangle size={16} />
                                <span>
                                  {ownerReady
                                    ? `Заявку отметил как готовую ${readyById}${order.readyAt ? ` (${order.readyAt})` : ''}. ${
                                        paperComplete
                                          ? 'Бумага заполнена — можно завершать заявку.'
                                          : 'Заполните бумагу (F / G / H) и завершите заявку.'
                                      }`
                                    : `Заявка отмечена как готовая: ${readyById}${order.readyAt ? `, ${order.readyAt}` : ''}. ${
                                        paperComplete
                                          ? 'Бумага заполнена — её можно завершить.'
                                          : `Ждёт заполнения бумаги владельцем (${printerConfig?.label || order.printer}).`
                                      }`}
                                </span>
                                <button
                                  type="button"
                                  className="ready-banner-close"
                                  title="Снять метку готовности (если нажали случайно)"
                                  onClick={(e) => handleClearReady(order, e)}
                                >
                                  ✕
                                </button>
                              </div>
                            )}

                            <div className="details-actions-bar">
                              {order.completed ? (
                                <span className="actions-note">Заявка завершена</span>
                              ) : !order.printer ? (
                                <button
                                  className="btn-claim-large"
                                  onClick={(e) => handleClaim(order, e)}
                                  disabled={!printer}
                                  title={printer ? '' : 'Выберите себя в меню «Печатник»'}
                                >
                                  Взять в работу {printer ? `(${PRINTERS_CONFIG[printer]?.label})` : ''}
                                </button>
                              ) : isMyOrder ? (
                                <div className="flex gap-2">
                                  <button
                                    className="btn-done-large"
                                    onClick={(e) => handleComplete(order, e)}
                                  >
                                    <CheckCircle2 size={16} /> Завершить
                                  </button>
                                  <button
                                    className="btn-unclaim-large"
                                    onClick={(e) => handleUnclaim(order, e)}
                                  >
                                    <Undo2 size={16} /> Отказаться
                                  </button>
                                  <button
                                    className="btn-precalc-large"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setPrecalcTarget(order);
                                    }}
                                    title="Предрасчёт: сколько изделий влезает на печатный лист и сколько нужно листов"
                                  >
                                    <Grid2x2 size={16} /> Предрасчёт
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <button
                                    className="btn-done-large"
                                    onClick={(e) => handleComplete(order, e)}
                                    disabled={!printer}
                                    title={
                                      !printer
                                        ? 'Выберите себя в меню «Печатник»'
                                        : paperComplete
                                          ? 'Завершить чужую заявку — бумага заполнена'
                                          : 'Отметить как готовую: владелец заполнит бумагу и завершит'
                                    }
                                  >
                                    <CheckCircle2 size={16} /> Завершить
                                  </button>
                                  <span className="actions-note">
                                    В работе: {printerConfig?.label || order.printer}
                                  </span>
                                </>
                              )}
                              {/* У заказчика часто несколько заявок — выделяем их одним нажатием */}
                              {(() => {
                                const clientFree = orders.filter(
                                  (o) => !o.completed && !o.printer && o.client === order.client,
                                ).length;
                                if (clientFree < 2) return null;
                                return (
                                  <button
                                    className="btn-select-client"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      selectClientOrders(order.client);
                                    }}
                                    title={`Выделить все свободные заявки заказчика «${order.client}»`}
                                  >
                                    <Users size={15} /> Все заявки заказчика ({clientFree})
                                  </button>
                                );
                              })()}
                              <button
                                className="btn-cut-card"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setCutTarget(order);
                                }}
                                title="Раскрой бумаги: калькулятор раскроя нестандартных листов"
                              >
                                <Grid2x2 size={15} /> Раскрой
                              </button>
                              <button
                                className="btn-print-card"
                                onClick={(e) => handlePrintCard(order, e)}
                                title="Распечатать техкарту заявки"
                              >
                                <PrinterIcon size={15} /> Распечатать
                              </button>
                            </div>
                          </div>

                          {/* Col 2: Structured TZ (Raw Text) */}
                          <div className="details-col details-tz">
                            <div className="tz-header">
                              <h4>
                                <Layers size={16} /> Структурированное ТЗ из ячейки
                              </h4>
                              <button
                                className="btn-copy-tz"
                                onClick={(e) => handleCopyOrder(order.tz, e)}
                              >
                                {copiedOrderId === order.tz ? 'Скопировано!' : 'Скопировать ТЗ'}
                              </button>
                            </div>
                            <pre className="tz-pre-block">{order.tz}</pre>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              {/* Инфинити-скролл: сентинел досыпает следующую порцию при прокрутке */}
              {hasMore && (
                <div className="list-more" ref={loadMoreRef}>
                  Показано {visibleOrders.length} из {filteredOrders.length} · прокрутите, чтобы загрузить ещё
                </div>
              )}
            </div>
          )}
        </div>
      </main>
      )}

      {/* Канбан-доска: те же заявки, разложенные по статусам производства */}
      {view === 'kanban' && (
        <main className="orders-wrapper">
          <KanbanBoard
            orders={filteredOrders}
            parsedOrdersMap={parsedOrdersMap}
            currentPrinter={printer}
            onStatusChange={handleSetStatus}
            onClaim={handleClaim}
            onUnclaim={handleUnclaim}
            onComplete={handleComplete}
            onClearReady={handleClearReady}
            onOpenFolder={handleOpenFolder}
            onPrint={handlePrintCard}
            onDragStateChange={(dragging) => {
              draggingRef.current = dragging;
            }}
          />
        </main>
      )}

      {/* Календарь: заявки по дням срока сдачи (все заявки, фильтры не действуют) */}
      {view === 'calendar' && (
        <main className="orders-wrapper">
          <CalendarBoard
            orders={orders}
            parsedOrdersMap={parsedOrdersMap}
            currentPrinter={printer}
            onStatusChange={handleSetStatus}
            onClaim={handleClaim}
            onUnclaim={handleUnclaim}
            onComplete={handleComplete}
            onClearReady={handleClearReady}
            onOpenFolder={handleOpenFolder}
            onPrint={handlePrintCard}
          />
        </main>
      )}

      {/* Окно обновления: прогресс загрузки и автоперезапуск */}
      {updateState && ['available', 'downloading', 'downloaded', 'error'].includes(updateState.status) && (
        <div className="update-overlay">
          <div className="update-window">
            <div className="update-icon">
              <RefreshCw
                size={26}
                className={updateState.status === 'downloading' ? 'spin-icon' : ''}
              />
            </div>

            {updateState.status === 'available' && (
              <>
                <h2>Доступно обновление</h2>
                <p className="update-text">
                  Новая версия <strong>{updateState.version}</strong>. Загрузка начнётся сразу
                  после нажатия — приложение перезапустится автоматически.
                </p>
                <div className="update-actions">
                  <button className="update-btn-primary" onClick={handleUpdateNow}>
                    Обновить
                  </button>
                  <button className="update-btn-secondary" onClick={handleUpdateLater}>
                    Позже
                  </button>
                </div>
              </>
            )}

            {updateState.status === 'downloading' && (
              <>
                <h2>Загрузка обновления</h2>
                <p className="update-text update-version-line">
                  Версия {updateState.version || ''}
                </p>

                <div className="update-progress-track">
                  <div
                    className="update-progress-fill"
                    style={{ width: `${Math.min(100, Math.max(0, updateState.percent ?? 0))}%` }}
                  />
                </div>

                <div className="update-progress-meta">
                  <span className="update-percent">{updateState.percent ?? 0}%</span>
                  <span className="update-bytes">
                    {formatBytes(updateState.transferred)} из {formatBytes(updateState.total)}
                    {updateState.bytesPerSecond
                      ? ` · ${formatBytes(updateState.bytesPerSecond)}/с`
                      : ''}
                  </span>
                </div>

                <p className="update-hint">
                  Не закрывайте приложение. После загрузки оно перезапустится само.
                </p>
              </>
            )}

            {updateState.status === 'downloaded' && (
              <>
                <h2>Установка</h2>
                <p className="update-text">
                  Версия {updateState.version} загружена. Приложение перезапустится
                  через пару секунд.
                </p>
                <div className="update-progress-track">
                  <div className="update-progress-fill" style={{ width: '100%' }} />
                </div>
                <div className="update-progress-meta">
                  <span className="update-percent">100%</span>
                  <span className="update-bytes">перезапуск…</span>
                </div>
              </>
            )}

            {updateState.status === 'error' && (
              <>
                <h2>Не удалось обновить</h2>
                <p className="update-text update-error-text">
                  {updateState.error || 'Неизвестная ошибка'}
                </p>
                <div className="update-actions">
                  <button className="update-btn-primary" onClick={() => window.kabalAPI?.checkUpdates?.()}>
                    Повторить
                  </button>
                  <button className="update-btn-secondary" onClick={handleUpdateLater}>
                    Закрыть
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Форма завершения заявки: F/G/H/I */}
      {completeTarget && (
        <ModalShell className="complete-modal">
            <div className="modal-header">
              <div>
                <h2>Завершение заявки № {completeTarget.orderNumber}</h2>
                <p className="modal-sub">
                  {completeTarget.client} · Заполните фактический расход бумаги и выполненные работы
                </p>
              </div>
              <button className="btn-modal-close" onClick={closeCompleteForm}>×</button>
            </div>

            <div className="modal-body complete-body">
              {/* ТЗ заявки — дублируется слева, чтобы не забыть, что было заказано */}
              <aside className="complete-tz">
                <div className="complete-tz-head">
                  <h3>ТЗ заявки</h3>
                  <span className="complete-tz-num">№ {completeTarget.orderNumber}</span>
                </div>
                <pre className="complete-tz-text">{completeTarget.tz || 'ТЗ не заполнено'}</pre>
              </aside>

              <div className="complete-form">
              {/* F + G + H: бумага и цветность каждой бумаги */}
              <div className="complete-section">
                <div className="complete-section-head">
                  <h3>Использованная бумага</h3>
                  <button
                    className="btn-add-paper"
                    onClick={() => setCompletePapers((prev) => [...prev, { qty: '', density: '', color: '' }])}
                  >
                    + Добавить вид бумаги
                  </button>
                </div>

                <div className="paper-rows">
                  <div className="paper-row-head">
                    <span>Кол-во листов (F)</span>
                    <span>Плотность / тип (G)</span>
                    <span>Цветность (H)</span>
                    <span />
                  </div>
                  {completePapers.map((paper, idx) => (
                    <div className="paper-row" key={idx}>
                      <div className="calc-field">
                        <input
                          type="text"
                          inputMode="numeric"
                          placeholder="напр. 120"
                          value={paper.qty}
                          onChange={(e) =>
                            setCompletePapers((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, qty: e.target.value } : p)),
                            )
                          }
                          onBlur={() => handleCompletePaperBlur(idx)}
                        />
                        <CalcHint value={paper.qty} />
                      </div>
                      <div className="calc-field">
                        <input
                          type="text"
                          placeholder="напр. 350 / картон / дизайнерская"
                          value={paper.density}
                          onChange={(e) =>
                            setCompletePapers((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, density: e.target.value } : p)),
                            )
                          }
                          onBlur={() => handleCompletePaperBlur(idx)}
                        />
                        <CalcHint value={paper.density} />
                      </div>
                      <div className="calc-field">
                        <input
                          type="text"
                          placeholder="напр. 4+4"
                          title="Цветность этой бумаги — у разных материалов она бывает разной"
                          value={paper.color}
                          onChange={(e) =>
                            setCompletePapers((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, color: e.target.value } : p)),
                            )
                          }
                          onBlur={() => handleCompletePaperBlur(idx)}
                        />
                      </div>
                      <button
                        className="btn-remove-paper"
                        title="Удалить этот вид бумаги"
                        disabled={completePapers.length === 1}
                        onClick={() => setCompletePapers((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* H: цветность пишется по строкам — у каждой бумаги своя, как F и G */}
              <p className="complete-hint complete-color-note">
                Цветность (H) записывается построчно вместе с бумагой: у мелованной может быть 4+4,
                у офсетной — 1+0. Строки без цветности в H не попадают.
              </p>

              {/* I: послепечатные работы */}
              <div className="complete-section">
                <h3>Послепечатные работы (I)</h3>
                <textarea
                  className="complete-textarea"
                  rows={3}
                  placeholder="ламинация, сшивка, биговка, упаковка и т.д."
                  value={completePostpress}
                  onChange={(e) => setCompletePostpress(e.target.value)}
                />
                <p className="complete-hint">
                  Всё, что было сделано кроме печати. Значения взяты из ТЗ — поправьте при необходимости.
                </p>
              </div>
              </div>
            </div>

            <div className="modal-footer">
              <span className="complete-footer-note">После завершения заявка станет жёлтой</span>
              <div className="flex gap-2">
                <button className="btn-secondary" onClick={closeCompleteForm} disabled={isCompleting}>
                  Отмена
                </button>
                <button className="btn-done-large" onClick={submitComplete} disabled={isCompleting}>
                  <CheckCircle2 size={16} /> {isCompleting ? 'Завершаем…' : 'Завершить заявку'}
                </button>
              </div>
            </div>
        </ModalShell>
      )}

      {/* Раскрой бумаги: полный калькулятор (paper-calc-pro) */}
      {cutTarget && (
        <PaperCutCalculator
          orderNumber={cutTarget.orderNumber}
          client={cutTarget.client}
          tz={cutTarget.tz}
          parsed={parsedOrdersMap.get(orderId(cutTarget)) || parseTz(cutTarget.tz)}
          onClose={() => setCutTarget(null)}
        />
      )}

      {/* Предрасчёт: раскладка изделий на печатном листе и количество листов */}
      {precalcTarget && (
        <CutCalculator
          orderNumber={precalcTarget.orderNumber}
          client={precalcTarget.client}
          tz={precalcTarget.tz}
          parsed={parsedOrdersMap.get(orderId(precalcTarget)) || parseTz(precalcTarget.tz)}
          onWriteQty={(sheets) => {
            const order = precalcTarget;
            // Пишем в первую строку бумаги (F) — там же, где печатник вводит
            // расход вручную. Пустые поля не затираем.
            const rows = (paperRowsByOrder[orderId(order)] ?? rowsFromOrder(order)).map((r, i) =>
              i === 0 ? { ...r, qty: String(sheets) } : r,
            );
            setPaperRowsByOrder((prev) => ({ ...prev, [orderId(order)]: rows }));
            void savePaperQty(order, rows);
            setPrecalcTarget(null);
          }}
          onClose={() => setPrecalcTarget(null)}
        />
      )}

      {/* Настройки: печатники и статусы производства */}
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onClose={() => setSettingsOpen(false)}
          onSave={handleSaveSettings}
        />
      )}
    </div>
    </SettingsContext.Provider>
  );
}
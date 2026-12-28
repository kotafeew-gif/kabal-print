// ─────────────────────────────────────────────────────────────────────────────
// Окно «Настройки»: редактирование печатников и статусов производства.
// Списки общие для всех печатников (хранятся в скрытом листе таблицы), поэтому
// «Савелий уволился» или новый статус не требуют пересборки программы.
// ─────────────────────────────────────────────────────────────────────────────
import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ListChecks,
  Plus,
  RotateCcw,
  Settings as SettingsIcon,
  Trash2,
  User,
  X,
} from 'lucide-react';
import ModalShell from './Modal';
import {
  DEFAULT_PRINTERS,
  DEFAULT_STATUSES,
  normalizeHexColor,
  validateSettings,
  type AppSettings,
  type PrinterConfig,
  type StatusConfig,
} from './settings';

interface PrinterDraft extends PrinterConfig {
  /** Новая строка: букву можно ввести; у существующей она закреплена (по ней ищутся заявки) */
  isNew?: boolean;
}

interface StatusDraft extends StatusConfig {
  /** Новый статус: id ещё не назначен, при сохранении станет равен названию */
  isNew?: boolean;
}

interface SettingsModalProps {
  settings: AppSettings;
  onClose: () => void;
  onSave: (settings: AppSettings) => Promise<{ success: boolean; error?: string }>;
}

/** Палитра для новых строк: цвета, свободные от штатных печатников и статусов. */
const NEW_COLORS = ['#0d9488', '#db2777', '#854d0e', '#0369a1', '#65a30d'];

function moveItem<T>(list: T[], index: number, delta: number): T[] {
  const target = index + delta;
  if (target < 0 || target >= list.length) return list;
  const next = [...list];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export default function SettingsModal({ settings, onClose, onSave }: SettingsModalProps) {
  const [printers, setPrinters] = useState<PrinterDraft[]>(() =>
    settings.printers.map((p) => ({ ...p })),
  );
  const [statuses, setStatuses] = useState<StatusDraft[]>(() =>
    settings.statuses.map((s) => ({ ...s })),
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const updatePrinter = (index: number, patch: Partial<PrinterDraft>) => {
    setPrinters((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
    setError('');
  };

  const updateStatus = (index: number, patch: Partial<StatusDraft>) => {
    setStatuses((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
    setError('');
  };

  const addPrinter = () => {
    setPrinters((prev) => [
      ...prev,
      {
        key: '',
        label: '',
        color: NEW_COLORS[prev.length % NEW_COLORS.length],
        isNew: true,
      },
    ]);
    setError('');
  };

  const addStatus = () => {
    setStatuses((prev) => [
      ...prev,
      {
        id: '',
        label: '',
        color: NEW_COLORS[prev.length % NEW_COLORS.length],
        isNew: true,
      },
    ]);
    setError('');
  };

  const removePrinter = (index: number) => {
    setPrinters((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));
    setError('');
  };

  const removeStatus = (index: number) => {
    setStatuses((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));
    setError('');
  };

  const resetDefaults = () => {
    setPrinters(DEFAULT_PRINTERS.map((p) => ({ ...p })));
    setStatuses(DEFAULT_STATUSES.map((s) => ({ ...s })));
    setError('');
  };

  const submit = async () => {
    const payload: AppSettings = {
      printers: printers.map((p) => ({
        key: p.key.trim(),
        label: p.label.trim(),
        color: p.color,
      })),
      statuses: statuses.map((s) => ({
        // У существующего статуса ключ (id) остаётся прежним даже после переименования:
        // в служебном листе статусов и в уже назначенных заявках лежит именно он.
        id: s.isNew ? s.label.trim() : (s.id.trim() || s.label.trim()),
        label: s.label.trim(),
        color: s.color,
      })),
    };

    const problem = validateSettings(payload);
    if (problem) {
      setError(problem);
      return;
    }

    setSaving(true);
    setError('');
    try {
      const result = await onSave(payload);
      if (!result?.success) {
        setError(result?.error || 'Не удалось сохранить настройки');
        setSaving(false);
      }
    } catch (err: any) {
      setError(err?.message || 'Не удалось сохранить настройки');
      setSaving(false);
    }
  };

  return (
    <ModalShell className="settings-modal">
      <div className="modal-header">
        <div>
          <h2>
            <SettingsIcon size={18} /> Настройки
          </h2>
          <p className="modal-sub">
            Печатники и статусы производства — общие для всех печатников
          </p>
        </div>
        <button className="btn-modal-close" onClick={onClose} title="Закрыть">
          <X size={20} />
        </button>
      </div>

      <div className="modal-body settings-body">
        {error && <div className="settings-error">{error}</div>}

        {/* ── Печатники ── */}
        <section className="settings-section">
          <div className="settings-section-head">
            <div>
              <h3 className="settings-section-title">
                <User size={16} /> Печатники
              </h3>
              <p className="settings-section-note">
                Буква пишется в столбец J таблицы, имя — в столбец Y. Удалённый печатник
                исчезает из выбора и фильтров, но его старые заявки продолжают отображаться.
              </p>
            </div>
            <button className="settings-add-btn" onClick={addPrinter} type="button">
              <Plus size={14} /> Добавить
            </button>
          </div>

          <div className="settings-rows">
            {printers.map((p, index) => (
              <div className="settings-row settings-row-printer" key={p.isNew ? `new-${index}` : p.key}>
                <input
                  type="color"
                  className="settings-color"
                  value={normalizeHexColor(p.color) || '#94a3b8'}
                  onChange={(e) => updatePrinter(index, { color: e.target.value })}
                  title="Цвет печатника в таблице, строке и бейджах"
                />
                {p.isNew ? (
                  <input
                    className="settings-input settings-key"
                    value={p.key}
                    maxLength={2}
                    placeholder="буква"
                    title="Буква печатника — одна (можно две), например: д"
                    onChange={(e) => updatePrinter(index, { key: e.target.value.trim() })}
                  />
                ) : (
                  <span
                    className="settings-key-box"
                    title={`Буква печатника в столбце J таблицы: ${p.key}`}
                  >
                    {p.key}
                  </span>
                )}
                <input
                  className="settings-input"
                  value={p.label}
                  placeholder="Имя печатника"
                  onChange={(e) => updatePrinter(index, { label: e.target.value })}
                />
                <button
                  type="button"
                  className="settings-icon-btn"
                  onClick={() => setPrinters((prev) => moveItem(prev, index, -1))}
                  disabled={index === 0}
                  title="Выше"
                >
                  <ChevronUp size={15} />
                </button>
                <button
                  type="button"
                  className="settings-icon-btn"
                  onClick={() => setPrinters((prev) => moveItem(prev, index, 1))}
                  disabled={index === printers.length - 1}
                  title="Ниже"
                >
                  <ChevronDown size={15} />
                </button>
                <button
                  type="button"
                  className="settings-icon-btn danger"
                  onClick={() => removePrinter(index)}
                  disabled={printers.length <= 1}
                  title="Удалить печатника"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* ── Статусы производства ── */}
        <section className="settings-section">
          <div className="settings-section-head">
            <div>
              <h3 className="settings-section-title">
                <ListChecks size={16} /> Статусы производства
              </h3>
              <p className="settings-section-note">
                Порядок строк — это порядок в выпадающем списке, на Канбан-доске и при сортировке.
                Переименование меняет подпись у всех заявок; у новых заявок в лист пишется
                название статуса.
              </p>
            </div>
            <button className="settings-add-btn" onClick={addStatus} type="button">
              <Plus size={14} /> Добавить
            </button>
          </div>

          <div className="settings-rows">
            {statuses.map((s, index) => (
              <div className="settings-row settings-row-status" key={s.isNew ? `new-${index}` : s.id}>
                <input
                  type="color"
                  className="settings-color"
                  value={normalizeHexColor(s.color) || '#94a3b8'}
                  onChange={(e) => updateStatus(index, { color: e.target.value })}
                  title="Цвет статуса: подкраска строки, колонки доски и бейджа"
                />
                <input
                  className="settings-input"
                  value={s.label}
                  placeholder="Название статуса"
                  title={
                    !s.isNew && s.id && s.id !== s.label
                      ? `Ключ в таблице остаётся прежним: «${s.id}»`
                      : 'Название статуса'
                  }
                  onChange={(e) => updateStatus(index, { label: e.target.value })}
                />
                <button
                  type="button"
                  className="settings-icon-btn"
                  onClick={() => setStatuses((prev) => moveItem(prev, index, -1))}
                  disabled={index === 0}
                  title="Выше"
                >
                  <ChevronUp size={15} />
                </button>
                <button
                  type="button"
                  className="settings-icon-btn"
                  onClick={() => setStatuses((prev) => moveItem(prev, index, 1))}
                  disabled={index === statuses.length - 1}
                  title="Ниже"
                >
                  <ChevronDown size={15} />
                </button>
                <button
                  type="button"
                  className="settings-icon-btn danger"
                  onClick={() => removeStatus(index)}
                  disabled={statuses.length <= 1}
                  title="Удалить статус"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="modal-footer settings-footer">
        <button
          type="button"
          className="btn-secondary settings-reset"
          onClick={resetDefaults}
          disabled={saving}
          title="Вернуть штатных печатников и стандартные статусы"
        >
          <RotateCcw size={14} /> Сбросить к стандартным
        </button>
        <div className="settings-footer-right">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
            Отмена
          </button>
          <button type="button" className="btn-done-large" onClick={submit} disabled={saving}>
            {saving ? 'Сохраняем…' : 'Сохранить'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

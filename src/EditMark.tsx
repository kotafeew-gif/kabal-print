// ─────────────────────────────────────────────────────────────────────────────
// Пометка «Изменено»: менеджерская программа при правке заявки пишет историю
// в столбец X листа (одна строка на правку). Печатник должен сразу видеть, что
// заявка менялась, и по клику — что именно изменили.
// ─────────────────────────────────────────────────────────────────────────────
import React, { useEffect, useState } from 'react';
import { Pencil, X } from 'lucide-react';
import ModalShell from './Modal';

export function splitEditMark(mark?: string): string[] {
  return String(mark || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * «ИЗМЕНЕНО 28.12.2026 22:19: ТИРАЖ: 5 экз. → 7 экз.»
 * → { time: '28.12.2026 22:19', text: 'ТИРАЖ: 5 экз. → 7 экз.' }
 * Строка другого формата возвращается как есть (text = line).
 */
export function parseEditMarkLine(line: string): { time: string; text: string } {
  // Дата и время через двоеточие («28.12.2026 22:26»), поэтому берём их шаблоном,
  // а не «до первого двоеточия»: иначе время разрезалось бы пополам.
  const full = /^ИЗМЕНЕНО\s+(\d{1,2}\.\d{1,2}\.\d{2,4}(?:[ \t]+\d{1,2}[:.]\d{2})?)\s*:\s*(.*)$/i.exec(line);
  if (full) return { time: full[1].trim(), text: full[2].trim() };
  const match = /^ИЗМЕНЕНО\s+(.+?):\s*(.*)$/i.exec(line);
  if (!match) return { time: '', text: line };
  return { time: match[1].trim(), text: match[2].trim() };
}

export function EditMarkList({ mark, lines }: { mark?: string; lines?: string[] }) {
  const items = lines ?? splitEditMark(mark);
  if (!items.length) return null;
  return (
    <ul className="edit-mark-list">
      {items.map((line, index) => {
        const parsed = parseEditMarkLine(line);
        return (
          <li key={index} className="edit-mark-item">
            {parsed.time && <span className="edit-mark-time">{parsed.time}</span>}
            <span className="edit-mark-text">{parsed.text || line}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function EditMarkModal({
  number,
  lines,
  onClose,
}: {
  number?: string;
  lines: string[];
  onClose: () => void;
}) {
  // Esc закрывает окно изменений раньше, чем окно ТЗ/доски под ним
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <ModalShell className="edit-mark-modal">
      <div className="modal-header">
        <div>
          <h2>Изменения в заявке{number ? ` № ${number}` : ''}</h2>
          <p className="modal-sub">Заявку правил менеджер — история изменений ниже</p>
        </div>
        <button className="btn-modal-close" onClick={onClose} title="Закрыть (Esc)">
          <X size={20} />
        </button>
      </div>

      <div className="modal-body">
        <EditMarkList lines={lines} />
        <p className="edit-mark-hint">
          Изменены данные заявки в таблице, ТЗ в папке заказа менеджер обновляет при сохранении правки.
          Статус, печатник и расход бумаги при этом не меняются.
        </p>
      </div>

      <div className="modal-footer">
        <span className="edit-mark-hint">Всего правок: {lines.length}</span>
        <button className="btn-secondary" onClick={onClose}>
          Закрыть
        </button>
      </div>
    </ModalShell>
  );
}

/**
 * Плашка «Изменено» с собственным окном истории. Самостоятельная: окно
 * открывается по клику и не требует пробрасывать колбэк через вкладки.
 */
export function EditMarkBadge({
  mark,
  number,
  className = '',
}: {
  mark?: string;
  number?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const lines = splitEditMark(mark);
  if (!lines.length) return null;

  return (
    <>
      <button
        type="button"
        className={`edit-mark-badge ${className}`.trim()}
        title={`Заявка изменена менеджером (правок: ${lines.length}). Нажмите, чтобы посмотреть`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        onMouseDown={(e) => e.stopPropagation()}
        onDragStart={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <Pencil size={11} />
        Изменено
      </button>
      {open && (
        <div onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
          <EditMarkModal number={number} lines={lines} onClose={() => setOpen(false)} />
        </div>
      )}
    </>
  );
}

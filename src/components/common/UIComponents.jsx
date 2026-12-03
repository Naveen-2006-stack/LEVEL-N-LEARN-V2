import React, {
  createContext, forwardRef, useCallback, useContext, useEffect, useId, useMemo, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../i18n/index.jsx';
import { Sparkles, AlertCircle, CheckCircle2, Info, TriangleAlert, X } from 'lucide-react';

/* All visuals come from classes in globals.css, which read CSS variables from
   the THEME TOKENS block. No colors, fonts or radii are hard-coded here. */

const cx = (...parts) => parts.filter(Boolean).join(' ');

function renderIcon(icon, props = {}) {
  if (!icon) return null;
  if (React.isValidElement(icon)) return icon;
  const Icon = icon;
  return <Icon aria-hidden="true" {...props} />;
}

/* ---------- Spinner / Skeleton ---------- */
export function Spinner({ label = 'Loading', className = '', style }) {
  return <span className={cx('spinner', className)} style={style} role="status" aria-label={label} />;
}

export function Skeleton({ width = '100%', height = 20, radius, className = '', style }) {
  return (
    <span
      className={cx('skeleton', className)}
      aria-hidden="true"
      style={{ width, height, ...(radius ? { borderRadius: radius } : null), ...style }}
    />
  );
}

export function LoadingSkeleton({ count = 3, height = '48px', style = {} }) {
  return (
    <div className="stack" style={{ '--gap': '12px', width: '100%', ...style }} role="status" aria-label="Loading">
      {Array.from({ length: count }).map((_, i) => <Skeleton key={i} height={height} />)}
    </div>
  );
}

/* ---------- Button ---------- */
/** variant: primary|secondary|ghost|danger|success|highlight  size: sm|md|lg
 *  as: 'button' (default) | 'a' | a router Link component. */
export const Button = forwardRef(function Button(
  { variant = 'primary', size = 'md', loading = false, icon, iconRight, block = false, as, href, disabled, className = '', children, type, onClick, ...rest },
  ref,
) {
  const Tag = as || (href ? 'a' : 'button');
  const isNative = Tag === 'button';
  const off = disabled || loading;
  const classes = cx('btn', `btn-${variant}`, size !== 'md' && `btn-${size}`, block && 'btn-block', loading && 'is-loading', className);
  const props = { ref, className: classes, ...rest };
  if (isNative) { props.type = type || 'button'; props.disabled = off; props.onClick = onClick; }
  else {
    if (href) props.href = href;
    if (off) { props['aria-disabled'] = true; props.tabIndex = -1; props.onClick = (e) => e.preventDefault(); }
    else props.onClick = onClick;
  }
  if (loading) props['aria-busy'] = true;
  return (
    <Tag {...props}>
      {loading ? <span className="spinner" aria-hidden="true" /> : renderIcon(icon)}
      {children != null && <span className="btn-label">{children}</span>}
      {!loading && renderIcon(iconRight)}
    </Tag>
  );
});

/* ---------- Card ---------- */
export function Card({ as: Tag = 'div', variant = 'default', className = '', children, ...props }) {
  const v = { sheet: 'card-sheet', highlight: 'card-highlight', interactive: 'card-interactive', large: 'card-large' }[variant];
  return <Tag className={cx('card', v, className)} {...props}>{children}</Tag>;
}

/** Legacy API: variant default|interactive|highlight|solid. Same props as before. */
export function GlassCard({ children, className = '', variant = 'default', style = {}, ...props }) {
  const v = { interactive: 'card-interactive', highlight: 'card-highlight', solid: 'card-sheet' }[variant];
  return (
    <div className={cx('card', v, className)} style={{ padding: '24px', ...style }} {...props}>
      {children}
    </div>
  );
}

/* ---------- Forms ---------- */
/** Field wires label, hint and error to a control. children may be an element
 *  (id and aria props are injected) or a render function receiving those props. */
export function Field({ label, htmlFor, hint, error, required, children, className = '' }) {
  const auto = useId();
  const id = htmlFor || auto;
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-error` : undefined;
  const described = [hintId, errId].filter(Boolean).join(' ') || undefined;
  const ctl = { id, 'aria-describedby': described, 'aria-invalid': error ? true : undefined, required: required || undefined };
  let control = null;
  if (typeof children === 'function') control = children(ctl);
  else if (React.isValidElement(children)) control = React.cloneElement(children, { ...ctl, ...children.props, id: children.props.id || id });
  else control = children;
  return (
    <div className={cx('field', className)}>
      {label && <label htmlFor={id}>{label}{required && <span className="req" aria-hidden="true"> *</span>}</label>}
      {control}
      {hint && <p className="field-hint" id={hintId}>{hint}</p>}
      {error && <p className="field-error" id={errId} role="alert"><AlertCircle size={16} aria-hidden="true" style={{ flex: 'none', marginTop: 2 }} />{error}</p>}
    </div>
  );
}

function withField(Control, base) {
  const Wrapped = forwardRef(function Wrapped({ label, hint, error, invalid, className = '', id, required, ...rest }, ref) {
    const control = (p) => <Control ref={ref} className={cx(base, className)} {...p} {...rest} aria-invalid={invalid || error ? true : undefined} />;
    if (label || hint || error) return <Field label={label} hint={hint} error={error} htmlFor={id} required={required}>{control}</Field>;
    return control({ id, required });
  });
  return Wrapped;
}
const Input = forwardRef((p, ref) => <input ref={ref} {...p} />);
const Area = forwardRef((p, ref) => <textarea ref={ref} {...p} />);
const Sel = forwardRef((p, ref) => <select ref={ref} {...p} />);
export const TextInput = withField(Input, 'input');
export const TextArea = withField(Area, 'textarea');
export const Select = withField(Sel, 'select');

/** Six-box one-time PIN entry. Digits only; supports paste, arrows, backspace. */
export function PinInput({ length = 6, value, onChange, onComplete, disabled = false, invalid = false, autoFocus = false, label = 'Game PIN', className = '' }) {
  const [inner, setInner] = useState('');
  const val = (value ?? inner).slice(0, length);
  const refs = useRef([]);
  const set = useCallback((next) => {
    setInner(next);
    onChange?.(next);
    if (next.length === length) onComplete?.(next);
  }, [length, onChange, onComplete]);
  useEffect(() => { if (autoFocus) refs.current[0]?.focus(); }, [autoFocus]);
  const focusAt = (i) => refs.current[Math.max(0, Math.min(length - 1, i))]?.focus();

  const onInput = (i, e) => {
    const digits = e.target.value.replace(/\D/g, '');
    if (!digits) return;
    const chars = val.padEnd(length, ' ').split('');
    let pos = i;
    for (const d of digits) { if (pos < length) chars[pos++] = d; }
    set(chars.join('').replace(/ /g, '').slice(0, length));
    focusAt(pos);
  };
  const onKey = (i, e) => {
    if (e.key === 'Backspace') {
      e.preventDefault();
      if (val[i]) set(val.slice(0, i) + val.slice(i + 1));
      else if (i > 0) { set(val.slice(0, i - 1) + val.slice(i)); focusAt(i - 1); }
    } else if (e.key === 'ArrowLeft') { e.preventDefault(); focusAt(i - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); focusAt(i + 1); }
  };
  const onPaste = (e) => {
    const digits = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, length);
    if (!digits) return;
    e.preventDefault();
    set(digits);
    focusAt(digits.length);
  };

  return (
    <div className={cx('pin-input', invalid && 'is-invalid', className)} role="group" aria-label={label}>
      {Array.from({ length }).map((_, i) => (
        <input
          key={i}
          ref={(el) => { refs.current[i] = el; }}
          className={cx('pin-box', val[i] && 'is-filled')}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          maxLength={length}
          value={val[i] || ''}
          disabled={disabled}
          aria-label={`${label}, digit ${i + 1} of ${length}`}
          aria-invalid={invalid || undefined}
          onChange={(e) => onInput(i, e)}
          onKeyDown={(e) => onKey(i, e)}
          onPaste={onPaste}
          onFocus={(e) => e.target.select()}
        />
      ))}
    </div>
  );
}

/* ---------- Badge ---------- */
const TONES = { purple: 'brand', brand: 'brand', cyan: 'brand', blue: 'brand', green: 'success', success: 'success', amber: 'warning', warning: 'warning', red: 'danger', danger: 'danger', neutral: 'neutral' };
export function Badge({ children, variant = 'brand', icon, style = {}, className = '' }) {
  return (
    <span className={cx('badge', `tone-${TONES[variant] || 'brand'}`, className)} style={style}>
      {renderIcon(icon)}
      {children}
    </span>
  );
}

/* ---------- StatCard ---------- */
export function StatCard({ label, value, subtext, icon, color = 'purple' }) {
  return (
    <Card className="stat">
      {icon && <div className={cx('stat-icon', `tone-${TONES[color] || 'brand'}`)}>{renderIcon(icon, { size: 24 })}</div>}
      <div>
        <div className="stat-label">{label}</div>
        <div className="stat-value">{value}</div>
        {subtext && <div className="stat-sub">{subtext}</div>}
      </div>
    </Card>
  );
}

/* ---------- EmptyState ---------- */
export function EmptyState({ icon = Sparkles, title, description, actionText, onAction }) {
  return (
    <div className="empty-state">
      <div className="empty-icon">{renderIcon(icon, { size: 28 })}</div>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {actionText && onAction && <Button size="sm" onClick={onAction}>{actionText}</Button>}
    </div>
  );
}

/* ---------- Alert ---------- */
const ALERT_ICONS = { info: Info, success: CheckCircle2, error: AlertCircle, warning: TriangleAlert };
export function Alert({ variant = 'info', title, children, className = '' }) {
  const Icon = ALERT_ICONS[variant] || Info;
  return (
    <div className={cx('alert', `alert-${variant}`, className)} role={variant === 'error' ? 'alert' : 'status'}>
      <Icon aria-hidden="true" />
      <div>
        {title && <div className="alert-title">{title}</div>}
        {children && <div>{children}</div>}
      </div>
    </div>
  );
}

/* ---------- Modal / Drawer ---------- */
const FOCUSABLE = 'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function Modal({ open, onClose, title, children, footer, size = 'md', drawer = false, dismissOnBackdrop = true, className = '' }) {
  const panel = useRef(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const prev = document.activeElement;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const node = panel.current;
    const first = node?.querySelector('[data-autofocus]') || node?.querySelector(FOCUSABLE) || node;
    first?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onCloseRef.current?.(); return; }
      if (e.key !== 'Tab' || !node) return;
      const items = [...node.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (!items.length) { e.preventDefault(); return; }
      const a = items[0]; const z = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === a || document.activeElement === node)) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = prevOverflow;
      if (prev && prev.focus) prev.focus();
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div
      className={cx('modal-backdrop', drawer && 'drawer-backdrop')}
      onMouseDown={(e) => { if (dismissOnBackdrop && e.target === e.currentTarget) onClose?.(); }}
    >
      <div
        ref={panel}
        className={cx('modal', drawer && 'drawer', size === 'lg' && 'modal-lg', className)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
      >
        {(title || onClose) && (
          <div className="modal-head">
            {title ? <h2 id={titleId} style={{ fontSize: 24, marginBottom: 0 }}>{title}</h2> : <span />}
            {onClose && <Button variant="ghost" size="sm" className="btn-icon" onClick={onClose} aria-label="Close dialog" icon={<X size={20} aria-hidden="true" />} />}
          </div>
        )}
        {children}
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
export const Drawer = (props) => <Modal {...props} drawer />;

/* ---------- Toasts ---------- */
const ToastContext = createContext(null);
const noop = () => {};
const FALLBACK_TOAST = { toast: noop, success: noop, error: noop, info: noop, dismiss: noop };
const TOAST_ICONS = { success: CheckCircle2, error: AlertCircle, info: Info };

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const idRef = useRef(0);
  const dismiss = useCallback((id) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const toast = useCallback((message, { variant = 'info', duration = 4500 } = {}) => {
    const id = ++idRef.current;
    setItems((xs) => [...xs.slice(-3), { id, message, variant }]);
    if (duration > 0) setTimeout(() => dismiss(id), duration);
    return id;
  }, [dismiss]);
  const api = useMemo(() => ({
    toast, dismiss,
    success: (m, o) => toast(m, { ...o, variant: 'success' }),
    error: (m, o) => toast(m, { ...o, variant: 'error', duration: o?.duration ?? 7000 }),
    info: (m, o) => toast(m, { ...o, variant: 'info' }),
  }), [toast, dismiss]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      {createPortal(
        <div className="toast-region" aria-live="polite" aria-atomic="false">
          {items.map((t) => {
            const Icon = TOAST_ICONS[t.variant] || Info;
            return (
              <div key={t.id} className={cx('toast', `toast-${t.variant}`)}>
                <Icon aria-hidden="true" />
                <span>{t.message}</span>
                <button type="button" aria-label="Dismiss notification" onClick={() => dismiss(t.id)}><X size={16} aria-hidden="true" /></button>
              </div>
            );
          })}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  );
}
export function useToast() { return useContext(ToastContext) || FALLBACK_TOAST; }

/* ---------- Quiz primitives ---------- */
/** letter: 'A'-'D'. State flags: selected, correct, wrong, dimmed. */
export function AnswerOption({ letter = 'A', children, selected, correct, wrong, dimmed, disabled, onClick, className = '', ...rest }) {
  const t = useT();
  const l = String(letter).toUpperCase();
  const state = correct ? t('option.correct') : wrong ? t('option.wrong') : selected ? t('option.selected') : '';
  return (
    <button
      type="button"
      className={cx('opt', `opt-${l.toLowerCase()}`, selected && 'is-selected', correct && 'is-correct', wrong && 'is-wrong', dimmed && 'is-dimmed', className)}
      disabled={disabled}
      aria-pressed={selected === undefined ? undefined : !!selected}
      aria-label={typeof children === 'string' ? `${t('option.label', { letter: l, text: children })}${state}` : undefined}
      onClick={onClick}
      {...rest}
    >
      <span className="bubble" aria-hidden="true">{l}</span>
      <span className="opt-text">{children}</span>
    </button>
  );
}

export function TimerRing({ seconds, total, size = 56, urgentAt = 5, className = '' }) {
  const t = useT();
  const r = 22; const C = 2 * Math.PI * r;
  const frac = total > 0 ? Math.max(0, Math.min(1, seconds / total)) : 0;
  const urgent = seconds <= urgentAt;
  return (
    <div className={cx('timer-ring', urgent && 'is-urgent', className)} style={{ '--size': `${size}px` }} role="timer" aria-label={t('arena.timer.secondsLeft', { seconds: Math.max(0, Math.ceil(seconds)) })}>
      <svg viewBox="0 0 52 52" aria-hidden="true">
        <circle className="track" cx="26" cy="26" r={r} fill="none" strokeWidth="5" />
        <circle className="arc" cx="26" cy="26" r={r} fill="none" strokeWidth="5" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - frac)} />
      </svg>
      <b aria-hidden="true">{Math.max(0, Math.ceil(seconds))}</b>
    </div>
  );
}

export function ProgressBar({ value = 0, max = 100, label = 'Progress', className = '' }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className={cx('progress', className)} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <i style={{ '--pct': `${pct}%` }} />
    </div>
  );
}

export function Avatar({ name = '?', size = 40, className = '' }) {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  const initials = ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  let h = 0; for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <span className={cx('avatar', className)} style={{ '--size': `${size}px`, '--av': `var(--av-${(h % 6) + 1})` }} aria-hidden="true">
      {initials}
    </span>
  );
}

/* ---------- Brand ---------- */
export function Logo({ size = 'md', wordmark = true, as: Tag = 'span', className = '', ...rest }) {
  return (
    <Tag className={cx('logo', size === 'lg' && 'logo-lg', className)} {...rest}>
      <span className="mark" aria-hidden="true" />
      {wordmark ? <span>LevelNLearn</span> : <span className="sr-only">LevelNLearn</span>}
    </Tag>
  );
}

/** Optional decorative OMR timing marks. Not used by default anywhere. */
export function TimingMarks({ count = 8, className = '' }) {
  return <div className={cx('timing-marks', className)} aria-hidden="true">{Array.from({ length: count }).map((_, i) => <i key={i} />)}</div>;
}

export default {
  GlassCard, Card, StatCard, Badge, EmptyState, LoadingSkeleton, Skeleton, Spinner, Button, Field, TextInput, TextArea, Select,
  PinInput, Alert, Modal, Drawer, ToastProvider, useToast, AnswerOption, TimerRing, ProgressBar, Avatar, Logo, TimingMarks,
};

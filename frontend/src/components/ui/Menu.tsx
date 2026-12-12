import clsx from 'clsx';
import { AnimatePresence, motion } from 'framer-motion';
import { MoreHorizontal } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button, type ButtonProps } from './primitives';

export interface MenuItem {
  label: ReactNode;
  icon?: ReactNode;
  onClick?: () => void;
  destructive?: boolean;
  disabled?: boolean;
  /** Short helper under the label. */
  hint?: ReactNode;
  /** Visual separator above this item. */
  separator?: boolean;
}

interface DropdownProps {
  items: MenuItem[];
  trigger: (props: { onClick: () => void; 'aria-expanded': boolean; 'aria-haspopup': 'menu'; ref: (el: HTMLElement | null) => void }) => ReactNode;
  align?: 'start' | 'end';
  label?: string;
  width?: number;
}

/**
 * Accessible dropdown rendered in a portal (so it escapes table overflow), positioned from the trigger's rect,
 * flips upward near the bottom edge, closes on Escape / outside click / scroll, and supports arrow-key navigation.
 */
export function Dropdown({ items, trigger, align = 'end', label = 'Actions', width = 224 }: DropdownProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean }>({ top: 0, left: 0, up: false });
  const triggerRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const id = useId();

  const place = useCallback(() => {
    if (!triggerRef.current) return;
    const r = triggerRef.current.getBoundingClientRect();
    const estimated = Math.min(items.length * 40 + 12, 360);
    const up = r.bottom + estimated > window.innerHeight - 8 && r.top > estimated;
    const left = align === 'end' ? Math.max(8, r.right - width) : Math.min(r.left, window.innerWidth - width - 8);
    setPos({ top: up ? r.top - 6 : r.bottom + 6, left, up });
  }, [items.length, align, width]);
  useLayoutEffect(() => { if (open) place(); }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onDown = (e: MouseEvent) => {
      if (panelRef.current?.contains(e.target as Node) || triggerRef.current?.contains(e.target as Node)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); triggerRef.current?.focus(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const list = Array.from(panelRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
        if (!list.length) return;
        e.preventDefault();
        const i = list.indexOf(document.activeElement as HTMLButtonElement);
        const next = e.key === 'ArrowDown' ? (i + 1) % list.length : (i - 1 + list.length) % list.length;
        list[next].focus();
      }
    };
    // Follow the trigger while the page or a scroll container scrolls (closing on scroll would dismiss the menu on long tables).
    let raf = 0;
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    const t = window.setTimeout(() => panelRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus(), 20);
    return () => {
      document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true); window.removeEventListener('resize', close); window.clearTimeout(t); cancelAnimationFrame(raf);
    };
  }, [open, place]);

  return (
    <>
      {trigger({ onClick: () => setOpen((v) => !v), 'aria-expanded': open, 'aria-haspopup': 'menu', ref: (el) => { triggerRef.current = el; } })}
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div ref={panelRef} role="menu" aria-label={label} id={id}
              initial={{ opacity: 0, y: pos.up ? 4 : -4, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.12 }}
              style={{ position: 'fixed', top: pos.up ? undefined : pos.top, bottom: pos.up ? window.innerHeight - pos.top : undefined, left: pos.left, width }}
              className="z-[70] card shadow-pop p-1.5 max-h-[360px] overflow-y-auto">
              {items.map((item, i) => (
                <div key={i}>
                  {item.separator && i > 0 && <div className="my-1 h-px bg-line" role="separator" />}
                  <button type="button" role="menuitem" disabled={item.disabled}
                    onClick={() => { setOpen(false); item.onClick?.(); }}
                    className={clsx('menu-item', item.destructive && 'text-danger-600 hover:bg-danger-50 dark:hover:bg-danger-700/20')}>
                    {item.icon && <span className={clsx('shrink-0 [&>svg]:h-4 [&>svg]:w-4', item.destructive ? 'text-danger-600' : 'text-muted')}>{item.icon}</span>}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{item.label}</span>
                      {item.hint && <span className="block text-[11.5px] text-muted truncate">{item.hint}</span>}
                    </span>
                  </button>
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

/** Three-dot contextual menu for table rows and card headers. */
export function ActionMenu({ items, label = 'More actions', size = 'icon-sm', variant = 'ghost', className }: {
  items: MenuItem[]; label?: string; size?: 'icon' | 'icon-sm'; variant?: ButtonProps['variant']; className?: string }) {
  if (!items.length) return null;
  return (
    <Dropdown items={items} label={label}
      trigger={({ ref, ...p }) => (
        <Button ref={ref as (el: HTMLButtonElement | null) => void} size={size} variant={variant} aria-label={label} title={label}
          className={className} onClick={(e) => { e.stopPropagation(); p.onClick(); }} aria-expanded={p['aria-expanded']} aria-haspopup="menu">
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      )} />
  );
}

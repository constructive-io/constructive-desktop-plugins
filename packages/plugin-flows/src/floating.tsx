import { cn } from '@constructive-io/ui';
import { TooltipIconButton } from '@constructive-io/ui/workspace-kit';
import { X } from 'lucide-react';
import { AnimatePresence, motion, type Transition } from 'motion/react';
import { useEffect, useRef, type ReactNode } from 'react';

const EASE: Transition['ease'] = [0.22, 1, 0.36, 1];
const OPEN: Transition = { duration: 0.25, ease: EASE };
const CLOSE: Transition = { duration: 0.15, ease: EASE };

/** Motion for a layer that floats over the canvas, so opening it moves nothing else. */
export function floatFrom(y: number) {
  const hidden = { opacity: 0, y, filter: 'blur(2px)' };
  return {
    initial: hidden,
    animate: { opacity: 1, y: 0, filter: 'blur(0px)', transition: OPEN },
    exit: { ...hidden, transition: CLOSE },
  };
}

const SWAP = {
  icon: { from: { opacity: 0, scale: 0.25, filter: 'blur(2px)' }, to: { opacity: 0, scale: 0.25, filter: 'blur(2px)' } },
  text: { from: { opacity: 0, y: 4, filter: 'blur(2px)' }, to: { opacity: 0, y: -4, filter: 'blur(2px)' } },
};

/** Crossfades its content in place when `id` changes. Both states share one grid cell. */
export function Swap({
  id,
  kind = 'icon',
  className,
  children,
}: {
  id: string;
  kind?: keyof typeof SWAP;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={cn('inline-grid min-w-0 *:[grid-area:1/1]', kind === 'icon' && 'place-items-center', className)}>
      <AnimatePresence initial={false}>
        <motion.span
          key={id}
          className={kind === 'icon' ? 'grid place-items-center' : 'min-w-0 truncate'}
          initial={SWAP[kind].from}
          animate={{ opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' }}
          exit={SWAP[kind].to}
          transition={kind === 'icon' ? OPEN : CLOSE}
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

export type Side = 'start' | 'end';

/**
 * A card over the canvas: at the bottom or top of a narrow panel, at the right or
 * left of a wide one. It fits its content. `fixed` keeps one height instead, for content
 * that loads or unfolds, so the rows under the pointer stay in place.
 */
export function Sheet({
  label,
  title,
  actions,
  footer,
  side = 'end',
  fixed = false,
  keepFocus = false,
  onClose,
  children,
}: {
  label: string;
  title: ReactNode;
  actions?: ReactNode;
  /** A question below the content. The card grows away from its header, so nothing moves. */
  footer?: ReactNode;
  side?: Side;
  fixed?: boolean;
  /** Keeps keyboard focus on the canvas, so its shortcuts still work. */
  keepFocus?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!keepFocus && !section.current?.contains(document.activeElement))
      section.current?.focus({ preventScroll: true });
  }, [keepFocus]);

  return (
    <motion.section
      ref={section}
      tabIndex={-1}
      {...floatFrom(side === 'end' ? 12 : -12)}
      aria-label={label}
      className={cn(
        'absolute inset-x-2 z-20 flex flex-col overflow-hidden outline-none rounded-xl bg-popover text-xs shadow-card-lg transition-[bottom,max-height] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none @2xl:w-80',
        footer ? '[--footer:3rem]' : '[--footer:0rem]',
        // A wide panel keeps the header in one place while the card grows.
        side === 'end'
          ? 'bottom-[calc(3.5rem-var(--footer))] @2xl:top-12 @2xl:bottom-auto @2xl:left-auto'
          : 'top-12 @2xl:right-auto',
        fixed
          ? 'h-[min(18rem,50%)]'
          : 'max-h-[calc(min(22rem,60%)+var(--footer))] @2xl:max-h-[calc(min(34rem,100%-6.5rem)+var(--footer))]',
      )}
      onKeyDown={(event) => {
        // React also sends keys from open menus here, although they render outside this card.
        if (event.key !== 'Escape' || !event.currentTarget.contains(event.target as Element)) return;
        event.stopPropagation();
        onClose();
      }}
    >
      <header className='flex h-10 shrink-0 items-center gap-1 pr-1.5 pl-3'>
        <div className='min-w-0 flex-1 truncate text-sm font-medium'>{title}</div>
        {actions}
        <TooltipIconButton label='Close' extendHitArea={false} onClick={onClose}>
          <X aria-hidden='true' className='size-3.5' />
        </TooltipIconButton>
      </header>
      {/* A scrollbar takes width, so the rows would move when it appears. */}
      <div className='min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 [scrollbar-width:none]'>
        {children}
      </div>
      <div className='h-(--footer) shrink-0 overflow-hidden transition-[height] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'>
        <AnimatePresence>
          {footer && (
            <motion.div
              {...floatFrom(8)}
              className='mx-px flex h-12 items-center gap-1.5 border-t border-input pr-2 pl-2.75'
            >
              {footer}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.section>
  );
}

/** A failure the person can act on. It floats, so it never pushes the canvas down. */
export function Notice({
  message,
  action,
  onClose,
}: {
  message: string;
  action?: ReactNode;
  onClose: () => void;
}) {
  return (
    <AnimatePresence>
      {message && (
        <motion.div
          role='alert'
          {...floatFrom(-8)}
          className='absolute inset-x-2 top-2 z-30 mx-auto flex max-w-md items-start gap-2 rounded-xl bg-popover py-2 pr-1.5 pl-3 text-xs shadow-card-lg'
        >
          <p className='max-h-32 min-w-0 flex-1 overflow-y-auto py-1.5 whitespace-pre-wrap text-destructive [overflow-wrap:anywhere]'>
            {message}
          </p>
          {action}
          <TooltipIconButton label='Dismiss' extendHitArea={false} onClick={onClose}>
            <X aria-hidden='true' className='size-3.5' />
          </TooltipIconButton>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

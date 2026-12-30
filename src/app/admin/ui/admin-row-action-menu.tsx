"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type ActionMenuItem = {
  id: string;
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Why the record's state does not allow it now. The item stays in reach of the keyboard, and shows the reason. */
  unavailable?: string;
};

/**
 * A menu of row actions, opened by hover or the kebab button. With `label`, its accessible name, it is a "More" button that
 * opens on click only and keeps destructive items apart. Arrow keys move, Escape returns to the button.
 */
export function AdminRowActionMenu({
  items,
  align = "right",
  label,
  compact,
  onOpenInstead,
}: {
  items: ActionMenuItem[];
  align?: "left" | "right";
  label?: string;
  /** Only the dots: `"row"` for a table row, `"header"` beside the page's other buttons. */
  compact?: "row" | "header";
  /** Opens something else than the menu, such as a panel from the bottom on a phone. */
  onOpenInstead?: () => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; openUpwards: boolean } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const leaveTimerRef = useRef<NodeJS.Timeout | null>(null);
  // Hovering must not take the focus from where staff are working.
  const focusMenuRef = useRef(false);

  const calculatePosition = () => {
    if (!buttonRef.current) return null;
    const rect = buttonRef.current.getBoundingClientRect();
    const windowHeight = window.innerHeight;
    const windowWidth = window.innerWidth;
    const estimatedMenuHeight = 220;
    const menuWidth = 210;

    const openUpwards = windowHeight - rect.bottom < estimatedMenuHeight && rect.top > estimatedMenuHeight;

    const top = openUpwards ? rect.top - 6 : rect.bottom + 6;
    let left = align === "right" ? rect.right - menuWidth : rect.left;

    // Boundary guards
    if (left + menuWidth > windowWidth - 8) {
      left = windowWidth - menuWidth - 8;
    }
    if (left < 8) {
      left = 8;
    }

    return { top, left, openUpwards };
  };

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (
        isOpen &&
        buttonRef.current &&
        !buttonRef.current.contains(event.target as Node) &&
        menuRef.current &&
        !menuRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }

    function handleScrollOrResize() {
      if (isOpen) {
        setIsOpen(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);

    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
      if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
    };
  }, [isOpen]);

  const menuItems = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)") ?? []);

  useEffect(() => {
    if (!isOpen || !focusMenuRef.current) return;
    focusMenuRef.current = false;
    menuItems()[0]?.focus({ preventScroll: true });
  }, [isOpen]);

  /** Back on the button, so a dialog the action opens returns there too. */
  const closeToButton = () => {
    setIsOpen(false);
    buttonRef.current?.focus({ preventScroll: true });
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (!isOpen) return;
    // Tab moves on from the button, because the menu itself is at the end of the page.
    if (event.key === "Tab") return closeToButton();
    if (event.key === "Escape") { event.preventDefault(); return closeToButton(); }
    const all = menuItems();
    const index = all.indexOf(document.activeElement as HTMLElement);
    const target = event.key === "ArrowDown" ? all[(index + 1) % all.length]
      : event.key === "ArrowUp" ? all.at(index <= 0 ? -1 : index - 1)
        : event.key === "Home" ? all[0] : event.key === "End" ? all.at(-1) : undefined;
    if (!target) return;
    event.preventDefault();
    target.focus({ preventScroll: true });
  };

  const handleMouseEnter = () => {
    if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
    const pos = calculatePosition();
    if (pos) setCoords(pos);
    setIsOpen(true);
  };

  const handleMouseLeave = () => {
    leaveTimerRef.current = setTimeout(() => {
      setIsOpen(false);
    }, 150);
  };

  const toggleMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onOpenInstead) return onOpenInstead();
    if (!isOpen) {
      const pos = calculatePosition();
      if (pos) setCoords(pos);
      focusMenuRef.current = true;
    }
    setIsOpen((prev) => !prev);
  };

  return (
    <div
      className="relative inline-block text-left row-action-menu"
      onMouseEnter={label ? undefined : handleMouseEnter}
      onMouseLeave={label ? undefined : handleMouseLeave}
      onKeyDown={handleKeyDown}
    >
      <button
        ref={buttonRef}
        type="button"
        onClick={toggleMenu}
        aria-haspopup={onOpenInstead ? "dialog" : "menu"}
        aria-expanded={isOpen}
        aria-label={label ?? "Actions menu"}
        className={label && compact ? `ui-button ui-button-icon ${compact === "row" ? "ui-button-quiet ui-button-small" : "ui-button-second ui-button-medium"}` : label ? "ui-button ui-button-second ui-button-medium" : `w-8 h-8 rounded-lg flex items-center justify-center transition-all ${
          isOpen
            ? "bg-slate-900 text-white shadow-md ring-2 ring-slate-400/40"
            : "text-slate-500 hover:text-slate-900 hover:bg-slate-100 border border-slate-200/90 bg-white shadow-2xs"
        }`}
      >
        {label && !compact && "More"}
        {/* Modern Kebab SVG Icon (3 Vertical Dots) */}
        <svg className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <circle cx="8" cy="3" r="1.5" />
          <circle cx="8" cy="8" r="1.5" />
          <circle cx="8" cy="13" r="1.5" />
        </svg>
      </button>

      {isOpen &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            onMouseEnter={() => {
              if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
            }}
            onMouseLeave={label ? undefined : handleMouseLeave}
            style={{
              position: "fixed",
              top: coords.openUpwards ? "auto" : `${coords.top}px`,
              bottom: coords.openUpwards ? `${window.innerHeight - coords.top}px` : "auto",
              left: `${coords.left}px`,
              width: "210px",
              zIndex: 99999,
            }}
            className="rounded-xl border border-slate-200 bg-white/95 backdrop-blur-md p-1.5 shadow-2xl animate-in fade-in zoom-in-95 duration-100"
          >
            <div className="flex flex-col gap-0.5" role="menu" aria-label={label}>
              {items.map((item, index) => (
                <Fragment key={item.id}>
                {label && item.danger && index > 0 && !items[index - 1].danger && <div role="separator" className="my-1 border-t border-slate-200" />}
                <button
                  type="button"
                  disabled={item.disabled}
                  aria-disabled={item.unavailable ? true : undefined}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (item.unavailable) return;
                    closeToButton();
                    item.onClick();
                  }}
                  className={`ui-menu-item w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors text-left ${
                    item.unavailable
                      ? "text-slate-600 cursor-default"
                      : item.danger
                      ? "text-rose-600 hover:bg-rose-50"
                      : "text-slate-700 hover:text-slate-900 hover:bg-slate-100"
                  } ${item.disabled ? "opacity-40 cursor-not-allowed" : ""}`}
                  role="menuitem"
                >
                  {item.icon && <span className="w-4 h-4 flex items-center justify-center shrink-0">{item.icon}</span>}
                  {item.unavailable ? <span className="min-w-0">{item.label}<small className="block text-xs font-normal">{item.unavailable}</small></span> : <span className="truncate">{item.label}</span>}
                </button>
                </Fragment>
              ))}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

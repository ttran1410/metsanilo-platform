"use client";

import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Ellipsis } from "lucide-react";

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

/** A "More" button and its menu, which keeps destructive items apart. Arrow keys move, Escape returns to the button. */
export function AdminRowActionMenu({
  items,
  align = "right",
  label,
  compact,
  onOpenInstead,
}: {
  items: ActionMenuItem[];
  align?: "left" | "right";
  /** The accessible name of the button. */
  label: string;
  /** Only the dots: `"row"` for a table row, `"header"` beside the page's other buttons. */
  compact?: "row" | "header";
  /** Opens something else than the menu, such as a panel from the bottom on a phone. */
  onOpenInstead?: () => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; openUpwards: boolean; font: string } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const calculatePosition = () => {
    if (!buttonRef.current) return null;
    const rect = buttonRef.current.getBoundingClientRect();
    const windowHeight = window.innerHeight;
    const windowWidth = window.innerWidth;
    const estimatedMenuHeight = items.length * 46 + 14;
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

    // The menu is outside the page frame, which is where the admin font is set.
    const font = getComputedStyle(buttonRef.current).getPropertyValue("--ui-font");

    return { top, left, openUpwards, font };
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
    };
  }, [isOpen]);

  const menuItems = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)") ?? []);

  useEffect(() => {
    if (!isOpen) return;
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

  const toggleMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onOpenInstead) return onOpenInstead();
    if (!isOpen) {
      const pos = calculatePosition();
      if (pos) setCoords(pos);
    }
    setIsOpen((prev) => !prev);
  };

  return (
    <div className="row-action-menu" onKeyDown={handleKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggleMenu}
        aria-haspopup={onOpenInstead ? "dialog" : "menu"}
        aria-expanded={isOpen}
        aria-label={label}
        className={compact ? `ui-button ui-button-icon ${compact === "row" ? "ui-button-quiet ui-button-small" : "ui-button-second ui-button-medium"}` : "ui-button ui-button-second ui-button-medium"}
      >
        {!compact && "More"}
        <Ellipsis aria-hidden="true" />
      </button>

      {isOpen &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            className="ui-row-menu"
            style={{
              ...({ "--ui-font": coords.font || undefined } as CSSProperties),
              top: coords.openUpwards ? "auto" : `${coords.top}px`,
              bottom: coords.openUpwards ? `${window.innerHeight - coords.top}px` : "auto",
              left: `${coords.left}px`,
            }}
          >
            <div role="menu" aria-label={label}>
              {items.map((item, index) => (
                <Fragment key={item.id}>
                {item.danger && index > 0 && !items[index - 1].danger && <div role="separator" />}
                <button
                  type="button"
                  disabled={item.disabled}
                  aria-disabled={item.unavailable ? true : undefined}
                  data-danger={item.danger || undefined}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (item.unavailable) return;
                    closeToButton();
                    item.onClick();
                  }}
                  className="ui-menu-item"
                  role="menuitem"
                >
                  {item.icon}
                  {item.unavailable ? <span>{item.label}<small>{item.unavailable}</small></span> : <span>{item.label}</span>}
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

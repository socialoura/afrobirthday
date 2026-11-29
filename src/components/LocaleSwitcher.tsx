"use client";

import { useEffect, useId, useRef, useState, useTransition, type KeyboardEvent } from "react";
import { Globe, Check, ChevronDown } from "lucide-react";
import { useLocale } from "next-intl";
import { usePathname, useRouter } from "@/i18n/navigation";
import { LOCALE_LABELS, locales, type AppLocale } from "@/i18n/config";
import { cn } from "@/lib/utils";
import { isFusionGuideSlug } from "@/lib/fusionGuideRoutes";

export default function LocaleSwitcher({ className }: { className?: string }) {
  const locale = useLocale() as AppLocale;
  const router = useRouter();
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPending, startTransition] = useTransition();
  const listId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedIndex = locales.indexOf(locale);

  useEffect(() => {
    if (!isOpen) return;
    const onClickOutside = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) setIsOpen(false);
    };
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) optionRefs.current[activeIndex]?.focus();
  }, [isOpen, activeIndex]);

  const open = () => {
    setActiveIndex(selectedIndex);
    setIsOpen(true);
  };

  const closeFromList = () => {
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  const handleListKey = (event: KeyboardEvent<HTMLUListElement>) => {
    switch (event.key) {
      case "ArrowDown":
        setActiveIndex((index) => (index + 1) % locales.length);
        break;
      case "ArrowUp":
        setActiveIndex((index) => (index + locales.length - 1) % locales.length);
        break;
      case "Home":
        setActiveIndex(0);
        break;
      case "End":
        setActiveIndex(locales.length - 1);
        break;
      case "Escape":
        event.stopPropagation();
        closeFromList();
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const change = (next: AppLocale) => {
    closeFromList();
    if (next === locale) return;
    startTransition(() => {
      router.replace(isFusionGuideSlug(pathname.slice(1)) ? "/" : pathname, { locale: next });
    });
  };

  const current = LOCALE_LABELS[locale];

  return (
    <div ref={containerRef} className={cn("relative", className)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setIsOpen(false);
      }}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => isOpen ? setIsOpen(false) : open()}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            open();
          }
        }}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        aria-label="Change language"
        disabled={isPending}
        className="inline-flex items-center gap-2 px-3 py-2 rounded-full bg-white/5 border border-white/10 text-white/80 hover:text-white hover:bg-white/10 transition-colors"
      >
        <Globe size={16} />
        <span className="text-sm font-medium">{current.native}</span>
        <ChevronDown
          size={14}
          className={cn("transition-transform", isOpen && "rotate-180")}
        />
      </button>
      {isOpen && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Languages"
          onKeyDown={handleListKey}
          className="absolute end-0 mt-2 min-w-[12rem] max-h-[60vh] overflow-y-auto rounded-2xl bg-dark/95 backdrop-blur-xl border border-white/10 shadow-2xl py-1 z-50"
        >
          {locales.map((code, index) => {
            const label = LOCALE_LABELS[code];
            const selected = code === locale;
            return (
              <li key={code} role="presentation">
                <button
                  ref={(element) => { optionRefs.current[index] = element; }}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  tabIndex={activeIndex === index ? 0 : -1}
                  onClick={() => change(code)}
                  className={cn(
                    "w-full flex items-center justify-between gap-3 px-4 py-2.5 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2",
                    selected
                      ? "text-primary bg-primary/10"
                      : "text-white/80 hover:text-white hover:bg-white/10"
                  )}
                >
                  <span className="flex items-center gap-2">
                    <span className="text-xs text-white/40 w-6">
                      {label.flag}
                    </span>
                    {label.native}
                  </span>
                  {selected && <Check size={14} />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

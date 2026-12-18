"use client";

import { useState, useCallback, useMemo, useRef, useEffect, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import {
  PRICING_GROUPS, MIN_DIM_DEFAULT, DEFAULT_FEE_PCT,
  INSTALL_ONLY_RATE_PER_SQ_FT, exactWindowSqFt, installOnlyLaborTotal,
  FILMS, BRANDS, BRAND_COLORS,
  fmt$, fmtSF, getCommRate, calcRowGeometry, newRow, initials,
  type User, type Film, type RowData, type RowCalc,
} from "@/lib/pricingData";
import { formatCityStateZip } from "@/lib/address";
import {
  DEFAULT_INSTALLATION_STATE,
  INSTALLATION_STATES,
  installationStateForDeal,
  placeFromLegacyCityStateZip,
  stateAbbreviation,
  zipDigits,
} from "@/lib/dealRecord";
import {
  ADDITIONAL_CHARGE_DEFAULTS, ADDITIONAL_CHARGE_LABELS, additionalChargeHeading, pricedAdditionalCharges, sumAdditionalCharges,
  type AdditionalCharge, type AdditionalChargeKind,
} from "@/lib/additionalCharges";
import { placeFilmPicker, type FilmPickerPlacement } from "@/lib/filmPickerPlacement";
import { BULK_FILM_DISCOUNT_LABEL, formatDiscountPercent, quoteAdjustments } from "@/lib/bulkFilmDiscount";
import { NEW_OPPORTUNITY_STAGE, OPPORTUNITY_STAGES, resolveOpportunityStage, type OpportunityStage } from "@/lib/opportunityStage";
import { connectZohoLinkState } from "@/config/reps";
import {
  buildCustomerProposal, buildInternalRecord, buildPrintableHTML,
  downloadFile, printHTML, type ProposalData, type ProposalLine,
} from "@/lib/proposal";

// ─── BRAND THEME ──────────────────────────────────────────────────────────

const THEME = {
  green: "#82b45a",
  greenDark: "#6e9a47",
  greenLight: "#acc686",
  greenBg: "#f0f7e8",
  greenBorder: "#c8dea0",
  darkGray: "#515251",
  medGray: "#7a7b7a",
  lightGray: "#f7f8f5",
  border: "#e5e7eb",
  white: "#ffffff",
  textDark: "#3a3b3a",
  textMuted: "#888",
};

// ─── RESPONSIVE BREAKPOINT HOOK ───────────────────────────────────────────
// The whole component uses inline JS styles (no CSS modules/Tailwind), so
// responsive behavior is driven from here rather than @media queries.
// isMobile: phones (<640px) — single column everywhere, line items become
// stacked cards instead of a grid table.
// isTablet: iPads/small laptops (640–1023px) — sidebar stacks below the
// form instead of sitting beside it, but line items keep the grid table
// (just with fewer/narrower columns).
function useBreakpoint() {
  // useSyncExternalStore is the React-recommended way to subscribe to an
  // external mutable value like window.innerWidth: it has a built-in
  // server snapshot (so SSR and the first client render always agree —
  // no hydration mismatch) and needs no setState-in-effect at all.
  const width = useSyncExternalStore(
    (onStoreChange) => {
      window.addEventListener("resize", onStoreChange);
      return () => window.removeEventListener("resize", onStoreChange);
    },
    () => window.innerWidth,
    () => 1280 // server snapshot — must match what SSR renders (desktop default)
  );
  return {
    width,
    isMobile: width < 640,
    isTablet: width >= 640 && width < 1024,
    isDesktop: width >= 1024,
  };
}

// ─── FILM PICKER (portal dropdown, escapes overflow clipping) ────────────

import { createPortal } from "react-dom";

function FilmPicker({
  film, pgOverride, onFilm, onPgOverride,
}: {
  film: Film | null;
  pgOverride: number | null;
  onFilm: (f: Film | null) => void;
  onPgOverride: (v: number | null) => void;
}) {
  const { isMobile } = useBreakpoint();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [brandFilter, setBrandFilter] = useState<string | null>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dropdownPos, setDropdownPos] = useState<FilmPickerPlacement | null>(null);

  const placeDropdown = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setDropdownPos(placeFilmPicker({
      trigger: { top: rect.top, bottom: rect.bottom, left: rect.left },
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      isMobile,
    }));
  }, [isMobile]);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        dropdownRef.current?.contains(target)
      ) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  // Measure before showing the panel so it never flashes taller than the viewport.
  // The page itself is not scrolled; the film list scrolls inside the panel.
  useEffect(() => {
    if (!open) {
      setDropdownPos(null);
      return;
    }
    placeDropdown();
    const focusTimer = setTimeout(() => inputRef.current?.focus(), 80);
    return () => clearTimeout(focusTimer);
  }, [open, placeDropdown]);

  // Keep the panel pinned to the trigger while the page scrolls or resizes.
  useEffect(() => {
    if (!open) return;
    const update = () => placeDropdown();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [open, placeDropdown]);

  const filtered = useMemo(() => {
    const lo = q.toLowerCase();
    let list = FILMS;
    if (q) list = list.filter((f) => f.name.toLowerCase().includes(lo));
    if (brandFilter) list = list.filter((f) => f.brand === brandFilter);
    return BRANDS.map((b) => ({
      brand: b,
      films: list.filter((f) => f.brand === b),
    })).filter((g) => g.films.length > 0);
  }, [q, brandFilter]);

  const effectivePg = pgOverride ?? film?.pg ?? null;

  return (
    <>
      {/* Trigger button — inline in the table */}
      <div
        ref={triggerRef}
        onClick={() => setOpen((o) => !o)}
        style={{
          display: "flex", alignItems: "center", gap: 6, padding: "7px 10px",
          border: `1px solid ${open ? THEME.green : THEME.border}`,
          borderRadius: 8,
          background: open ? THEME.white : film ? THEME.greenBg : THEME.white,
          cursor: "pointer", minWidth: 0,
          transition: "border-color 0.15s, background 0.15s",
        }}
      >
        {film ? (
          <>
            <span style={{
              fontSize: 10, fontWeight: 700, color: BRAND_COLORS[film.brand],
              background: BRAND_COLORS[film.brand] + "18", padding: "2px 6px", borderRadius: 4, flexShrink: 0,
              textTransform: "uppercase", letterSpacing: "0.04em",
            }}>
              {film.brand}
            </span>
            <span style={{
              fontSize: 12, color: THEME.textDark, overflow: "hidden",
              textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1,
            }}>
              {film.name}
            </span>
            <span style={{ fontSize: 10, color: THEME.textMuted, flexShrink: 0, fontWeight: 500 }}>
              Grp {effectivePg}
            </span>
          </>
        ) : (
          <span style={{ fontSize: 12, color: "#aaa", flex: 1 }}>Select film…</span>
        )}
        <svg width="10" height="10" fill="none" stroke={THEME.textMuted} strokeWidth="2" viewBox="0 0 24 24" style={{ flexShrink: 0 }}>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </div>

      {/* Dropdown — rendered via portal at body level, fixed positioned */}
      {open && dropdownPos && typeof document !== "undefined" && createPortal(
        <div
          ref={dropdownRef}
          data-film-picker="open"
          style={{
            position: "fixed",
            top: dropdownPos.top,
            left: dropdownPos.left,
            width: dropdownPos.width,
            height: dropdownPos.height,
            boxSizing: "border-box",
            maxWidth: "calc(100vw - 24px)",
            maxHeight: "calc(100vh - 24px)",
            background: THEME.white,
            border: `1px solid ${THEME.border}`,
            borderRadius: 12,
            zIndex: 9999,
            boxShadow: "0 16px 48px rgba(0,0,0,.18)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          {/* Search + brand filters */}
          <div style={{ padding: "10px 12px", borderBottom: `1px solid ${THEME.border}`, flexShrink: 0 }}>
            <div style={{ display: "flex", gap: 8, marginBottom: 8, minWidth: 0 }}>
              <div style={{ position: "relative", flex: "1 1 auto", minWidth: 0 }}>
                <svg style={{ position: "absolute", left: 10, top: 8, color: THEME.textMuted }} width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" />
                </svg>
                <input
                  ref={inputRef}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={`Search ${FILMS.length} films by name…`}
                  style={{
                    width: "100%", boxSizing: "border-box", padding: "7px 10px 7px 32px",
                    border: `1px solid ${THEME.border}`, borderRadius: 8,
                    fontSize: 16, fontFamily: "inherit", outline: "none",
                    color: THEME.textDark,
                  }}
                />
              </div>
              <select
                value={pgOverride ?? film?.pg ?? ""}
                onChange={(e) => onPgOverride(e.target.value ? parseInt(e.target.value) : null)}
                style={{
                  padding: "7px 8px", border: `1px solid ${THEME.border}`, borderRadius: 8,
                  fontSize: 12, fontFamily: "inherit", color: THEME.textDark, background: THEME.white,
                  flex: "0 1 auto", maxWidth: 148, minWidth: 0,
                }}
              >
                <option value="">Auto group</option>
                {Object.entries(PRICING_GROUPS).map(([g, p]) => (
                  <option key={g} value={g}>Grp {g} · ${p.toFixed(2)}/SF</option>
                ))}
              </select>
            </div>
            {/* Brand filter pills */}
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              <button
                onClick={() => setBrandFilter(null)}
                style={{
                  padding: "3px 10px", fontSize: 11, fontWeight: 500,
                  border: `1px solid ${brandFilter === null ? THEME.green : THEME.border}`,
                  borderRadius: 12, cursor: "pointer", fontFamily: "inherit",
                  background: brandFilter === null ? THEME.greenBg : THEME.white,
                  color: brandFilter === null ? THEME.greenDark : THEME.textMuted,
                }}
              >
                All
              </button>
              {BRANDS.map((b) => (
                <button
                  key={b}
                  onClick={() => setBrandFilter(brandFilter === b ? null : b)}
                  style={{
                    padding: "3px 10px", fontSize: 11, fontWeight: 500,
                    border: `1px solid ${brandFilter === b ? BRAND_COLORS[b] : THEME.border}`,
                    borderRadius: 12, cursor: "pointer", fontFamily: "inherit",
                    background: brandFilter === b ? BRAND_COLORS[b] + "15" : THEME.white,
                    color: brandFilter === b ? BRAND_COLORS[b] : THEME.textMuted,
                  }}
                >
                  {b}
                </button>
              ))}
            </div>
          </div>

          {/* Film list — 2 columns, many rows visible, scrollable */}
          <div style={{ overflowX: "hidden", overflowY: "auto", overscrollBehavior: "contain", flex: "1 1 auto", minHeight: 0, minWidth: 0, padding: "4px 0" }}>
            {filtered.length === 0 && (
              <div style={{ padding: "24px", textAlign: "center", color: THEME.textMuted, fontSize: 13 }}>
                No films found matching &quot;{q}&quot;
              </div>
            )}
            {filtered.map(({ brand, films }) => (
              <div key={brand}>
                <div style={{
                  padding: "6px 14px 4px", fontSize: 10, fontWeight: 700,
                  color: BRAND_COLORS[brand], textTransform: "uppercase",
                  letterSpacing: ".08em", background: THEME.lightGray,
                  position: "sticky", top: 0,
                }}>
                  {brand} ({films.length})
                </div>
                <div style={{
                  display: "grid",
                  gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "minmax(0, 1fr) minmax(0, 1fr)",
                  gap: 0, padding: "0 4px", minWidth: 0,
                }}>
                  {films.map((f, index) => (
                    <div
                      key={`${f.brand}-${f.name}-${f.pg}-${index}`}
                      onClick={() => { onFilm(f); setOpen(false); setQ(""); setBrandFilter(null); }}
                      style={{
                        padding: "8px 10px", cursor: "pointer",
                        display: "flex", flexDirection: "column", gap: 2,
                        fontSize: 12, color: THEME.textDark,
                        borderRadius: 6, minWidth: 0,
                        borderBottom: `1px solid ${THEME.lightGray}`,
                        background: film?.name === f.name ? THEME.greenBg : "transparent",
                        transition: "background 0.1s",
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = film?.name === f.name ? THEME.greenBg : THEME.lightGray)}
                      onMouseLeave={(e) => (e.currentTarget.style.background = film?.name === f.name ? THEME.greenBg : "transparent")}
                    >
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {f.name}
                      </span>
                      <span style={{ fontSize: 10, color: THEME.textMuted, display: "flex", gap: 8 }}>
                        <span>Grp {f.pg}</span>
                        {f.psf != null && <span>${f.psf.toFixed(2)}/SF</span>}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Footer */}
          {film && (
            <div
              onClick={() => { onFilm(null); onPgOverride(null); setOpen(false); }}
              style={{
                padding: "9px 12px", borderTop: `1px solid ${THEME.border}`,
                fontSize: 12, color: "#e04d46", cursor: "pointer", textAlign: "center",
                fontWeight: 500, flexShrink: 0,
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "#fef2f2")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "")}
            >
              ✕ Clear film selection
            </div>
          )}
        </div>,
        document.body
      )}
    </>
  );
}

// ─── DESIGNER PICKER (portal dropdown) ────────────────────────────────────

// Read-only badge showing the signed-in user — no dropdown, no way to
// switch to another rep. The user's identity comes entirely from their
// login session (see /api/auth/me), never from client-side selection, so
// nobody can view another rep's commission data by picking their name.
function CurrentUserBadge({ user, onLogout }: { user: User | null; onLogout: () => void }) {
  const { isMobile } = useBreakpoint();
  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 8,
      background: THEME.white, border: `1px solid ${THEME.border}`,
      borderRadius: 8, padding: "5px 10px 5px 5px",
      maxWidth: isMobile ? 170 : undefined,
    }}>
      <div style={{
        width: 28, height: 28, borderRadius: "50%",
        background: THEME.green,
        display: "flex", alignItems: "center", justifyContent: "center",
        fontSize: 10, fontWeight: 700, color: "#fff", flexShrink: 0,
      }}>
        {user ? initials(user.name) : "?"}
      </div>
      <div style={{ overflow: "hidden", minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: THEME.textDark, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {user ? user.name : "…"}
        </div>
        {user && !isMobile && (
          <div style={{ fontSize: 10, color: THEME.textMuted }}>{user.loc}</div>
        )}
      </div>
      <button
        onClick={onLogout}
        title="Log out"
        style={{
          background: "none", border: "none", cursor: "pointer",
          color: THEME.textMuted, fontSize: 11, fontFamily: "inherit",
          padding: "4px 6px", flexShrink: 0,
        }}
      >
        Log out
      </button>
    </div>
  );
}

// ─── CONTACT SEARCH PICKER (search previous Zoho contacts, autofill) ─────

export interface ZohoContactResult {
  type: "contact" | "deal" | "lead" | "account";
  id: string;
  dealId?: string | null;
  opportunityNumber?: string | null;
  name: string;
  email: string;
  phone: string;
  address: string;
  cityStateZip: string;
  installationAddress?: string;
  installationCityStateZip?: string;
  isCommercial?: boolean;
  accountId?: string | null;
  companyName?: string;
  companyAddress?: string;
  companyCityStateZip?: string;
  companyPhone?: string;
  companyEmail?: string;
  leadStatus?: string | null;
}

function ContactSearchPicker({
  onSelect,
}: {
  onSelect: (c: ZohoContactResult) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<ZohoContactResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dropdownPos, setDropdownPos] = useState<{ top: number; left: number; width: number }>({ top: 0, left: 0, width: 320 });
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || dropdownRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  useEffect(() => {
    if (open && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      setDropdownPos({ top: rect.bottom + 4, left: rect.left, width: rect.width });
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [open]);

  // Debounced search — triggered directly from the input's onChange
  // handler (not a useEffect watching `q`) so we never call setState
  // synchronously inside an effect body.
  const runSearch = useCallback((value: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (value.trim().length < 2) {
      setResults([]);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    debounceRef.current = setTimeout(() => {
      fetch(`/api/zoho/search-contacts?q=${encodeURIComponent(value.trim())}`)
        .then((r) => r.json())
        .then((data) => {
          if (data.success) {
            setResults(data.results || []);
            if (!data.results?.length && data.warning) setError(data.warning);
          } else {
            setError(data.error || "Search failed");
            setResults([]);
          }
        })
        .catch(() => { setError("Network error"); setResults([]); })
        .finally(() => setLoading(false));
    }, 350);
  }, []);

  useEffect(() => {
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, []);

  return (
    <>
      <div
        ref={triggerRef}
        onClick={() => setOpen((o) => !o)}
        style={{
          display: "flex", alignItems: "center", gap: 8, padding: "9px 12px",
          border: `1px solid ${open ? THEME.green : THEME.greenBorder}`,
          borderRadius: 8, cursor: "pointer",
          background: THEME.greenBg,
          transition: "border-color 0.15s",
        }}
      >
        <svg width="14" height="14" fill="none" stroke={THEME.greenDark} strokeWidth="2" viewBox="0 0 24 24" style={{ flexShrink: 0 }}>
          <circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" />
        </svg>
        <span style={{ fontSize: 13, color: THEME.greenDark, fontWeight: 500 }}>
          Search previous contacts &amp; jobs in Zoho…
        </span>
      </div>

      {open && typeof document !== "undefined" && createPortal(
        <div
          ref={dropdownRef}
          style={{
            position: "fixed",
            top: dropdownPos.top,
            left: dropdownPos.left,
            width: Math.min(Math.max(dropdownPos.width, 360), window.innerWidth - 24),
            background: THEME.white,
            border: `1px solid ${THEME.border}`,
            borderRadius: 12,
            zIndex: 9999,
            boxShadow: "0 16px 48px rgba(0,0,0,.18)",
            display: "flex",
            flexDirection: "column",
            maxHeight: "min(400px, calc(100vh - 80px))",
          }}
        >
          <div style={{ padding: "10px 12px", borderBottom: `1px solid ${THEME.border}` }}>
            <input
              ref={inputRef}
              value={q}
              onChange={(e) => { const v = e.target.value; setQ(v); runSearch(v); }}
              placeholder="Type a name, email, or phone…"
              style={{
                width: "100%", padding: "7px 10px",
                border: `1px solid ${THEME.border}`, borderRadius: 8,
                fontSize: 16, fontFamily: "inherit", outline: "none",
                color: THEME.textDark,
              }}
            />
          </div>

          <div style={{ overflowY: "auto", flex: 1 }}>
            {loading && (
              <div style={{ padding: "16px", textAlign: "center", color: THEME.textMuted, fontSize: 12 }}>
                Searching Zoho…
              </div>
            )}
            {!loading && error && (
              <div style={{ padding: "16px", textAlign: "center", color: "#e04d46", fontSize: 12 }}>
                {error}
              </div>
            )}
            {!loading && !error && q.trim().length >= 2 && results.length === 0 && (
              <div style={{ padding: "16px", textAlign: "center", color: THEME.textMuted, fontSize: 12 }}>
                No contacts or jobs found matching &quot;{q}&quot;
              </div>
            )}
            {!loading && q.trim().length < 2 && (
              <div style={{ padding: "16px", textAlign: "center", color: THEME.textMuted, fontSize: 12 }}>
                Type at least 2 characters to search
              </div>
            )}
            {results.map((c) => {
              const displayAddress = c.type === "deal"
                ? [c.installationAddress, c.installationCityStateZip].filter(Boolean).join(", ")
                : c.type === "account"
                  ? [c.companyAddress, c.companyCityStateZip].filter(Boolean).join(", ")
                  : [c.address, c.cityStateZip].filter(Boolean).join(", ");
              const badgeLabel = c.type === "deal"
                ? (c.opportunityNumber || "Job")
                : c.type === "account"
                  ? "Account"
                  : c.type === "lead"
                    ? (c.leadStatus ? `Lead · ${c.leadStatus}` : "Lead")
                    : "Contact";
              const badgeColors = c.type === "deal" || c.type === "account"
                ? { bg: THEME.greenBg, fg: THEME.greenDark }
                : c.type === "lead"
                  ? { bg: "#fff8e6", fg: "#8a6d1a" }
                  : { bg: THEME.lightGray, fg: THEME.textMuted };
              return (
                <div
                  key={`${c.type}-${c.id}-${c.dealId || ""}`}
                  onClick={() => { onSelect(c); setOpen(false); setQ(""); setResults([]); }}
                  style={{
                    padding: "10px 14px", cursor: "pointer",
                    borderBottom: `1px solid ${THEME.lightGray}`,
                    transition: "background 0.1s",
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = THEME.lightGray)}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: THEME.textDark }}>{c.name}</div>
                    <span style={{
                      fontSize: 9, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".04em",
                      padding: "2px 6px", borderRadius: 4,
                      background: badgeColors.bg,
                      color: badgeColors.fg,
                    }}>
                      {badgeLabel}
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: THEME.textMuted, marginTop: 2 }}>
                    {displayAddress || "No address on file"}
                  </div>
                  {(c.email || c.phone) && (
                    <div style={{ fontSize: 11, color: THEME.textMuted, marginTop: 1 }}>
                      {[c.phone, c.email].filter(Boolean).join(" · ")}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>,
        document.body
      )}
    </>
  );
}

// ─── STYLE CONSTANTS ──────────────────────────────────────────────────────


const labelSt: React.CSSProperties = {
  fontSize: 11, fontWeight: 600, color: THEME.greenDark,
  textTransform: "uppercase", letterSpacing: ".08em", marginBottom: 8,
  fontFamily: "var(--font-inter), sans-serif",
};

const inputSt: React.CSSProperties = {
  padding: "9px 12px", border: `1px solid ${THEME.border}`, borderRadius: 8,
  background: THEME.white, color: THEME.textDark, fontSize: 16,
  fontFamily: "inherit", outline: "none", width: "100%",
  transition: "border-color 0.15s",
};

function savedPlace(city?: string, state?: string, zip?: string, legacy?: string) {
  if (typeof city === "string" || typeof state === "string" || typeof zip === "string") {
    return {
      city: city || "",
      state: installationStateForDeal(state) || DEFAULT_INSTALLATION_STATE,
      zip: zipDigits(zip),
    };
  }
  const parsed = placeFromLegacyCityStateZip(legacy);
  return {
    city: parsed.city,
    state: parsed.state || DEFAULT_INSTALLATION_STATE,
    zip: zipDigits(parsed.zip),
  };
}

function PlaceFields({
  city, stateName, zip, onCity, onState, onZip, isMobile,
}: {
  city: string;
  stateName: string;
  zip: string;
  onCity: (value: string) => void;
  onState: (value: string) => void;
  onZip: (value: string) => void;
  isMobile: boolean;
}) {
  return (
    <>
      <div style={{ marginBottom: 12 }}>
        <input
          value={city}
          onChange={(e) => onCity(e.target.value)}
          placeholder="City"
          autoComplete="address-level2"
          style={inputSt}
        />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "minmax(0, 1fr) 140px", gap: 12, marginBottom: 12, alignItems: "start" }}>
        <select
          value={stateName}
          onChange={(e) => onState(e.target.value)}
          aria-label="State"
          style={{ ...inputSt, boxSizing: "border-box", height: 40 }}
        >
          {INSTALLATION_STATES.map((name) => (
            <option key={name} value={name}>{name}</option>
          ))}
        </select>
        <div style={{ minHeight: 56 }}>
          <input
            value={zip}
            onChange={(e) => onZip(zipDigits(e.target.value))}
            placeholder="ZIP"
            aria-label="ZIP"
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={5}
            pattern="[0-9]{5}"
            style={{ ...inputSt, boxSizing: "border-box", height: 40 }}
          />
          {zip.length > 0 && zip.length < 5 && (
            <p style={{ fontSize: 10, color: "#e04d46", margin: "4px 0 0" }}>5 digits</p>
          )}
        </div>
      </div>
    </>
  );
}

const cellSt: React.CSSProperties = {
  padding: "6px 8px", border: "1px solid transparent", borderRadius: 6,
  background: "transparent", color: THEME.textDark, fontSize: 16,
  fontFamily: "inherit", outline: "none",
};

// The description starts blank (quotes still fall back to "Window 1") and
// has to look like something the rep can rename to a room.
function RoomDescriptionInput({
  value, onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
      <svg
        width="13" height="13" viewBox="0 0 24 24" fill="none"
        stroke={focused ? THEME.greenDark : THEME.medGray}
        strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
        aria-hidden="true"
        style={{ position: "absolute", left: 8, pointerEvents: "none" }}
      >
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
      </svg>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder="Room / location (e.g. Kitchen)"
        aria-label="Room or location"
        title="Type a room or location, such as Kitchen or basement"
        style={{
          width: "100%",
          padding: "7px 8px 7px 26px",
          border: `1px solid ${focused ? THEME.green : THEME.border}`,
          borderRadius: 6,
          background: THEME.white,
          color: THEME.textDark,
          fontSize: 12,
          fontFamily: "inherit",
          outline: "none",
        }}
      />
    </div>
  );
}

const smallBtnSt: React.CSSProperties = {
  padding: "6px 12px", background: THEME.white, border: `1px solid ${THEME.border}`,
  borderRadius: 7, fontSize: 12, fontWeight: 500, cursor: "pointer",
  fontFamily: "inherit", color: THEME.darkGray,
  transition: "all 0.15s",
};

// ─── AUTO-SAVE / DRAFT RECOVERY ────────────────────────────────────────
// Snapshot of every form field needed to fully restore an in-progress job
// after an accidental refresh/close. Deliberately excludes transient
// UI/network state (zohoStatus, estimateRecordStatus, etc.) — those reset
// cleanly on reload and shouldn't be "restored" into a stale in-flight
// state.
const DRAFT_STORAGE_KEY = "swt-pricing-draft-v1";
const DRAFT_MAX_AGE_MS = 30 * 60 * 1000; // 30 minutes

interface SavedDraft {
  customer: string;
  address: string;
  /** Older drafts stored one free-typed line. New drafts store the three fields. */
  cityStateZip?: string;
  installationCity?: string;
  installationState?: string;
  installationZip?: string;
  phone: string;
  email: string;
  existingContactId: string | null;
  jobType: "Residential" | "Commercial";
  companyName: string;
  companyAddress: string;
  companyCityStateZip?: string;
  companyCity?: string;
  companyState?: string;
  companyZip?: string;
  companyPhone: string;
  companyEmail: string;
  contactPersonName: string;
  contactPersonPhone: string;
  contactPersonEmail: string;
  contactBillingAddress: string;
  contactBillingCityStateZip?: string;
  contactBillingCity?: string;
  contactBillingState?: string;
  contactBillingZip?: string;
  opportunityName: string;
  opportunityNameTouched: boolean;
  minDim: number;
  rows: RowData[];
  chargedToClient: string;
  discountEnabled: boolean;
  discountPct: string;
  attachmentOther: string;
  feePct: string;
  deposit: string;
  installOnly?: boolean;
  additionalCharges?: AdditionalCharge[];
  /** Workbook checkbox for the bulk film discount. Missing drafts stay on. */
  bulkDiscountEnabled?: boolean;
  opportunityStage?: OpportunityStage;
}

function readDraft(): { draft: SavedDraft; savedAt: number } | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { draft: SavedDraft; savedAt: number };
    if (!parsed?.draft || typeof parsed.savedAt !== "number") return null;
    if (Date.now() - parsed.savedAt > DRAFT_MAX_AGE_MS) {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function clearDraft() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // localStorage unavailable (private browsing, quota, etc.) — no-op
  }
}

// ─── MAIN APP ────────────────────────────────────────────────────────────

export default function PricingCalculator() {
  const { isMobile, isTablet } = useBreakpoint();
  // Collapses N-column form grids to 1 column on phones so fields never get
  // squeezed unreadably narrow; tablets keep multi-column but never more
  // than 2 wide (3-column grids become 2 on tablet).
  const gridCols = (n: 2 | 3): string => {
    if (isMobile) return "1fr";
    if (isTablet) return n === 3 ? "1fr 1fr" : "1fr 1fr";
    return n === 3 ? "1fr 1fr 1fr" : "1fr 1fr";
  };
  // Description is wide enough for the room placeholder and the pencil.
  const lineGrid = isTablet
    ? "188px 1fr 40px 40px 36px 48px 78px 26px"
    : "236px 1fr 48px 48px 42px 54px 88px 28px";
  const [user, setUser] = useState<User | null>(null);
  const router = useRouter();

  // Fetch the logged-in user's own data on mount. Never fetches or shows
  // any other user's info — the server only ever returns the caller's own
  // record based on their signed session cookie (see /api/auth/me).
  useEffect(() => {
    fetch("/api/auth/me")
      .then((res) => {
        if (!res.ok) throw new Error("not authenticated");
        return res.json();
      })
      .then((data) => setUser(data.user))
      .catch(() => {
        // Session invalid/expired — middleware would normally redirect
        // before this ever renders, but bounce to /login as a fallback.
        router.push("/login");
      });
  }, [router]);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }

  const [customer, setCustomer] = useState("");
  const [address, setAddress] = useState("");
  const [installationCity, setInstallationCity] = useState("");
  const [installationState, setInstallationState] = useState(DEFAULT_INSTALLATION_STATE);
  const [installationZip, setInstallationZip] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [existingContactId, setExistingContactId] = useState<string | null>(null);
  const [jobType, setJobType] = useState<"Residential" | "Commercial">("Residential");
  const [companyName, setCompanyName] = useState(""); // Commercial: business/property name (e.g. "QuikTrip")
  const [companyAddress, setCompanyAddress] = useState(""); // Commercial: business street address (often different from job site)
  const [companyCity, setCompanyCity] = useState("");
  const [companyState, setCompanyState] = useState(DEFAULT_INSTALLATION_STATE);
  const [companyZip, setCompanyZip] = useState("");
  const [companyPhone, setCompanyPhone] = useState("");
  const [companyEmail, setCompanyEmail] = useState("");
  const [contactPersonName, setContactPersonName] = useState(""); // Commercial: person we're dealing with, if different from the account
  const [contactPersonPhone, setContactPersonPhone] = useState("");
  const [contactPersonEmail, setContactPersonEmail] = useState("");
  const [contactBillingAddress, setContactBillingAddress] = useState(""); // Commercial: contact's own billing address (often different from job/business address)
  const [contactBillingCity, setContactBillingCity] = useState("");
  const [contactBillingState, setContactBillingState] = useState(DEFAULT_INSTALLATION_STATE);
  const [contactBillingZip, setContactBillingZip] = useState("");
  const [opportunityName, setOpportunityName] = useState("");
  const [opportunityNameTouched, setOpportunityNameTouched] = useState(false);
  const [minDim, setMinDim] = useState(MIN_DIM_DEFAULT);
  const [rows, setRows] = useState<RowData[]>([newRow(), newRow(), newRow()]);
  const [activeTab, setActiveTab] = useState<"customer" | "internal">("customer");
  const [showProposals, setShowProposals] = useState(false);
  const [chargedToClient, setChargedToClient] = useState<string>("");
  const [zohoStatus, setZohoStatus] = useState<"idle" | "submitting" | "success" | "error">("idle");
  const submissionIdRef = useRef("");
  const [zohoResult, setZohoResult] = useState<{ contactId?: string; accountId?: string; dealId?: string; opportunityNumber?: string | null; errors?: string[] } | null>(null);
  const [zohoEnabled, setZohoEnabled] = useState<boolean | null>(null);
  const [zohoLink, setZohoLink] = useState<{
    usesOrgToken: boolean;
    connected: boolean;
    canSend: boolean;
    roster: { id: string; name: string; usesOrgToken: boolean; connected: boolean }[] | null;
  } | null>(null);
  const [zohoLinkNotice, setZohoLinkNotice] = useState<string | null>(null);
  const [estimateRecordStatus, setEstimateRecordStatus] = useState<"idle" | "submitting" | "success" | "error" | "not_configured">("idle");
  const [estimateRecordResult, setEstimateRecordResult] = useState<{ estimateId?: string; estimateNumber?: string; crmRecordId?: string | null; estimateUrl?: string | null; syncPending?: boolean; customerLinked?: boolean; linkWarning?: string; warnings?: string[]; error?: string } | null>(null);

  // ─── AUTO-SAVE / DRAFT RECOVERY ──────────────────────────────────────
  // Continuously saves the in-progress job to localStorage so an
  // accidental refresh or tab close doesn't lose 20 typed-out windows.
  // A draft older than DRAFT_MAX_AGE_MS is treated as stale and ignored
  // (both on restore-check and by a periodic self-clearing timer), so an
  // old job never silently leaks into a brand-new one.
  const [draftPrompt, setDraftPrompt] = useState<{ draft: SavedDraft; savedAt: number } | null>(null);
  const [draftRestoredAt, setDraftRestoredAt] = useState<number | null>(null);
  const restoringDraftRef = useRef(false);

  // Editable post-calculation summary fields
  const [discountEnabled, setDiscountEnabled] = useState(false);
  const [discountPct, setDiscountPct] = useState<string>("");
  const [attachmentOther, setAttachmentOther] = useState<string>(""); // flat $ adjustment (e.g. "Other" line on the Film Commission sheet) — applied before the fee
  const [feePct, setFeePct] = useState<string>(String(DEFAULT_FEE_PCT));
  const [deposit, setDeposit] = useState<string>("");
  const [installOnly, setInstallOnly] = useState(false);
  const [additionalCharges, setAdditionalCharges] = useState<AdditionalCharge[]>([]);
  const [bulkDiscountEnabled, setBulkDiscountEnabled] = useState(true);
  const [opportunityStage, setOpportunityStage] = useState<OpportunityStage>(NEW_OPPORTUNITY_STAGE); 

  const updateRow = useCallback((id: number, field: keyof RowData, val: string | Film | number | null) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: val } : r)));
  }, []);
  const removeRow = useCallback((id: number) => setRows((prev) => prev.filter((r) => r.id !== id)), []);
  const addRow = useCallback(() => setRows((prev) => [...prev, newRow()]), []);

  // On mount: check for a restorable draft (within DRAFT_MAX_AGE_MS) and
  // surface a prompt instead of silently overwriting whatever the rep is
  // about to type. Doesn't apply it automatically — an accidental
  // refresh right after finishing/submitting a job shouldn't force an
  // old job back onto the rep without them asking for it.
  useEffect(() => {
    const found = readDraft();
    if (found) {
      // Deferred to a microtask so this doesn't read as a synchronous
      // setState-in-effect (which can cascade renders) — mount-time
      // "check localStorage, maybe show a banner" is a legitimate use
      // case, just written so the linter's heuristic doesn't flag it.
      queueMicrotask(() => setDraftPrompt(found));
    }
  }, []);

  function restoreDraft(saved: SavedDraft) {
    restoringDraftRef.current = true;
    setCustomer(saved.customer);
    setAddress(saved.address);
    if (
      typeof saved.installationCity === "string"
      || typeof saved.installationState === "string"
      || typeof saved.installationZip === "string"
    ) {
      setInstallationCity(saved.installationCity || "");
      setInstallationState(installationStateForDeal(saved.installationState) || DEFAULT_INSTALLATION_STATE);
      setInstallationZip(zipDigits(saved.installationZip));
    } else {
      const legacy = placeFromLegacyCityStateZip(saved.cityStateZip);
      setInstallationCity(legacy.city);
      setInstallationState(legacy.state || DEFAULT_INSTALLATION_STATE);
      setInstallationZip(zipDigits(legacy.zip));
    }
    setPhone(saved.phone);
    setEmail(saved.email);
    setExistingContactId(saved.existingContactId);
    setJobType(saved.jobType);
    setCompanyName(saved.companyName);
    setCompanyAddress(saved.companyAddress);
    const company = savedPlace(saved.companyCity, saved.companyState, saved.companyZip, saved.companyCityStateZip);
    setCompanyCity(company.city);
    setCompanyState(company.state);
    setCompanyZip(company.zip);
    setCompanyPhone(saved.companyPhone);
    setCompanyEmail(saved.companyEmail);
    setContactPersonName(saved.contactPersonName);
    setContactPersonPhone(saved.contactPersonPhone);
    setContactPersonEmail(saved.contactPersonEmail);
    setContactBillingAddress(saved.contactBillingAddress);
    const billing = savedPlace(saved.contactBillingCity, saved.contactBillingState, saved.contactBillingZip, saved.contactBillingCityStateZip);
    setContactBillingCity(billing.city);
    setContactBillingState(billing.state);
    setContactBillingZip(billing.zip);
    setOpportunityName(saved.opportunityName);
    setOpportunityNameTouched(saved.opportunityNameTouched);
    setMinDim(saved.minDim);
    setRows(saved.rows.length ? saved.rows : [newRow(), newRow(), newRow()]);
    setChargedToClient(saved.chargedToClient);
    setDiscountEnabled(saved.discountEnabled);
    setDiscountPct(saved.discountPct);
    setAttachmentOther(saved.attachmentOther);
    setFeePct(saved.feePct);
    setDeposit(saved.deposit);
    setInstallOnly(saved.installOnly === true);
    setAdditionalCharges(Array.isArray(saved.additionalCharges) ? saved.additionalCharges : []);
    setBulkDiscountEnabled(saved.bulkDiscountEnabled !== false);
    setOpportunityStage(resolveOpportunityStage(saved.opportunityStage));
    setDraftRestoredAt(Date.now());
    setDraftPrompt(null);
    // Release the guard on the next tick, after all the setters above
    // have been applied — otherwise the save-effect (which watches these
    // same fields) would immediately re-save a half-applied draft.
    setTimeout(() => { restoringDraftRef.current = false; }, 0);
  }

  function dismissDraft() {
    clearDraft();
    setDraftPrompt(null);
  }

  // Debounced auto-save: fires 1.5s after the last edit to any tracked
  // field, so typing doesn't hammer localStorage on every keystroke.
  // Skipped entirely while a draft is being programmatically restored
  // (see restoringDraftRef above) and while a restore prompt is still
  // pending (don't overwrite the on-disk draft with blank initial state
  // before the rep has chosen restore/discard).
  useEffect(() => {
    if (restoringDraftRef.current || draftPrompt) return;
    const hasContent = customer.trim() || address.trim() || rows.some((r) => r.desc.trim() || r.w || r.h || r.film);
    if (!hasContent) {
      // Nothing worth saving yet (fresh empty form) — don't create a
      // draft file just from default state.
      return;
    }
    const timer = setTimeout(() => {
      const draft: SavedDraft = {
        customer, address, installationCity, installationState, installationZip,
        cityStateZip: formatCityStateZip({ city: installationCity, state: installationState, zip: installationZip }),
        phone, email, existingContactId,
        jobType, companyName, companyAddress, companyCity, companyState, companyZip,
        companyCityStateZip: formatCityStateZip({ city: companyCity, state: companyState, zip: companyZip }),
        companyPhone, companyEmail,
        contactPersonName, contactPersonPhone, contactPersonEmail, contactBillingAddress,
        contactBillingCity, contactBillingState, contactBillingZip,
        contactBillingCityStateZip: formatCityStateZip({ city: contactBillingCity, state: contactBillingState, zip: contactBillingZip }),
        opportunityName, opportunityNameTouched, minDim, rows,
        chargedToClient, discountEnabled, discountPct, attachmentOther, feePct, deposit,
        installOnly, additionalCharges, bulkDiscountEnabled, opportunityStage,
      };
      try {
        window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ draft, savedAt: Date.now() }));
      } catch {
        // localStorage unavailable/full — auto-save is best-effort, fail silent
      }
    }, 1500);
    return () => clearTimeout(timer);
  }, [
    customer, address, installationCity, installationState, installationZip, phone, email, existingContactId,
    jobType, companyName, companyAddress, companyCity, companyState, companyZip, companyPhone, companyEmail,
    contactPersonName, contactPersonPhone, contactPersonEmail, contactBillingAddress, contactBillingCity, contactBillingState, contactBillingZip,
    opportunityName, opportunityNameTouched, minDim, rows,
    chargedToClient, discountEnabled, discountPct, attachmentOther, feePct, deposit,
    installOnly, additionalCharges, bulkDiscountEnabled, opportunityStage,
    draftPrompt,
  ]);

  // Suggested Opportunity Name, matching SWT's naming convention:
  // "LastName StreetNumber City ST MONYY" (e.g. "Vernon 32 Dallas TX AUG26")
  const suggestedOpportunityName = useMemo(() => {
    const nameParts = customer.trim().split(/\s+/).filter(Boolean);
    const lastName = nameParts.length > 1 ? nameParts[nameParts.length - 1] : (nameParts[0] || "");
    const streetNumMatch = address.match(/^\s*(\d+)/);
    const streetNum = streetNumMatch ? streetNumMatch[1] : "";
    const city = installationCity.trim();
    const state = stateAbbreviation(installationState);
    const monYY = new Date().toLocaleDateString("en-US", { month: "short", year: "2-digit" }).replace(" ", "").toUpperCase();
    const nameOrCompany = jobType === "Commercial" && companyName.trim() ? companyName.trim() : lastName;
    return [nameOrCompany, streetNum, city, state, monYY].filter(Boolean).join(" ");
  }, [customer, address, installationCity, installationState, jobType, companyName]);

  // Auto-fill the Opportunity Name with the suggestion, but only while the
  // rep hasn't manually edited it — once they type in that field directly,
  // stop overwriting their input. Computed directly (not synced via effect)
  // to avoid cascading-render setState-in-effect issues.
  const effectiveOpportunityName = opportunityNameTouched ? opportunityName : suggestedOpportunityName;

  const lineCalcs = useMemo<(RowCalc | null)[]>(() => {
    return rows.map((row) => {
      const geo = calcRowGeometry(row, minDim);
      if (!geo) return null;
      const pg = row.pgOverride ?? row.film?.pg ?? null;
      // Install-only labor is $10 × the window's exact measured area.
      // Roll waste and the 8" film minimum are not applied.
      const rawW = parseFloat(row.w);
      const rawH = parseFloat(row.h);
      const exactSF = exactWindowSqFt(rawW, rawH, geo.qty);
      const psf = installOnly ? INSTALL_ONLY_RATE_PER_SQ_FT : (pg ? PRICING_GROUPS[pg] : null);
      const calculatedLineTotal = installOnly
        ? installOnlyLaborTotal(exactSF)
        : (psf != null ? geo.chargedSF * psf : null);
      const overrideVal = row.lineTotalOverride.trim() !== "" ? parseFloat(row.lineTotalOverride) : null;
      const isOverridden = overrideVal != null && !isNaN(overrideVal);
      const lineTotal = isOverridden ? overrideVal : calculatedLineTotal;
      if (!installOnly) return { ...geo, pg, psf, lineTotal, calculatedLineTotal, isOverridden };
      return {
        ...geo,
        w: rawW,
        h: rawH,
        actualSF: exactSF,
        chargedSF: exactSF,
        wastageSF: 0,
        pg,
        psf,
        lineTotal,
        calculatedLineTotal,
        isOverridden,
      };
    });
  }, [rows, minDim, installOnly]);

  const totals = useMemo(() => {
    let totalActual = 0, totalCharged = 0, totalPrice = 0, winCount = 0;
    let highestPg = 0;
    lineCalcs.forEach((c) => {
      if (!c) return;
      totalActual += c.actualSF;
      totalCharged += c.chargedSF;
      winCount += c.qty;
      if (c.lineTotal) totalPrice += c.lineTotal;
      if (c.pg && c.pg > highestPg) highestPg = c.pg;
    });
    const hasPrice = totalPrice > 0;
    const rawTotal = hasPrice ? totalPrice : null;
    // Film Pricing does not raise a job to the $250 figure on Preferences.
    const total = rawTotal;
    const minAdj = 0;

    // Film total → bulk film discount → manual discount % →
    // attachment/other and additional charges → fee.
    // Install-only labor is already in filmTotal at $10 per exact square foot.
    const filmTotal = total ?? 0;
    const commRate = user ? getCommRate(user) : null;
    const adjustments = quoteAdjustments({
      filmTotal,
      highestPg,
      installOnly,
      bulkDiscountEnabled,
      discountEnabled,
      discountPct: discountPct ? parseFloat(discountPct) || 0 : 0,
      attachmentOther: attachmentOther ? parseFloat(attachmentOther) || 0 : 0,
      additionalCharges: sumAdditionalCharges(additionalCharges),
      feePct: feePct ? parseFloat(feePct) || 0 : 0,
      deposit: deposit ? parseFloat(deposit) || 0 : 0,
      commRate,
      chargedToClient: chargedToClient ? parseFloat(chargedToClient) : null,
    });

    return {
      totalActual, totalCharged, totalPrice, winCount, highestPg, rawTotal, total, minAdj,
      commRate,
      baseCommission: adjustments.baseCommission,
      charged: chargedToClient ? parseFloat(chargedToClient) : null,
      difference: adjustments.difference,
      overUnderComm: adjustments.overUnderComm,
      totalCommission: adjustments.totalCommission,
      filmTotal,
      discountPctNum: adjustments.discountPctNum,
      discount: adjustments.discount,
      bulkDiscount: adjustments.bulkDiscount,
      bulkDiscountRate: adjustments.bulkDiscountRate,
      bulkDiscountLabel: adjustments.bulkDiscountLabel,
      additionalChargeLines: pricedAdditionalCharges(additionalCharges),
      attachmentOtherAmt: attachmentOther ? parseFloat(attachmentOther) || 0 : 0,
      subtotalAfterDiscount: adjustments.subtotalAfterDiscount,
      feePctNum: adjustments.feePctNum,
      feeAmount: adjustments.feeAmount,
      totalCost: adjustments.totalCost,
      depositAmt: adjustments.depositAmt,
      balanceDue: adjustments.balanceDue,
    };
  }, [lineCalcs, user, chargedToClient, discountEnabled, discountPct, attachmentOther, feePct, deposit, installOnly, additionalCharges, bulkDiscountEnabled]);

  const proposalData = useMemo<ProposalData | null>(() => {
    if (!totals.total) return null;
    const lines: ProposalLine[] = rows.map((row, i) => {
      const c = lineCalcs[i];
      if (!c || !c.lineTotal) return null as unknown as ProposalLine;
      return {
        desc: row.desc || `Window ${i + 1}`,
        dims: `${c.w}"×${c.h}"`,
        qty: c.qty,
        lineTotal: c.lineTotal,
        film: row.film?.name || "—",
        brand: row.film?.brand || "—",
        pg: c.pg,
        psf: c.psf,
        rollW: c.rollW,
        actualSF: c.actualSF,
        chargedSF: c.chargedSF,
        wastageSF: c.wastageSF,
      };
    }).filter(Boolean);

    const cityStateZip = formatCityStateZip({
      city: installationCity,
      state: installationState,
      zip: installationZip,
    });
    return {
      customer, address, cityStateZip,
      installationCity, installationState, installationZip,
      phone, email,
      userName: user?.name || "",
      userLoc: user?.loc || "",
      date: new Date().toLocaleDateString(),
      lines,
      totalActual: totals.totalActual,
      totalCharged: totals.totalCharged,
      subtotal: totals.rawTotal || 0,
      minAdj: totals.minAdj,
      total: totals.total || 0,
      highestPg: totals.highestPg,
      commission: totals.totalCommission,
      commRate: totals.commRate,
      chargedToClient: totals.charged,
      difference: totals.difference,
      overUnderComm: totals.overUnderComm,
      baseCommission: totals.baseCommission,
      minDim,
      // Editable summary breakdown
      discount: totals.discount,
      bulkDiscount: totals.bulkDiscount,
      bulkDiscountLabel: totals.bulkDiscountLabel,
      additionalCharges: totals.additionalChargeLines,
      installOnly,
      attachmentOther: totals.attachmentOtherAmt,
      subtotalAfterDiscount: totals.subtotalAfterDiscount,
      feePct: totals.feePctNum,
      feeAmount: totals.feeAmount,
      totalCost: totals.totalCost,
      deposit: totals.depositAmt,
      balanceDue: totals.balanceDue,
      // Job type + Opportunity naming
      jobType,
      companyName,
      companyAddress,
      companyCity,
      companyState,
      companyZip,
      companyCityStateZip: formatCityStateZip({ city: companyCity, state: companyState, zip: companyZip }),
      companyPhone,
      companyEmail,
      contactPersonName,
      contactPersonPhone,
      contactPersonEmail,
      contactBillingAddress,
      contactBillingCity,
      contactBillingState,
      contactBillingZip,
      contactBillingCityStateZip: formatCityStateZip({ city: contactBillingCity, state: contactBillingState, zip: contactBillingZip }),
      opportunityName: effectiveOpportunityName,
      opportunityStage,
    };
  }, [
    rows, lineCalcs, totals, customer, address, installationCity, installationState, installationZip, phone, email, user, minDim,
    jobType, companyName, companyAddress, companyCity, companyState, companyZip, companyPhone, companyEmail,
    contactPersonName, contactPersonPhone, contactPersonEmail, contactBillingAddress, contactBillingCity, contactBillingState, contactBillingZip,
    effectiveOpportunityName, installOnly, opportunityStage,
  ]);

  function handlePrint() {
    if (!proposalData) return;
    printHTML(buildPrintableHTML(proposalData));
  }

  function handleDownloadText() {
    if (!proposalData) return;
    const text = activeTab === "customer"
      ? buildCustomerProposal(proposalData)
      : buildInternalRecord(proposalData);
    const filename = `SWT-${(customer || "proposal").replace(/\s+/g, "-")}-${activeTab}.txt`;
    downloadFile(filename, text, "text/plain");
  }

  function handleDownloadHTML() {
    if (!proposalData) return;
    const html = buildPrintableHTML(proposalData);
    const filename = `SWT-${(customer || "proposal").replace(/\s+/g, "-")}.html`;
    downloadFile(filename, html, "text/html");
  }

  function applyInstallationPlace(legacy: string) {
    const place = placeFromLegacyCityStateZip(legacy);
    setInstallationCity(place.city);
    setInstallationState(place.state || DEFAULT_INSTALLATION_STATE);
    setInstallationZip(zipDigits(place.zip));
  }

  function applyCompanyPlace(legacy: string) {
    const place = placeFromLegacyCityStateZip(legacy);
    setCompanyCity(place.city);
    setCompanyState(place.state || DEFAULT_INSTALLATION_STATE);
    setCompanyZip(zipDigits(place.zip));
  }

  function applyBillingPlace(legacy: string) {
    const place = placeFromLegacyCityStateZip(legacy);
    setContactBillingCity(place.city);
    setContactBillingState(place.state || DEFAULT_INSTALLATION_STATE);
    setContactBillingZip(zipDigits(place.zip));
  }

  function resetJob() {
    setCustomer("");
    setAddress("");
    setInstallationCity("");
    setInstallationState(DEFAULT_INSTALLATION_STATE);
    setInstallationZip("");
    setPhone("");
    setEmail("");
    setExistingContactId(null);
    setJobType("Residential");
    setCompanyName("");
    setCompanyAddress("");
    setCompanyCity("");
    setCompanyState(DEFAULT_INSTALLATION_STATE);
    setCompanyZip("");
    setCompanyPhone("");
    setCompanyEmail("");
    setContactPersonName("");
    setContactPersonPhone("");
    setContactPersonEmail("");
    setContactBillingAddress("");
    setContactBillingCity("");
    setContactBillingState(DEFAULT_INSTALLATION_STATE);
    setContactBillingZip("");
    setOpportunityName("");
    setOpportunityNameTouched(false);
    setRows([newRow(), newRow(), newRow()]);
    setShowProposals(false);
    setChargedToClient("");
    setZohoStatus("idle");
    submissionIdRef.current = "";
    setZohoResult(null);
    setEstimateRecordStatus("idle");
    setEstimateRecordResult(null);
    setDiscountEnabled(false);
    setDiscountPct("");
    setAttachmentOther("");
    setFeePct(String(DEFAULT_FEE_PCT));
    setDeposit("");
    setInstallOnly(false);
    setAdditionalCharges([]);
    setBulkDiscountEnabled(true);
    setOpportunityStage(NEW_OPPORTUNITY_STAGE);
    clearDraft();
    setDraftRestoredAt(null);
  }

  // Check if Zoho is configured on mount, and whether this rep has connected.
  useEffect(() => {
    fetch("/api/zoho/health-check")
      .then((r) => r.json())
      .then((data) => setZohoEnabled(data.configured === true))
      .catch(() => setZohoEnabled(false));
    const params = new URLSearchParams(window.location.search);
    const zoho = params.get("zoho");
    if (zoho === "connected") setZohoLinkNotice("Zoho connected.");
    if (zoho === "denied") setZohoLinkNotice("Zoho was not connected. Try Connect Zoho again.");
    if (zoho === "org") setZohoLinkNotice("This login uses the organization Zoho account.");
    if (zoho) {
      params.delete("zoho");
      const next = `${window.location.pathname}${params.toString() ? `?${params}` : ""}`;
      window.history.replaceState(null, "", next);
    }
    fetch("/api/zoho/connection")
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        if (!data) return;
        setZohoLink({
          usesOrgToken: data.usesOrgToken === true,
          connected: data.connected === true,
          canSend: data.canSend !== false,
          roster: Array.isArray(data.roster) ? data.roster : null,
        });
      })
      .catch(() => setZohoLink(null));
  }, []);

  const zohoLinkLabel = connectZohoLinkState({
    loginId: user?.id ?? null,
    connected: zohoLink?.connected === true,
    reconnect: zohoLinkNotice === "Reconnect Zoho",
  });
  const zohoSendBlocked = zohoLink?.canSend === false;

  async function readZohoResponse(resp: Response): Promise<{ error?: string; errors?: string[]; code?: string; success?: boolean; [key: string]: unknown }> {
    const text = await resp.text();
    if (!text.trim()) {
      const message = `The server returned an empty response (${resp.status}).`;
      return { error: message, errors: [message] };
    }
    try {
      return JSON.parse(text) as { error?: string; errors?: string[]; code?: string; success?: boolean };
    } catch {
      const message = `The server returned an unexpected response (${resp.status}).`;
      return { error: message, errors: [message] };
    }
  }

  async function submitToZoho() {
    if (!proposalData || !user) return;
    setZohoStatus("submitting");
    setZohoResult(null);

    try {
      // Submit pricing data
      const resp = await fetch("/api/zoho/submit-pricing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...proposalData,
          existingContactId,
          submissionId: submissionIdRef.current || (submissionIdRef.current = crypto.randomUUID()),
        }),
      });
      const data = await readZohoResponse(resp);

      if (data.code === "ZOHO_NOT_CONNECTED" || data.code === "ZOHO_RECONNECT") {
        setZohoLink((current) => current ? { ...current, connected: false } : current);
        setZohoLinkNotice(data.code === "ZOHO_RECONNECT" ? "Reconnect Zoho" : "Connect your Zoho account first");
      }
      if (data.success && data.dealId) {
        setZohoResult(data);
        setZohoStatus("success");
      } else {
        const errors = Array.isArray(data.errors) && data.errors.length
          ? data.errors
          : [data.error || "Zoho did not create an opportunity."];
        setZohoResult({ ...data, errors });
        setZohoStatus("error");
      }
    } catch (e) {
      setZohoResult({ errors: [e instanceof Error ? e.message : "Network error"] });
      setZohoStatus("error");
    }
  }

  async function fillOutEstimateRecord() {
    if (!proposalData || !zohoResult?.dealId) return;
    setEstimateRecordStatus("submitting");
    setEstimateRecordResult(null);

    try {
      const resp = await fetch("/api/zoho/create-estimate-record", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dealId: zohoResult.dealId,
          opportunityNumber: zohoResult.opportunityNumber,
          contactId: zohoResult.contactId,
          accountId: zohoResult.accountId,
          customer: proposalData.customer,
          address: proposalData.address,
          cityStateZip: proposalData.cityStateZip,
          installationCity: proposalData.installationCity,
          installationState: proposalData.installationState,
          installationZip: proposalData.installationZip,
          phone: proposalData.phone,
          email: proposalData.email,
          date: proposalData.date,
          jobType: proposalData.jobType,
          companyName: proposalData.companyName,
          companyAddress: proposalData.companyAddress,
          companyCityStateZip: proposalData.companyCityStateZip,
          companyCity: proposalData.companyCity,
          companyState: proposalData.companyState,
          companyZip: proposalData.companyZip,
          companyPhone: proposalData.companyPhone,
          companyEmail: proposalData.companyEmail,
          userName: proposalData.userName,
          contactPersonName: proposalData.contactPersonName,
          feeAmount: proposalData.feeAmount,
          feePct: proposalData.feePct,
          minAdj: proposalData.minAdj,
          totalCost: proposalData.totalCost,
          installOnly: proposalData.installOnly,
          bulkDiscount: proposalData.bulkDiscount,
          bulkDiscountLabel: proposalData.bulkDiscountLabel,
          additionalCharges: proposalData.additionalCharges,
          lines: proposalData.lines,
          submissionId: submissionIdRef.current || (submissionIdRef.current = crypto.randomUUID()),
        }),
      });
      const data = await readZohoResponse(resp);

      if (data.code === "ZOHO_NOT_CONNECTED" || data.code === "ZOHO_RECONNECT") {
        setZohoLink((current) => current ? { ...current, connected: false } : current);
        setZohoLinkNotice(data.code === "ZOHO_RECONNECT" ? "Reconnect Zoho" : "Connect your Zoho account first");
      }
      if (data.success) {
        setEstimateRecordResult(data);
        setEstimateRecordStatus("success");
        if (typeof data.estimateUrl === "string" && data.estimateUrl) {
          window.open(data.estimateUrl, "_blank");
        }
      } else if (data.notConfigured) {
        setEstimateRecordResult(data);
        setEstimateRecordStatus("not_configured");
      } else {
        setEstimateRecordResult(data);
        setEstimateRecordStatus("error");
      }
    } catch (e) {
      setEstimateRecordResult({ error: e instanceof Error ? e.message : "Network error" });
      setEstimateRecordStatus("error");
    }
  }

  // ─── RENDER ──────────────────────────────────────────────────────────

  return (
    <div style={{
      fontFamily: "var(--font-inter), -apple-system, system-ui, sans-serif",
      background: THEME.lightGray, minHeight: "100vh",
      display: "flex", flexDirection: "column", color: THEME.textDark,
    }}>
      {/* ── HEADER ── */}
      <header style={{
        background: THEME.darkGray, padding: isMobile ? "10px 14px" : "0 28px",
        display: "flex", alignItems: "center", justifyContent: "space-between",
        flexWrap: isMobile ? "wrap" : "nowrap", gap: isMobile ? 8 : 0,
        height: isMobile ? "auto" : 60, flexShrink: 0,
        borderBottom: `3px solid ${THEME.green}`,
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: isMobile ? 8 : 14, minWidth: 0 }}>
          {/* Logo */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/swt-logo.png"
            alt="Scottish Window Tinting"
            style={{ height: isMobile ? 24 : 32, width: "auto", flexShrink: 0 }}
          />
          {!isMobile && (
            <>
              <div style={{
                height: 24, width: 1, background: "rgba(255,255,255,0.15)",
              }} />
              <span style={{
                fontFamily: "var(--font-cormorant), Georgia, serif",
                color: "rgba(255,255,255,0.7)", fontSize: 16, fontStyle: "italic",
                whiteSpace: "nowrap",
              }}>
                Film Pricing Calculator
              </span>
            </>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: isMobile ? 8 : 12, flexWrap: "wrap" }}>
          {(zohoLinkLabel === "connect" || zohoLinkLabel === "reconnect") && (
            <a
              href="/api/zoho/connect"
              style={{
                background: "#fff", color: THEME.darkGray,
                border: "1px solid rgba(255,255,255,0.35)",
                borderRadius: 8, padding: "6px 10px", fontSize: 12, fontWeight: 600,
                textDecoration: "none", whiteSpace: "nowrap",
              }}
            >
              {zohoLinkLabel === "reconnect" ? "Reconnect Zoho" : "Connect Zoho"}
            </a>
          )}
          {zohoLinkLabel === "connected" && (
            <span style={{ color: "rgba(255,255,255,0.85)", fontSize: 12, whiteSpace: "nowrap" }}>Zoho connected</span>
          )}
          {zohoLinkLabel === "org" && !isMobile && (
            <span style={{ color: "rgba(255,255,255,0.7)", fontSize: 12, whiteSpace: "nowrap" }}>
              Organization Zoho
            </span>
          )}
          <CurrentUserBadge user={user} onLogout={handleLogout} />
        </div>
      </header>
      {zohoLink?.roster && (
        <div style={{
          background: THEME.white, borderBottom: `1px solid ${THEME.border}`,
          padding: isMobile ? "8px 14px" : "8px 28px",
          fontSize: 12, color: THEME.textMuted,
        }}>
          Zoho connections: {zohoLink.roster.map((rep) => `${rep.name} ${rep.connected ? "connected" : "not connected"}`).join(" · ")}
        </div>
      )}
      {zohoLinkNotice && (
        <div style={{
          background: "#fff8e6", borderBottom: "1px solid #f0d78a",
          padding: isMobile ? "8px 14px" : "8px 28px", fontSize: 13, color: "#8a6d1a",
        }}>
          {zohoLinkNotice}
        </div>
      )}

      {/* ── DRAFT RECOVERY BANNER ── */}
      {draftPrompt && (
        <div style={{
          background: "#fff8e6", borderBottom: "1px solid #f0d78a",
          padding: isMobile ? "10px 14px" : "10px 28px",
          display: "flex", alignItems: "center", justifyContent: "space-between",
          flexWrap: "wrap", gap: 8,
        }}>
          <div style={{ fontSize: 13, color: "#8a6d1a", display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 16 }}>💾</span>
            <span>
              We found an unsaved job{draftPrompt.draft.customer ? ` for "${draftPrompt.draft.customer}"` : ""} from a
              previous session. Restore it?
            </span>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              onClick={() => restoreDraft(draftPrompt.draft)}
              style={{
                padding: "6px 14px", background: "#8a6d1a", color: "#fff",
                border: "none", borderRadius: 6, fontSize: 12, fontWeight: 600,
                cursor: "pointer", fontFamily: "inherit",
              }}
            >
              Restore
            </button>
            <button
              onClick={dismissDraft}
              style={{
                padding: "6px 14px", background: "transparent", color: "#8a6d1a",
                border: "1px solid #f0d78a", borderRadius: 6, fontSize: 12, fontWeight: 500,
                cursor: "pointer", fontFamily: "inherit",
              }}
            >
              Discard
            </button>
          </div>
        </div>
      )}
      {draftRestoredAt && !draftPrompt && (
        <div style={{
          background: THEME.greenBg, borderBottom: `1px solid ${THEME.greenBorder}`,
          padding: isMobile ? "6px 14px" : "6px 28px",
          fontSize: 11, color: THEME.greenDark, textAlign: "center",
        }}>
          ✅ Restored your unsaved job — everything is back where you left it.
        </div>
      )}

      {/* ── MAIN LAYOUT ── */}
      <div style={{
        flex: 1,
        display: isMobile || isTablet ? "flex" : "grid",
        flexDirection: isMobile || isTablet ? "column" : undefined,
        gridTemplateColumns: isMobile || isTablet ? undefined : "1fr 320px",
        overflow: isMobile || isTablet ? "visible" : "hidden",
      }}>

        {/* LEFT — form + proposals */}
        <div style={{
          padding: isMobile ? "16px 14px" : isTablet ? "20px 20px" : "24px 28px",
          overflowY: isMobile || isTablet ? "visible" : "auto",
          display: "flex", flexDirection: "column", gap: isMobile ? 16 : 24,
        }}>

          {/* Job info card */}
          <section style={{
            background: THEME.white, borderRadius: 12,
            border: `1px solid ${THEME.border}`, padding: isMobile ? "16px 16px" : "20px 24px",
          }}>
            <p style={labelSt}>Customer Information</p>

            {/* Residential / Commercial toggle */}
            <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
              {(["Residential", "Commercial"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setJobType(t)}
                  style={{
                    flex: 1, padding: isMobile ? "10px 10px" : "8px 14px", borderRadius: 8,
                    border: `1.5px solid ${jobType === t ? THEME.green : THEME.border}`,
                    background: jobType === t ? THEME.greenBg : THEME.white,
                    color: jobType === t ? THEME.greenDark : THEME.textMuted,
                    fontWeight: 600, fontSize: 13, cursor: "pointer", fontFamily: "inherit",
                    transition: "all 0.15s",
                  }}
                >
                  {t === "Residential" ? "🏠 Residential" : "🏢 Commercial"}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setInstallOnly((on) => !on)}
              style={{
                width: "100%", marginBottom: 12, padding: isMobile ? "10px 10px" : "8px 14px", borderRadius: 8,
                border: `1.5px solid ${installOnly ? THEME.green : THEME.border}`,
                background: installOnly ? THEME.greenBg : THEME.white,
                color: installOnly ? THEME.greenDark : THEME.textMuted,
                fontWeight: 600, fontSize: 13, cursor: "pointer", fontFamily: "inherit",
                textAlign: "left",
              }}
            >
              {installOnly ? "Install only — customer supplies the film" : "Supply and install (includes film)"}
            </button>
            {installOnly && (
              <p style={{ fontSize: 12, color: THEME.textMuted, margin: "0 0 12px" }}>
                {`Film material is $0. Installation labor is $${INSTALL_ONLY_RATE_PER_SQ_FT.toFixed(2)} per exact square foot (measured area, no waste).`}
              </p>
            )}

            <div style={{ marginBottom: 12 }}>
              <ContactSearchPicker
                onSelect={(c) => {
                  if (c.type === "deal") {
                    // Picking an existing JOB (Opportunity) — prefill the
                    // customer name + real installation address so the rep
                    // can start a brand-new pricing job for the same
                    // customer/address, per Jenny's explicit confirmation
                    // this should NOT reopen/reuse the old Deal record.
                    setJobType(c.isCommercial ? "Commercial" : "Residential");
                    setCustomer(c.name);
                    setAddress(c.installationAddress || "");
                    applyInstallationPlace(c.installationCityStateZip || "");
                    if (c.isCommercial && c.companyName) {
                      setCompanyName(c.companyName);
                    }
                    // Deliberately NOT setting existingContactId here — a
                    // Deal search result doesn't carry full contact detail
                    // (phone/email), and reusing the wrong contact record
                    // would be worse than just creating a fresh one.
                    setExistingContactId(null);
                  } else if (c.type === "account") {
                    // Picking a business Account directly — prefill the
                    // Commercial company fields. No specific contact person
                    // is known from an Account alone, so leave that blank
                    // for the rep to fill in.
                    setJobType("Commercial");
                    setCompanyName(c.companyName || c.name);
                    setCompanyAddress(c.companyAddress || "");
                    applyCompanyPlace(c.companyCityStateZip || "");
                    setCompanyPhone(c.companyPhone || "");
                    setCompanyEmail(c.companyEmail || "");
                    setExistingContactId(null);
                  } else if (c.type === "lead") {
                    // Picking a Lead ("Prospect") — no Deal/installation
                    // address exists yet, so just prefill name/company/
                    // contact info. Not marking existingContactId since a
                    // Lead isn't a Contact record.
                    if (c.isCommercial) {
                      setJobType("Commercial");
                      setCompanyName(c.companyName || "");
                      setCompanyAddress(c.companyAddress || "");
                      applyCompanyPlace(c.companyCityStateZip || "");
                      setCompanyPhone(c.companyPhone || "");
                      setCompanyEmail(c.companyEmail || "");
                      setContactPersonName(c.name);
                      setContactPersonPhone(c.phone);
                      setContactPersonEmail(c.email);
                      setCustomer(c.name);
                    } else {
                      setJobType("Residential");
                      setCustomer(c.name);
                      setAddress(c.address);
                      applyInstallationPlace(c.cityStateZip);
                      setPhone(c.phone);
                      setEmail(c.email);
                    }
                    setExistingContactId(null);
                  } else if (c.isCommercial) {
                    // Commercial contact — split Business (Account) fields
                    // from the Contact Person's own fields, and switch the
                    // job type toggle automatically so the right section
                    // shows up filled in.
                    setJobType("Commercial");
                    setCompanyName(c.companyName || "");
                    setCompanyAddress(c.companyAddress || "");
                    applyCompanyPlace(c.companyCityStateZip || "");
                    setCompanyPhone(c.companyPhone || "");
                    setCompanyEmail(c.companyEmail || "");
                    setContactPersonName(c.name);
                    setContactPersonPhone(c.phone);
                    setContactPersonEmail(c.email);
                    setContactBillingAddress(c.address);
                    applyBillingPlace(c.cityStateZip);
                    // "customer" still drives the Deal/Contact display name
                    setCustomer(c.name);
                    setExistingContactId(c.id);
                  } else {
                    setJobType("Residential");
                    setCustomer(c.name);
                    setAddress(c.address);
                    applyInstallationPlace(c.cityStateZip);
                    setPhone(c.phone);
                    setEmail(c.email);
                    setExistingContactId(c.id);
                  }
                }}
              />
              {existingContactId && (
                <div style={{
                  marginTop: 6, fontSize: 11, color: THEME.greenDark,
                  display: "flex", alignItems: "center", gap: 4,
                }}>
                  <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                    <path d="M5 13l4 4L19 7" />
                  </svg>
                  Loaded from existing Zoho contact — will reuse this contact instead of creating a new one
                </div>
              )}
            </div>

            {jobType === "Commercial" && (
              <div style={{
                marginBottom: 12, padding: "12px",
                background: THEME.lightGray, borderRadius: 8,
                border: `1px solid ${THEME.border}`,
              }}>
                <p style={{ fontSize: 10, fontWeight: 700, color: THEME.textMuted, marginBottom: 8, textTransform: "uppercase", letterSpacing: 0.5 }}>
                  Business (Zoho Account)
                </p>
                <div style={{ display: "grid", gridTemplateColumns: gridCols(2), gap: 12, marginBottom: 10 }}>
                  <div>
                    <p style={{ fontSize: 10, fontWeight: 600, color: THEME.textMuted, marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>
                      Business Name
                    </p>
                    <input
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="e.g. QuikTrip"
                      style={inputSt}
                    />
                  </div>
                  <div>
                    <p style={{ fontSize: 10, fontWeight: 600, color: THEME.textMuted, marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>
                      Business Address
                    </p>
                    <input
                      value={companyAddress}
                      onChange={(e) => setCompanyAddress(e.target.value)}
                      placeholder="e.g. corporate HQ street address"
                      style={inputSt}
                    />
                  </div>
                </div>
                <PlaceFields
                  city={companyCity}
                  stateName={companyState}
                  zip={companyZip}
                  onCity={setCompanyCity}
                  onState={setCompanyState}
                  onZip={setCompanyZip}
                  isMobile={isMobile}
                />
                <div style={{ display: "grid", gridTemplateColumns: gridCols(2), gap: 12, marginBottom: 12 }}>
                  <input value={companyPhone} onChange={(e) => setCompanyPhone(e.target.value)} placeholder="Business Phone" style={inputSt} />
                  <input value={companyEmail} onChange={(e) => setCompanyEmail(e.target.value)} placeholder="Business Email" type="email" style={inputSt} />
                </div>

                <p style={{ fontSize: 10, fontWeight: 700, color: THEME.textMuted, marginBottom: 8, textTransform: "uppercase", letterSpacing: 0.5 }}>
                  Contact Person (Zoho Contact)
                </p>
                <div style={{ display: "grid", gridTemplateColumns: gridCols(2), gap: 12, marginBottom: 10 }}>
                  <div>
                    <p style={{ fontSize: 10, fontWeight: 600, color: THEME.textMuted, marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>
                      Contact Name
                    </p>
                    <input
                      value={contactPersonName}
                      onChange={(e) => setContactPersonName(e.target.value)}
                      placeholder="e.g. facility manager name"
                      style={inputSt}
                    />
                  </div>
                  <div>
                    <p style={{ fontSize: 10, fontWeight: 600, color: THEME.textMuted, marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>
                      Billing Address
                    </p>
                    <input
                      value={contactBillingAddress}
                      onChange={(e) => setContactBillingAddress(e.target.value)}
                      placeholder="Contact's own billing address"
                      style={inputSt}
                    />
                  </div>
                </div>
                <PlaceFields
                  city={contactBillingCity}
                  stateName={contactBillingState}
                  zip={contactBillingZip}
                  onCity={setContactBillingCity}
                  onState={setContactBillingState}
                  onZip={setContactBillingZip}
                  isMobile={isMobile}
                />
                <div style={{ display: "grid", gridTemplateColumns: gridCols(2), gap: 12 }}>
                  <input value={contactPersonPhone} onChange={(e) => setContactPersonPhone(e.target.value)} placeholder="Contact Phone" style={inputSt} />
                  <input value={contactPersonEmail} onChange={(e) => setContactPersonEmail(e.target.value)} placeholder="Contact Email" type="email" style={inputSt} />
                </div>
              </div>
            )}

            <div style={{ display: "grid", gridTemplateColumns: gridCols(2), gap: 12, marginBottom: 12 }}>
              <input
                value={customer}
                onChange={(e) => { setCustomer(e.target.value); setExistingContactId(null); }}
                placeholder={jobType === "Commercial" ? "Contact / Account name" : "Customer name"}
                style={inputSt}
              />
              <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder={jobType === "Commercial" ? "Job / Installation address" : "Job address"} style={inputSt} />
            </div>
            <div style={{ marginBottom: 12 }}>
              <input
                value={installationCity}
                onChange={(e) => setInstallationCity(e.target.value)}
                placeholder="City"
                autoComplete="address-level2"
                style={inputSt}
              />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "minmax(0, 1fr) 140px", gap: 12, marginBottom: 12, alignItems: "start" }}>
              <select
                value={installationState}
                onChange={(e) => setInstallationState(e.target.value)}
                aria-label="State"
                style={{ ...inputSt, boxSizing: "border-box", height: 40 }}
              >
                {INSTALLATION_STATES.map((stateName) => (
                  <option key={stateName} value={stateName}>{stateName}</option>
                ))}
              </select>
              <div style={{ minHeight: 56 }}>
                <input
                  value={installationZip}
                  onChange={(e) => setInstallationZip(zipDigits(e.target.value))}
                  placeholder="ZIP"
                  aria-label="ZIP"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  maxLength={5}
                  pattern="[0-9]{5}"
                  style={{ ...inputSt, boxSizing: "border-box", height: 40 }}
                />
                {installationZip.length > 0 && installationZip.length < 5 && (
                  <p style={{ fontSize: 10, color: "#e04d46", margin: "4px 0 0" }}>5 digits</p>
                )}
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: gridCols(2), gap: 12, marginBottom: 12 }}>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone" style={inputSt} />
              <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" type="email" style={inputSt} />
            </div>

            <div style={{ marginBottom: 12 }}>
              <p style={{ fontSize: 10, fontWeight: 600, color: THEME.textMuted, marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>
                Opportunity stage <span style={{ fontWeight: 400, textTransform: "none" }}>(Zoho CRM)</span>
              </p>
              <select
                value={opportunityStage}
                onChange={(e) => setOpportunityStage(resolveOpportunityStage(e.target.value))}
                style={inputSt}
              >
                {OPPORTUNITY_STAGES.map((stage) => (
                  <option key={stage} value={stage}>{stage}</option>
                ))}
              </select>
            </div>

            {/* Opportunity Name — auto-suggested, editable */}
            <div>
              <p style={{ fontSize: 10, fontWeight: 600, color: THEME.textMuted, marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>
                Opportunity Name <span style={{ fontWeight: 400, textTransform: "none" }}>(what shows in Zoho — e.g. &quot;Vernon 32 Dallas TX AUG26&quot;)</span>
              </p>
              <input
                value={effectiveOpportunityName}
                onChange={(e) => { setOpportunityName(e.target.value); setOpportunityNameTouched(true); }}
                placeholder={suggestedOpportunityName || "Auto-suggested once customer info is filled in"}
                style={inputSt}
              />
              {opportunityNameTouched && suggestedOpportunityName && effectiveOpportunityName !== suggestedOpportunityName && (
                <button
                  onClick={() => { setOpportunityName(suggestedOpportunityName); setOpportunityNameTouched(false); }}
                  style={{
                    marginTop: 4, fontSize: 11, color: THEME.greenDark, cursor: "pointer",
                    background: "none", border: "none", padding: 0, fontFamily: "inherit", textDecoration: "underline",
                  }}
                >
                  Reset to suggested: &quot;{suggestedOpportunityName}&quot;
                </button>
              )}
            </div>
          </section>

          {/* Windows card */}
          <section style={{
            background: THEME.white, borderRadius: 12,
            border: `1px solid ${THEME.border}`, overflow: "hidden",
          }}>
            <div style={{ padding: "20px 24px 12px" }}>
              <p style={{ ...labelSt, marginBottom: 4 }}>Window Line Items</p>
              <p style={{ fontSize: 12, color: THEME.textMuted, marginBottom: 0 }}>
                {installOnly
                  ? `Install only. Labor is $${INSTALL_ONLY_RATE_PER_SQ_FT.toFixed(2)} per exact square foot of the measured window. Film waste is not added.`
                  : "Each row can use a different film. Enter width, height, and quantity to calculate pricing."}
              </p>
            </div>

            {/* Table (desktop/tablet) or stacked cards (mobile) */}
            <div>
              {isMobile ? (
                <>
                  {/* Mobile: each window is its own card instead of a table row —
                      table columns would be unreadably narrow on a phone screen. */}
                  {rows.map((row, idx) => {
                    const c = lineCalcs[idx];
                    return (
                      <div key={row.id} style={{
                        padding: "12px 14px",
                        borderBottom: `1px solid ${THEME.lightGray}`,
                        display: "flex", flexDirection: "column", gap: 8,
                      }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <RoomDescriptionInput
                              value={row.desc}
                              onChange={(value) => updateRow(row.id, "desc", value)}
                            />
                          </div>
                          <button
                            onClick={() => removeRow(row.id)}
                            style={{
                              background: "none", border: "none", cursor: "pointer",
                              color: "#ccc", padding: 6, borderRadius: 4, lineHeight: 1, flexShrink: 0,
                            }}
                          >
                            <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                              <path d="M18 6L6 18M6 6l12 12" />
                            </svg>
                          </button>
                        </div>

                        <FilmPicker
                          film={row.film}
                          pgOverride={row.pgOverride}
                          onFilm={(f) => updateRow(row.id, "film", f)}
                          onPgOverride={(v) => updateRow(row.id, "pgOverride", v)}
                        />

                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                          <div>
                            <p style={{ fontSize: 9, color: THEME.textMuted, marginBottom: 2, textTransform: "uppercase" }}>Width&quot;</p>
                            <input
                              type="number" min={1} step={0.5} value={row.w}
                              onChange={(e) => updateRow(row.id, "w", e.target.value)}
                              placeholder="0" style={{ ...cellSt, width: "100%", textAlign: "center" }}
                            />
                          </div>
                          <div>
                            <p style={{ fontSize: 9, color: THEME.textMuted, marginBottom: 2, textTransform: "uppercase" }}>Height&quot;</p>
                            <input
                              type="number" min={1} step={0.5} value={row.h}
                              onChange={(e) => updateRow(row.id, "h", e.target.value)}
                              placeholder="0" style={{ ...cellSt, width: "100%", textAlign: "center" }}
                            />
                          </div>
                          <div>
                            <p style={{ fontSize: 9, color: THEME.textMuted, marginBottom: 2, textTransform: "uppercase" }}>Qty</p>
                            <input
                              type="number" min={1} step={1} value={row.qty}
                              onChange={(e) => updateRow(row.id, "qty", e.target.value)}
                              style={{ ...cellSt, width: "100%", textAlign: "center" }}
                            />
                          </div>
                        </div>

                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            {c ? (
                              <span style={{
                                background: THEME.greenBg, color: THEME.greenDark,
                                fontWeight: 600, fontSize: 11, padding: "3px 8px", borderRadius: 6,
                              }}>
                                Roll {c.rollW}&quot;
                              </span>
                            ) : (
                              <span style={{ color: "#ccc", fontSize: 12 }}>—</span>
                            )}
                            {c && <span style={{ fontSize: 10, color: THEME.textMuted }}>{c.chargedSF.toFixed(1)} SF</span>}
                          </div>
                          {c ? (
                            <div style={{ textAlign: "right" }}>
                              <div style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
                                <span style={{ position: "absolute", left: 6, fontSize: 13, color: THEME.textMuted, pointerEvents: "none" }}>$</span>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={row.lineTotalOverride}
                                  onChange={(e) => updateRow(row.id, "lineTotalOverride", e.target.value)}
                                  placeholder={c.calculatedLineTotal != null ? c.calculatedLineTotal.toFixed(2) : "—"}
                                  style={{
                                    width: 90, padding: "5px 6px 5px 18px",
                                    fontSize: 14, fontWeight: 700, textAlign: "right",
                                    color: c.isOverridden ? THEME.greenDark : THEME.textDark,
                                    fontVariantNumeric: "tabular-nums",
                                    border: `1px solid ${c.isOverridden ? THEME.green : THEME.border}`,
                                    borderRadius: 6,
                                    background: c.isOverridden ? THEME.greenBg : THEME.white,
                                    outline: "none",
                                  }}
                                />
                              </div>
                              {c.isOverridden && c.calculatedLineTotal != null && (
                                <div
                                  onClick={() => updateRow(row.id, "lineTotalOverride", "")}
                                  style={{ fontSize: 9, color: THEME.greenDark, textDecoration: "underline", cursor: "pointer", marginTop: 2 }}
                                >
                                  reset (calc: {fmt$(c.calculatedLineTotal)})
                                </div>
                              )}
                            </div>
                          ) : (
                            <span style={{ color: "#ccc", fontSize: 12 }}>—</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </>
              ) : (
                <>
                  {/* Header row */}
                  <div style={{
                    display: "grid",
                    gridTemplateColumns: lineGrid,
                    background: THEME.lightGray, borderBottom: `1px solid ${THEME.border}`,
                  }}>
                    {["Description", "Film", "W\"", "H\"", "Qty", "Roll", "Line Total", ""].map((h, i) => (
                      <div key={i} style={{
                        padding: "9px 8px", fontSize: 10, fontWeight: 600,
                        color: THEME.textMuted, textTransform: "uppercase", letterSpacing: ".06em",
                      }}>
                        {h}
                      </div>
                    ))}
                  </div>

                  {/* Data rows */}
                  {rows.map((row, idx) => {
                    const c = lineCalcs[idx];
                    return (
                      <div key={row.id} style={{
                        display: "grid",
                        gridTemplateColumns: lineGrid,
                        borderBottom: `1px solid ${THEME.lightGray}`, alignItems: "center",
                        background: THEME.white,
                        transition: "background 0.1s",
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = THEME.lightGray)}
                      onMouseLeave={(e) => (e.currentTarget.style.background = THEME.white)}
                      >
                        {/* Description — editable room / location */}
                        <div style={{ padding: "5px 6px", minWidth: 0 }}>
                          <RoomDescriptionInput
                            value={row.desc}
                            onChange={(value) => updateRow(row.id, "desc", value)}
                          />
                        </div>
                        {/* Film picker */}
                        <div style={{ padding: "5px 6px", minWidth: 0 }}>
                          <FilmPicker
                            film={row.film}
                            pgOverride={row.pgOverride}
                            onFilm={(f) => updateRow(row.id, "film", f)}
                            onPgOverride={(v) => updateRow(row.id, "pgOverride", v)}
                          />
                        </div>
                        {/* W */}
                        <div style={{ padding: "5px 4px" }}>
                          <input
                            type="number" min={1} step={0.5} value={row.w}
                            onChange={(e) => updateRow(row.id, "w", e.target.value)}
                            placeholder="0" style={{ ...cellSt, width: "100%", textAlign: "right" }}
                          />
                        </div>
                        {/* H */}
                        <div style={{ padding: "5px 4px" }}>
                          <input
                            type="number" min={1} step={0.5} value={row.h}
                            onChange={(e) => updateRow(row.id, "h", e.target.value)}
                            placeholder="0" style={{ ...cellSt, width: "100%", textAlign: "right" }}
                          />
                        </div>
                        {/* Qty */}
                        <div style={{ padding: "5px 4px" }}>
                          <input
                            type="number" min={1} step={1} value={row.qty}
                            onChange={(e) => updateRow(row.id, "qty", e.target.value)}
                            style={{ ...cellSt, width: "100%", textAlign: "right" }}
                          />
                        </div>
                        {/* Roll badge */}
                        <div style={{ padding: "5px 8px" }}>
                          {c ? (
                            <span style={{
                              background: THEME.greenBg, color: THEME.greenDark,
                              fontWeight: 600, fontSize: 11, padding: "3px 8px", borderRadius: 6,
                            }}>
                              {c.rollW}&quot;
                            </span>
                          ) : (
                            <span style={{ color: "#ccc", fontSize: 12 }}>—</span>
                          )}
                        </div>
                        {/* Line total — editable override */}
                        <div style={{ padding: "5px 8px" }}>
                          {c ? (
                            <div>
                              <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                                <span style={{
                                  position: "absolute", left: 6, fontSize: 13, color: THEME.textMuted, pointerEvents: "none",
                                }}>$</span>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={row.lineTotalOverride}
                                  onChange={(e) => updateRow(row.id, "lineTotalOverride", e.target.value)}
                                  placeholder={c.calculatedLineTotal != null ? c.calculatedLineTotal.toFixed(2) : "—"}
                                  title={c.isOverridden ? "Manually overridden — clear to use auto-calculated value" : "Auto-calculated — type to override (e.g. for a harder window)"}
                                  style={{
                                    width: "100%", padding: "4px 6px 4px 18px",
                                    fontSize: 13, fontWeight: 600,
                                    color: c.isOverridden ? THEME.greenDark : THEME.textDark,
                                    fontVariantNumeric: "tabular-nums",
                                    border: `1px solid ${c.isOverridden ? THEME.green : "transparent"}`,
                                    borderRadius: 6,
                                    background: c.isOverridden ? THEME.greenBg : "transparent",
                                    outline: "none",
                                  }}
                                />
                              </div>
                              <div style={{ fontSize: 10, color: THEME.textMuted, paddingLeft: 6, display: "flex", alignItems: "center", gap: 4 }}>
                                {c.chargedSF.toFixed(1)} SF
                                {c.isOverridden && c.calculatedLineTotal != null && (
                                  <span
                                    title="Reset to auto-calculated value"
                                    onClick={() => updateRow(row.id, "lineTotalOverride", "")}
                                    style={{ cursor: "pointer", color: THEME.greenDark, textDecoration: "underline" }}
                                  >
                                    reset (calc: {fmt$(c.calculatedLineTotal)})
                                  </span>
                                )}
                              </div>
                            </div>
                          ) : (
                            <span style={{ color: "#ccc", fontSize: 12 }}>—</span>
                          )}
                        </div>
                        {/* Delete */}
                        <div style={{ padding: "5px 4px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                          <button
                            onClick={() => removeRow(row.id)}
                            style={{
                              background: "none", border: "none", cursor: "pointer",
                              color: "#ccc", padding: 4, borderRadius: 4, lineHeight: 1,
                            }}
                            onMouseEnter={(e) => { e.currentTarget.style.background = "#fef2f2"; e.currentTarget.style.color = "#e04d46"; }}
                            onMouseLeave={(e) => { e.currentTarget.style.background = "none"; e.currentTarget.style.color = "#ccc"; }}
                          >
                            <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                              <path d="M18 6L6 18M6 6l12 12" />
                            </svg>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </>
              )}

              {/* Add row */}
              <button
                onClick={addRow}
                style={{
                  width: "100%", padding: "11px 12px", background: "none",
                  border: "none", borderTop: `1px solid ${THEME.lightGray}`, cursor: "pointer",
                  color: THEME.green, fontSize: 13, display: "flex",
                  alignItems: "center", gap: 6, fontFamily: "inherit", fontWeight: 500,
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = THEME.greenBg)}
                onMouseLeave={(e) => (e.currentTarget.style.background = "none")}
              >
                <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                  <path d="M12 5v14M5 12h14" />
                </svg>
                Add window
              </button>
            </div>
          </section>

          {/* Film summary badges */}
          {rows.some((r) => r.film) && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: -8 }}>
              {[...new Map(rows.filter((r) => r.film).map((r) => [r.film!.name, r.film])).values()].map((f) => (
                <span key={f!.name} style={{
                  fontSize: 11, padding: "3px 10px", borderRadius: 14,
                  background: BRAND_COLORS[f!.brand] + "12", color: BRAND_COLORS[f!.brand],
                  fontWeight: 500, border: `1px solid ${BRAND_COLORS[f!.brand]}30`,
                }}>
                  {f!.name}
                </span>
              ))}
            </div>
          )}

          {/* PROPOSAL AREA */}
          {showProposals && proposalData && (
            <section style={{
              background: THEME.white, borderRadius: 12,
              border: `1px solid ${THEME.border}`, overflow: "hidden",
            }}>
              <div style={{
                padding: "16px 24px 12px",
                display: "flex", justifyContent: "space-between", alignItems: "center",
                borderBottom: `1px solid ${THEME.border}`,
              }}>
                <p style={{ ...labelSt, marginBottom: 0 }}>
                  <span style={{ fontFamily: "var(--font-cormorant), serif", fontSize: 18, fontStyle: "italic", textTransform: "none", letterSpacing: "normal", color: THEME.darkGray }}>
                    Proposal
                  </span>
                </p>
                <div style={{ display: "flex", gap: 6 }}>
                  <button onClick={handlePrint} style={smallBtnSt}>🖨 Print</button>
                  <button onClick={handleDownloadHTML} style={smallBtnSt}>📄 HTML</button>
                  <button onClick={handleDownloadText} style={smallBtnSt}>
                    📝 {activeTab === "customer" ? "Customer" : "Internal"} .txt
                  </button>
                </div>
              </div>

              {/* Tabs */}
              <div style={{ display: "flex", padding: "0 24px", borderBottom: `1px solid ${THEME.border}`, flexWrap: "wrap" }}>
                {(["customer", "internal"] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setActiveTab(t)}
                    style={{
                      padding: "10px 16px", fontSize: 12,
                      fontWeight: activeTab === t ? 600 : 500,
                      color: activeTab === t ? THEME.greenDark : THEME.textMuted,
                      background: "none", border: "none",
                      borderBottom: `2px solid ${activeTab === t ? THEME.green : "transparent"}`,
                      cursor: "pointer", fontFamily: "inherit",
                      textTransform: "capitalize", whiteSpace: "nowrap",
                    }}
                  >
                    {t === "customer" ? "Customer Proposal" : "Internal Record"}
                  </button>
                ))}
              </div>

              <div style={{
                padding: "16px 24px",
                fontSize: 12, lineHeight: 1.8, color: THEME.darkGray,
                whiteSpace: "pre-wrap", fontFamily: "ui-monospace, 'SF Mono', monospace",
                maxHeight: 500, overflowY: "auto",
              }}>
                {activeTab === "customer"
                  ? buildCustomerProposal(proposalData)
                  : buildInternalRecord(proposalData)}
              </div>
            </section>
          )}
        </div>


        {/* ── RIGHT SIDEBAR (summary + actions) — beside the form on desktop,
              stacked below it as a full-width panel on mobile/tablet ── */}
        <div style={{
          background: THEME.white,
          borderLeft: isMobile || isTablet ? "none" : `1px solid ${THEME.border}`,
          borderTop: isMobile || isTablet ? `1px solid ${THEME.border}` : "none",
          display: "flex", flexDirection: "column",
          overflowY: isMobile || isTablet ? "visible" : "auto",
        }}>
          <div style={{ padding: isMobile ? "16px 14px 0" : "24px 20px 0" }}>
            <p style={labelSt}>Summary</p>

            {/* Summary card */}
            <div style={{
              background: THEME.lightGray, borderRadius: 10, marginBottom: 14,
              border: `1px solid ${THEME.border}`,
            }}>
              {([
                ["Windows", totals.winCount || "—"],
                ...(installOnly
                  ? [["Exact SF", totals.totalActual > 0 ? fmtSF(totals.totalActual) : "—"] as [string, string | number]]
                  : [
                      ["Actual SF", totals.totalActual > 0 ? fmtSF(totals.totalActual) : "—"] as [string, string | number],
                      ["Charged SF", totals.totalCharged > 0 ? fmtSF(totals.totalCharged) : "—"] as [string, string | number],
                      ["Wastage", totals.totalCharged > 0 ? fmtSF(totals.totalCharged - totals.totalActual) : "—"] as [string, string | number],
                    ]),
                ["Subtotal", totals.rawTotal ? fmt$(totals.rawTotal) : "—"],
                ...(totals.minAdj > 0 ? [["Min adjustment", `+${fmt$(totals.minAdj)}`] as [string, string | number]] : []),
              ]).map(([l, v]) => (
                <div key={l} style={{
                  display: "flex", justifyContent: "space-between", alignItems: "center",
                  padding: "8px 14px", borderBottom: `1px solid ${THEME.border}`,
                }}>
                  <span style={{ fontSize: 12, color: THEME.textMuted }}>{l}</span>
                  <span style={{ fontSize: 12, color: THEME.textDark, fontVariantNumeric: "tabular-nums" }}>{v}</span>
                </div>
              ))}
              <div style={{
                display: "flex", justifyContent: "space-between", alignItems: "center",
                padding: "13px 14px",
                background: THEME.greenBg,
                borderRadius: "0 0 10px 10px",
              }}>
                <span style={{
                  fontSize: 15, fontWeight: 600, color: THEME.darkGray,
                  fontFamily: "var(--font-cormorant), serif",
                }}>
                  {installOnly ? "Labor total" : "Film Total"}
                </span>
                <span style={{
                  fontSize: 22, fontWeight: 700, color: THEME.greenDark,
                  fontVariantNumeric: "tabular-nums",
                }}>
                  {totals.total ? fmt$(totals.total) : "—"}
                </span>
              </div>
            </div>

            {/* Editable summary: Discount / Fees / Deposit / Balance Due */}
            {totals.total != null && (
              <div style={{
                background: THEME.white, border: `1px solid ${THEME.border}`,
                borderRadius: 10, padding: "14px 16px", marginBottom: 14,
              }}>
                <div style={{
                  fontSize: 10, fontWeight: 700, color: THEME.darkGray,
                  textTransform: "uppercase", letterSpacing: ".08em", marginBottom: 10,
                }}>
                  Adjustments
                </div>

                {/* Discount / Other — entered as a % of the Film Total, applied before the fee */}
                <div style={{ marginBottom: 10 }}>
                  <label style={{
                    fontSize: 11, color: THEME.textMuted, fontWeight: 500,
                    display: "flex", alignItems: "center", gap: 6, marginBottom: 4, cursor: "pointer",
                  }}>
                    <input
                      type="checkbox"
                      checked={discountEnabled}
                      onChange={(e) => setDiscountEnabled(e.target.checked)}
                      style={{ cursor: "pointer" }}
                    />
                    Discount %
                  </label>
                  <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                    <input
                      type="number"
                      value={discountPct}
                      onChange={(e) => setDiscountPct(e.target.value)}
                      disabled={!discountEnabled}
                      placeholder="0"
                      step={0.5}
                      style={{
                        width: "100%", padding: "7px 24px 7px 10px",
                        border: `1px solid ${THEME.border}`, borderRadius: 6,
                        background: discountEnabled ? THEME.white : THEME.lightGray,
                        color: THEME.textDark, fontSize: 16, fontFamily: "inherit", outline: "none",
                        fontVariantNumeric: "tabular-nums",
                        opacity: discountEnabled ? 1 : 0.5,
                      }}
                    />
                    <span style={{
                      position: "absolute", right: 10, fontSize: 13, color: THEME.textMuted, pointerEvents: "none",
                    }}>%</span>
                  </div>
                </div>

                {installOnly && (
                  <div style={{
                    display: "flex", justifyContent: "space-between",
                    padding: "3px 0", fontSize: 12, color: THEME.textMuted,
                  }}>
                    <span>Film material</span>
                    <span style={{ fontVariantNumeric: "tabular-nums" }}>{fmt$(0)}</span>
                  </div>
                )}

                {!installOnly && (
                  <label style={{
                    fontSize: 11, color: THEME.textMuted, fontWeight: 500,
                    display: "flex", alignItems: "center", gap: 6, margin: "8px 0 4px", cursor: "pointer",
                  }}>
                    <input
                      type="checkbox"
                      checked={bulkDiscountEnabled}
                      onChange={(e) => setBulkDiscountEnabled(e.target.checked)}
                      style={{ cursor: "pointer" }}
                    />
                    {BULK_FILM_DISCOUNT_LABEL}
                  </label>
                )}

                {totals.bulkDiscount > 0 && (
                  <div style={{
                    display: "flex", justifyContent: "space-between",
                    padding: "3px 0", fontSize: 12, color: "#e04d46",
                  }}>
                    <span>
                      {BULK_FILM_DISCOUNT_LABEL}
                      {totals.bulkDiscountRate > 0 ? ` (${formatDiscountPercent(totals.bulkDiscountRate)})` : ""}
                    </span>
                    <span style={{ fontVariantNumeric: "tabular-nums" }}>−{fmt$(totals.bulkDiscount)}</span>
                  </div>
                )}

                {discountEnabled && totals.discount > 0 && (
                  <div style={{
                    display: "flex", justifyContent: "space-between",
                    padding: "3px 0", fontSize: 12, color: "#e04d46",
                  }}>
                    <span>{totals.discountPctNum}% of {fmt$(totals.filmTotal)}</span>
                    <span style={{ fontVariantNumeric: "tabular-nums" }}>−{fmt$(totals.discount)}</span>
                  </div>
                )}

                <div style={{ margin: "8px 0 10px" }}>
                  <div style={{
                    fontSize: 11, color: THEME.textMuted, fontWeight: 500, marginBottom: 6,
                  }}>
                    Custom / Other
                  </div>
                  <p style={{ fontSize: 11, color: THEME.textMuted, margin: "0 0 6px" }}>
                    A separate line, not a film. Type a description and an amount.
                  </p>
                  {additionalCharges.filter((charge) => charge.kind === "custom").map((charge) => (
                    <div key={charge.id} style={{ display: "flex", flexDirection: "column", gap: 4, marginBottom: 8 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <span style={{ fontSize: 11, fontWeight: 600, color: THEME.darkGray }}>
                          {charge.description.trim() || ADDITIONAL_CHARGE_LABELS.custom}
                        </span>
                        <button
                          type="button"
                          onClick={() => setAdditionalCharges((prev) => prev.filter((item) => item.id !== charge.id))}
                          style={{
                            border: "none", background: "transparent", color: THEME.textMuted,
                            fontSize: 11, cursor: "pointer", fontFamily: "inherit", padding: 0,
                          }}
                        >
                          Remove
                        </button>
                      </div>
                      <input
                        value={charge.description}
                        onChange={(e) => setAdditionalCharges((prev) => prev.map((item) => item.id === charge.id ? { ...item, description: e.target.value } : item))}
                        placeholder="Description"
                        style={{
                          width: "100%", padding: "7px 10px",
                          border: `1px solid ${THEME.border}`, borderRadius: 6,
                          background: THEME.white, color: THEME.textDark,
                          fontSize: 16, fontFamily: "inherit", outline: "none",
                        }}
                      />
                      <input
                        type="number"
                        value={charge.amount}
                        onChange={(e) => setAdditionalCharges((prev) => prev.map((item) => item.id === charge.id ? { ...item, amount: e.target.value } : item))}
                        placeholder="0.00"
                        step={0.01}
                        style={{
                          width: "100%", padding: "7px 10px",
                          border: `1px solid ${THEME.border}`, borderRadius: 6,
                          background: THEME.white, color: THEME.textDark,
                          fontSize: 16, fontFamily: "inherit", outline: "none",
                          fontVariantNumeric: "tabular-nums",
                        }}
                      />
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setAdditionalCharges((prev) => [...prev, {
                      id: `charge-${Date.now()}-${prev.length}`,
                      kind: "custom",
                      description: "",
                      amount: "",
                    }])}
                    style={{
                      padding: "5px 8px", background: THEME.white,
                      border: `1px solid ${THEME.border}`, borderRadius: 6,
                      fontSize: 11, fontWeight: 500, cursor: "pointer",
                      fontFamily: "inherit", color: THEME.darkGray,
                    }}
                  >
                    + Custom / Other
                  </button>
                </div>

                <div style={{ margin: "8px 0 10px" }}>
                  <div style={{
                    fontSize: 11, color: THEME.textMuted, fontWeight: 500, marginBottom: 6,
                  }}>
                    Additional charges
                  </div>
                  {additionalCharges.filter((charge) => charge.kind !== "custom").map((charge) => (
                    <div key={charge.id} style={{ display: "flex", flexDirection: "column", gap: 4, marginBottom: 8 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <span style={{ fontSize: 11, fontWeight: 600, color: THEME.darkGray }}>
                          {charge.kind === "other" && charge.description.trim()
                            ? charge.description.trim()
                            : ADDITIONAL_CHARGE_LABELS[charge.kind]}
                        </span>
                        <button
                          type="button"
                          onClick={() => setAdditionalCharges((prev) => prev.filter((item) => item.id !== charge.id))}
                          style={{
                            border: "none", background: "transparent", color: THEME.textMuted,
                            fontSize: 11, cursor: "pointer", fontFamily: "inherit", padding: 0,
                          }}
                        >
                          Remove
                        </button>
                      </div>
                      <input
                        value={charge.description}
                        onChange={(e) => setAdditionalCharges((prev) => prev.map((item) => item.id === charge.id ? { ...item, description: e.target.value } : item))}
                        placeholder={charge.kind === "other" ? "Description, for example After hours work" : ADDITIONAL_CHARGE_DEFAULTS[charge.kind]}
                        style={{
                          width: "100%", padding: "7px 10px",
                          border: `1px solid ${THEME.border}`, borderRadius: 6,
                          background: THEME.white, color: THEME.textDark,
                          fontSize: 16, fontFamily: "inherit", outline: "none",
                        }}
                      />
                      <input
                        type="number"
                        value={charge.amount}
                        onChange={(e) => setAdditionalCharges((prev) => prev.map((item) => item.id === charge.id ? { ...item, amount: e.target.value } : item))}
                        placeholder="0.00"
                        step={0.01}
                        style={{
                          width: "100%", padding: "7px 10px",
                          border: `1px solid ${THEME.border}`, borderRadius: 6,
                          background: THEME.white, color: THEME.textDark,
                          fontSize: 16, fontFamily: "inherit", outline: "none",
                          fontVariantNumeric: "tabular-nums",
                        }}
                      />
                    </div>
                  ))}
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {(["equipment", "travel", "other"] as AdditionalChargeKind[]).map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => setAdditionalCharges((prev) => [...prev, {
                          id: `charge-${Date.now()}-${prev.length}`,
                          kind,
                          description: ADDITIONAL_CHARGE_DEFAULTS[kind],
                          amount: "",
                        }])}
                        style={{
                          padding: "5px 8px", background: THEME.white,
                          border: `1px solid ${THEME.border}`, borderRadius: 6,
                          fontSize: 11, fontWeight: 500, cursor: "pointer",
                          fontFamily: "inherit", color: THEME.darkGray,
                        }}
                      >
                        + {ADDITIONAL_CHARGE_LABELS[kind]}
                      </button>
                    ))}
                  </div>
                </div>

                {totals.additionalChargeLines.map((charge, index) => (
                  <div key={`${charge.name}-${index}`} style={{
                    display: "flex", justifyContent: "space-between",
                    padding: "3px 0", fontSize: 12, color: THEME.textMuted,
                  }}>
                    <span>{additionalChargeHeading(charge)}</span>
                    <span style={{ fontVariantNumeric: "tabular-nums" }}>{charge.amount >= 0 ? "+" : "−"}{fmt$(Math.abs(charge.amount))}</span>
                  </div>
                ))}

                {/* Attachment / Other — flat $ adjustment (matches the Film Commission sheet's "Other" line). Use a negative number for a deduction. */}
                <div style={{ marginBottom: 10, marginTop: 6 }}>
                  <label style={{
                    fontSize: 11, color: THEME.textMuted, fontWeight: 500,
                    display: "block", marginBottom: 4,
                  }}>
                    Attachment / Other ($)
                  </label>
                  <input
                    type="number"
                    value={attachmentOther}
                    onChange={(e) => setAttachmentOther(e.target.value)}
                    placeholder="0.00 (negative = deduction)"
                    step={0.01}
                    style={{
                      width: "100%", padding: "7px 10px",
                      border: `1px solid ${THEME.border}`, borderRadius: 6,
                      background: THEME.white, color: THEME.textDark,
                      fontSize: 16, fontFamily: "inherit", outline: "none",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  />
                </div>

                {totals.attachmentOtherAmt !== 0 && (
                  <div style={{
                    display: "flex", justifyContent: "space-between",
                    padding: "3px 0", fontSize: 12, color: totals.attachmentOtherAmt < 0 ? "#e04d46" : THEME.textMuted,
                  }}>
                    <span>Attachment / Other</span>
                    <span style={{ fontVariantNumeric: "tabular-nums" }}>
                      {totals.attachmentOtherAmt >= 0 ? "+" : "−"}{fmt$(Math.abs(totals.attachmentOtherAmt))}
                    </span>
                  </div>
                )}

                <div style={{
                  display: "flex", justifyContent: "space-between",
                  padding: "3px 0", fontSize: 12, color: THEME.textMuted,
                }}>
                  <span>Subtotal</span>
                  <span style={{ fontVariantNumeric: "tabular-nums" }}>{fmt$(totals.subtotalAfterDiscount)}</span>
                </div>

                {/* Fee % */}
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", margin: "8px 0 3px" }}>
                  <label style={{ fontSize: 11, color: THEME.textMuted, fontWeight: 500 }}>
                    Fee %
                  </label>
                  <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <input
                      type="number"
                      value={feePct}
                      onChange={(e) => setFeePct(e.target.value)}
                      step={0.5}
                      style={{
                        width: 56, padding: "5px 8px", textAlign: "right",
                        border: `1px solid ${THEME.border}`, borderRadius: 6,
                        background: THEME.white, color: THEME.textDark,
                        fontSize: 12, fontFamily: "inherit", outline: "none",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    />
                    <span style={{ fontSize: 12, color: THEME.textMuted }}>%</span>
                  </div>
                </div>
                <div style={{
                  display: "flex", justifyContent: "space-between",
                  padding: "3px 0", fontSize: 12, color: THEME.textMuted,
                }}>
                  <span>Fee amount</span>
                  <span style={{ fontVariantNumeric: "tabular-nums" }}>+{fmt$(totals.feeAmount)}</span>
                </div>

                {/* Total Cost */}
                <div style={{
                  display: "flex", justifyContent: "space-between", alignItems: "baseline",
                  borderTop: `1px solid ${THEME.border}`, marginTop: 6, paddingTop: 8,
                }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: THEME.darkGray }}>Total Cost</span>
                  <span style={{ fontSize: 17, fontWeight: 700, color: THEME.darkGray, fontVariantNumeric: "tabular-nums" }}>
                    {fmt$(totals.totalCost)}
                  </span>
                </div>

                {/* Deposit */}
                <div style={{ margin: "10px 0 4px" }}>
                  <label style={{ fontSize: 11, color: THEME.textMuted, fontWeight: 500, display: "block", marginBottom: 4 }}>
                    Deposit
                  </label>
                  <input
                    type="number"
                    value={deposit}
                    onChange={(e) => setDeposit(e.target.value)}
                    placeholder="0.00"
                    style={{
                      width: "100%", padding: "7px 10px",
                      border: `1px solid ${THEME.border}`, borderRadius: 6,
                      background: THEME.white, color: THEME.textDark,
                      fontSize: 16, fontFamily: "inherit", outline: "none",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  />
                </div>

                {/* Balance Due */}
                <div style={{
                  display: "flex", justifyContent: "space-between", alignItems: "baseline",
                  borderTop: `1px solid ${THEME.border}`, marginTop: 6, paddingTop: 8,
                }}>
                  <span style={{ fontSize: 14, fontWeight: 600, color: THEME.darkGray, fontFamily: "var(--font-cormorant), serif" }}>
                    Balance Due
                  </span>
                  <span style={{ fontSize: 20, fontWeight: 700, color: THEME.greenDark, fontVariantNumeric: "tabular-nums" }}>
                    {fmt$(totals.balanceDue)}
                  </span>
                </div>
              </div>
            )}

          </div>

          {/* Action buttons */}
          <div style={{ padding: isMobile ? "14px" : 16, display: "flex", flexDirection: "column", gap: 8, marginTop: "auto" }}>
            <button
              onClick={handlePrint}
              disabled={!totals.total}
              style={{
                width: "100%", padding: 10, background: THEME.white,
                color: THEME.darkGray, border: `1px solid ${THEME.border}`,
                borderRadius: 8, fontSize: 12, fontWeight: 500,
                cursor: "pointer", fontFamily: "inherit",
                opacity: !totals.total ? 0.4 : 1,
              }}
            >
              🖨 Print / Save as PDF
            </button>

            {/* Zoho submit button — always visible once Zoho is configured */}
            {zohoEnabled && (
              <div style={{ marginTop: 4 }}>
                <div style={{ height: 1, background: THEME.border, margin: "8px 0" }} />
                {(!totals.total || !user || zohoSendBlocked) && (
                  <div style={{
                    padding: "6px 10px", background: THEME.lightGray, borderRadius: 6,
                    fontSize: 10, color: THEME.textMuted, textAlign: "center", marginBottom: 6,
                  }}>
                    {zohoSendBlocked ? "Connect your Zoho account first" : !user ? "Select a user to enable Zoho send" : "Add at least one priced window to enable Zoho send"}
                  </div>
                )}
                {zohoStatus === "idle" && (
                  <button
                    onClick={submitToZoho}
                    disabled={!totals.total || !user || zohoSendBlocked}
                    style={{
                      width: "100%", padding: 10,
                      background: (!totals.total || !user || zohoSendBlocked) ? THEME.lightGray : THEME.darkGray,
                      color: (!totals.total || !user || zohoSendBlocked) ? THEME.textMuted : "#fff",
                      border: "none", borderRadius: 8, fontSize: 12, fontWeight: 600,
                      cursor: (!totals.total || !user || zohoSendBlocked) ? "not-allowed" : "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    📤 Send to Zoho Opportunities
                  </button>
                )}
                {zohoStatus === "submitting" && (
                  <div style={{
                    padding: 10, background: THEME.lightGray, borderRadius: 8,
                    textAlign: "center", fontSize: 12, color: THEME.textMuted,
                  }}>
                    <span style={{ display: "inline-block", animation: "spin 1s linear infinite", marginRight: 6 }}>⟳</span>
                    Sending to Zoho…
                    <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
                  </div>
                )}
                {zohoStatus === "success" && (
                  <div style={{
                    padding: 10, background: THEME.greenBg,
                    border: `1px solid ${THEME.greenBorder}`, borderRadius: 8,
                    fontSize: 12, color: THEME.greenDark,
                  }}>
                    ✅ Sent to Zoho Opportunities!
                    {zohoResult?.opportunityNumber && (
                      <div style={{ fontSize: 13, color: THEME.greenDark, fontWeight: 700, marginTop: 4 }}>
                        Opportunity #{zohoResult.opportunityNumber}
                      </div>
                    )}
                    {zohoResult?.dealId && (
                      <div style={{ fontSize: 10, color: THEME.textMuted, marginTop: 4 }}>
                        Opportunity ID: {zohoResult.dealId}
                      </div>
                    )}
                  </div>
                )}
                {zohoStatus === "error" && (
                  <div style={{
                    padding: 10, background: "#fef2f2",
                    border: "1px solid #fecaca", borderRadius: 8,
                    fontSize: 12, color: "#e04d46",
                  }}>
                    ❌ Submission failed
                    {zohoResult?.errors?.map((err, i) => (
                      <div key={i} style={{ fontSize: 10, marginTop: 2 }}>{err}</div>
                    ))}
                    <button
                      onClick={() => { setZohoStatus("idle"); setZohoResult(null); }}
                      style={{
                        marginTop: 6, padding: "3px 8px", background: "transparent",
                        border: `1px solid #fecaca`, borderRadius: 4,
                        fontSize: 11, color: "#e04d46", cursor: "pointer", fontFamily: "inherit",
                      }}
                    >
                      Try again
                    </button>
                  </div>
                )}
              </div>
            )}
            {/* Zoho not configured indicator */}
            {zohoEnabled === false && (
              <div style={{
                padding: "6px 10px", background: THEME.lightGray, borderRadius: 6,
                fontSize: 10, color: THEME.textMuted, textAlign: "center",
              }}>
                Zoho integration not configured
              </div>
            )}

            {/* Fill Out Estimate button — creates the real Zoho Estimate record and opens it */}
            {zohoEnabled && zohoResult?.dealId && (
              <div style={{ marginTop: 4 }}>
                <div style={{ height: 1, background: THEME.border, margin: "8px 0" }} />
                {estimateRecordStatus === "idle" && (
                  <button
                    onClick={fillOutEstimateRecord}
                    disabled={zohoSendBlocked}
                    style={{
                      width: "100%", padding: 10,
                      background: zohoSendBlocked ? THEME.lightGray : THEME.darkGray,
                      color: zohoSendBlocked ? THEME.textMuted : "#fff",
                      border: "none", borderRadius: 8, fontSize: 12, fontWeight: 600,
                      cursor: zohoSendBlocked ? "not-allowed" : "pointer", fontFamily: "inherit",
                    }}
                  >
                    📝 Fill Out Estimate in Zoho
                  </button>
                )}
                {estimateRecordStatus === "submitting" && (
                  <div style={{
                    padding: 10, background: THEME.lightGray, borderRadius: 8,
                    textAlign: "center", fontSize: 12, color: THEME.textMuted,
                  }}>
                    <span style={{ display: "inline-block", animation: "spin 1s linear infinite", marginRight: 6 }}>⟳</span>
                    Creating estimate in Zoho…
                  </div>
                )}
                {estimateRecordStatus === "success" && (
                  <div style={{
                    padding: 10, background: THEME.greenBg,
                    border: `1px solid ${THEME.greenBorder}`, borderRadius: 8,
                    fontSize: 12, color: THEME.greenDark,
                  }}>
                    ✅ Estimate created in Zoho!
                    {estimateRecordResult?.estimateUrl ? (
                      <div style={{ marginTop: 6 }}>
                        <a
                          href={estimateRecordResult.estimateUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ fontSize: 11, color: THEME.greenDark, fontWeight: 600, textDecoration: "underline" }}
                        >
                          📝 Open Estimate in Zoho
                        </a>
                      </div>
                    ) : estimateRecordResult?.syncPending ? (
                      <div style={{ fontSize: 10, color: "#8a6d1a", marginTop: 4 }}>
                        Created (Estimate #{estimateRecordResult?.estimateNumber}) — Zoho is still syncing it into the
                        Opportunity&apos;s Estimates list. Refresh the Opportunity page in Zoho in a few seconds and check
                        the Zoho Finance section at the bottom.
                      </div>
                    ) : (
                      <div style={{ fontSize: 10, color: THEME.textMuted, marginTop: 4 }}>
                        Estimate ID: {estimateRecordResult?.estimateId}
                      </div>
                    )}
                    {estimateRecordResult?.linkWarning && (
                      <div style={{
                        marginTop: 8, padding: 8, background: "#fff8e6",
                        border: "1px solid #f5d78e", borderRadius: 6,
                        fontSize: 11, color: "#8a6d1a", lineHeight: 1.45,
                      }}>
                        {estimateRecordResult.linkWarning}
                      </div>
                    )}
                    {estimateRecordResult?.warnings?.filter((w) => w !== estimateRecordResult.linkWarning).map((warning) => (
                      <div key={warning} style={{
                        marginTop: 8, padding: 8, background: "#fff8e6",
                        border: "1px solid #f5d78e", borderRadius: 6,
                        fontSize: 11, color: "#8a6d1a", lineHeight: 1.45,
                      }}>
                        {warning}
                      </div>
                    ))}
                  </div>
                )}
                {estimateRecordStatus === "not_configured" && (
                  <div style={{
                    padding: 10, background: "#fff8e6",
                    border: "1px solid #f5d78e", borderRadius: 8,
                    fontSize: 12, color: "#8a6d1a",
                  }}>
                    ⏳ Estimate module not connected yet
                    <div style={{ fontSize: 10, marginTop: 4 }}>
                      This feature is fully built and ready to go — it just needs the production Zoho Estimates module connected (see ZOHO-SETUP.md).
                    </div>
                  </div>
                )}
                {estimateRecordStatus === "error" && (
                  <div style={{
                    padding: 10, background: "#fef2f2",
                    border: "1px solid #fecaca", borderRadius: 8,
                    fontSize: 12, color: "#e04d46",
                  }}>
                    ❌ Estimate creation failed
                    {estimateRecordResult?.error && (
                      <div style={{ fontSize: 10, marginTop: 2 }}>{estimateRecordResult.error}</div>
                    )}
                    <button
                      onClick={() => { setEstimateRecordStatus("idle"); setEstimateRecordResult(null); }}
                      style={{
                        marginTop: 6, padding: "3px 8px", background: "transparent",
                        border: `1px solid #fecaca`, borderRadius: 4,
                        fontSize: 11, color: "#e04d46", cursor: "pointer", fontFamily: "inherit",
                      }}
                    >
                      Try again
                    </button>
                  </div>
                )}
              </div>
            )}

            <button
              onClick={resetJob}
              style={{
                width: "100%", padding: 8, background: "transparent",
                color: THEME.textMuted, border: "none", borderRadius: 8,
                fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: "inherit",
              }}
            >
              New job
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Film sizes and quantities written to the Deal when a quote is sent.
 *
 * One line per window: `<qty> @ <width>x<height> <film code>`, for example
 * `4 @ 47x23 DR05`. The film code is the film name already stored on the
 * quote line (the catalog has no separate short code).
 */

export interface FilmSizeLine {
  qty?: number | null;
  /** Calculator display, e.g. `47"×23"`. Used when width and height are absent. */
  dims?: string | null;
  width?: number | string | null;
  height?: number | string | null;
  /** Film name / code shown after the size. */
  film?: string | null;
}

/**
 * Zoho CRM API name for the Deals field labeled "Installation Notes".
 *
 * NOT confirmed against this org's live field metadata. A read-only
 * `GET /crm/v2/settings/fields?module=Deals` call could not be made here:
 * the Zoho CRM connection is not authenticated in this environment, and no
 * CRM token is available. Zoho's default API name for that label is
 * Installation_Notes, which matches Installation_Street, Installation_City,
 * Installation_State, and Installation_Zip already sent on the Deal.
 * If the live API name differs, change only this constant.
 */
export const DEAL_INSTALLATION_NOTES_FIELD = "Installation_Notes";

/**
 * Character limit for the Installation Notes value.
 *
 * Zoho CRM multi-line (textarea) fields store 2,000 characters when the
 * field is Small and 32,000 when it is Large. 2,000 is used so a Small
 * field cannot reject the Deal create. Raise this only after confirming
 * the field is Large.
 */
export const INSTALLATION_NOTES_MAX_LENGTH = 2000;

const TRUNCATION_MARK = "…";

export function formatFilmSizeLine(line: FilmSizeLine): string {
  const qty = formatQty(line.qty);
  const size = formatSize(line);
  const film = formatFilmCode(line.film);
  if (qty && size) return film ? `${qty} @ ${size} ${film}` : `${qty} @ ${size}`;
  if (size && film) return `${size} ${film}`;
  if (qty && film) return `${qty} ${film}`;
  return size || qty || film;
}

/** Every quote line, one per window, clipped to the textarea limit. */
export function buildInstallationNotes(
  lines: readonly FilmSizeLine[] | null | undefined,
  maxLength: number = INSTALLATION_NOTES_MAX_LENGTH,
): string {
  const formatted = (lines ?? [])
    .map(formatFilmSizeLine)
    .filter((line) => line.length > 0);
  return limitMultiline(formatted.join("\n"), maxLength);
}

/**
 * Value to store on the Deal. Empty input is omitted so a create does not
 * send a blank custom field. Over-long text is truncated on a line boundary.
 */
export function installationNotesForDeal(notes: string | null | undefined): string | null {
  const text = typeof notes === "string" ? notes.trim() : "";
  if (!text) return null;
  const limited = limitMultiline(text, INSTALLATION_NOTES_MAX_LENGTH);
  return limited || null;
}

export function assignInstallationNotes(
  record: { [key: string]: unknown },
  notes: string | null | undefined,
): void {
  const value = installationNotesForDeal(notes);
  if (!value) return;
  record[DEAL_INSTALLATION_NOTES_FIELD] = value;
}

export function limitMultiline(text: string, maxLength: number): string {
  if (maxLength <= 0) return "";
  if (text.length <= maxLength) return text;

  const lines = text.split("\n");
  const kept: string[] = [];
  for (const line of lines) {
    const candidate = kept.length ? `${kept.join("\n")}\n${line}` : line;
    if (candidate.length <= maxLength) {
      kept.push(line);
      continue;
    }
    break;
  }

  if (kept.length === lines.length) return text.slice(0, maxLength);
  if (kept.length === 0) return cutLine(lines[0] ?? "", maxLength);

  const marked = `${kept.join("\n")}\n${TRUNCATION_MARK}`;
  if (marked.length <= maxLength) return marked;

  while (kept.length > 1) {
    kept.pop();
    const retry = `${kept.join("\n")}\n${TRUNCATION_MARK}`;
    if (retry.length <= maxLength) return retry;
  }
  const withMark = `${kept[0]}\n${TRUNCATION_MARK}`;
  if (withMark.length <= maxLength) return withMark;
  return cutLine(kept[0] ?? "", maxLength);
}

function cutLine(line: string, maxLength: number): string {
  if (line.length <= maxLength) return line;
  const room = Math.max(0, maxLength - TRUNCATION_MARK.length);
  return `${line.slice(0, room).trimEnd()}${TRUNCATION_MARK}`.slice(0, maxLength);
}

function formatQty(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return "";
  return formatMeasure(value);
}

function formatSize(line: FilmSizeLine): string {
  const width = parseMeasure(line.width);
  const height = parseMeasure(line.height);
  if (width != null && height != null) {
    return `${formatMeasure(width)}x${formatMeasure(height)}`;
  }
  const dims = (line.dims ?? "").replace(/["“”″′']/g, "");
  const match = dims.match(/(\d+(?:\.\d+)?)\s*[xX×]\s*(\d+(?:\.\d+)?)/);
  if (!match) return "";
  return `${formatMeasure(Number(match[1]))}x${formatMeasure(Number(match[2]))}`;
}

function formatFilmCode(film: string | null | undefined): string {
  const text = (film ?? "").replace(/[\r\n]+/g, " ").replace(/[ \t]+/g, " ").trim();
  if (!text || text === "—" || text === "-" || text === "–") return "";
  return text;
}

function formatMeasure(value: number): string {
  const rounded = Math.round((value + Number.EPSILON) * 1000) / 1000;
  if (Object.is(rounded, -0) || rounded === 0) return "0";
  if (Number.isInteger(rounded)) return String(rounded);
  return String(rounded);
}

function parseMeasure(value: number | string | null | undefined): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

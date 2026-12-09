/**
 * The version of the mumo data inside an MMEAF file
 * (`<mm:mumo_data format_version="…">`).
 *
 * The rule: raise MMEAF_FORMAT_VERSION whenever a file written by the new
 * code would be MISREAD by the previous code, or the reverse — a renamed
 * attribute, a moved section, a changed meaning. Adding an optional element
 * that older code simply ignores does not need a new version.
 *
 * Every raise comes with one entry in UPGRADES that rewrites a file of the
 * old version into the new shape, so the reader itself only ever knows the
 * current format. A file NEWER than this code is refused: opening and
 * re-saving it would silently drop whatever this code does not know about.
 *
 * pymumo mirrors this in pymumo/src/mumo/_parse.py.
 *
 * History
 *   1  everything before versions were checked
 *   2  a grounding act's kind is `type="…"` on mm:act (was `act="…"`)
 */
export const MMEAF_FORMAT_VERSION = 2

type Rec = Record<string, unknown>

/** The file was written by a newer mumo than this one. */
export class NewerFormatError extends Error {
  constructor(readonly fileVersion: number, readonly supported: number, what = 'file') {
    super(`This ${what} was saved by a newer version of mumo (format ${fileVersion}; this version reads up to ${supported}). Update mumo to open it.`)
    this.name = 'NewerFormatError'
  }
}

/** Every element with this tag anywhere under `node` (parsed-XML shape). */
function eachElement(node: unknown, tag: string, visit: (el: Rec) => void): void {
  if (Array.isArray(node)) { for (const item of node) eachElement(item, tag, visit); return }
  if (typeof node !== 'object' || node === null) return
  for (const [key, child] of Object.entries(node)) {
    if (key === tag) for (const el of Array.isArray(child) ? child : [child]) if (typeof el === 'object' && el !== null) visit(el as Rec)
    eachElement(child, tag, visit)
  }
}

/** UPGRADES[n] rewrites parsed mm:mumo_data of version n into version n + 1. */
const UPGRADES: Record<number, (mumoData: Rec) => void> = {
  1: mumoData => {
    eachElement(mumoData, 'mm:act', act => {
      if (!('@_act' in act)) return
      act['@_type'] ??= act['@_act']
      delete act['@_act']
    })
  },
}

/** Bring a parsed mm:mumo_data element up to the current format, in place.
 *  Throws NewerFormatError for a file this code is too old to read. */
export function upgradeMumoData(mumoData: Rec): void {
  const stored = Number(mumoData['@_format_version'] ?? 1)
  const fileVersion = Number.isInteger(stored) && stored >= 1 ? stored : 1
  if (fileVersion > MMEAF_FORMAT_VERSION) throw new NewerFormatError(fileVersion, MMEAF_FORMAT_VERSION)
  for (let version = fileVersion; version < MMEAF_FORMAT_VERSION; version++) UPGRADES[version]?.(mumoData)
}

/** The version of the .mumo archive layout (manifest.json `version`). */
export const MUMO_ARCHIVE_VERSION = 1

/** Throws NewerFormatError for an archive laid out by a newer mumo. */
export function checkArchiveVersion(manifestVersion: unknown): void {
  if (typeof manifestVersion === 'number' && manifestVersion > MUMO_ARCHIVE_VERSION) {
    throw new NewerFormatError(manifestVersion, MUMO_ARCHIVE_VERSION, 'archive')
  }
}

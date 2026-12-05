import type { LocationQuery } from 'vue-router'
import { queryString, samePreview, withKeys } from '@/utils/query'

// What a text file can be read and saved as: the names the server knows them by
// (codecs in backend/internal/textencoding). The server tells what a file seems to
// be in; a person can say otherwise, as old encodings can't be told apart for certain.
export const TEXT_ENCODINGS = [
  { value: 'utf-8', label: 'UTF-8' },
  { value: 'utf-8-bom', label: 'UTF-8 with BOM' },
  { value: 'utf-16le', label: 'UTF-16 LE' },
  { value: 'utf-16le-bom', label: 'UTF-16 LE with BOM' },
  { value: 'utf-16be', label: 'UTF-16 BE' },
  { value: 'utf-16be-bom', label: 'UTF-16 BE with BOM' },
  { value: 'windows-1252', label: 'Western European (Windows 1252)' },
  { value: 'ibm437', label: 'Western European (DOS 437)' },
  { value: 'windows-1250', label: 'Central European (Windows 1250)' },
  { value: 'iso-8859-2', label: 'Central European (ISO 8859-2)' },
  { value: 'ibm852', label: 'Central European (DOS 852)' },
  { value: 'windows-1251', label: 'Cyrillic (Windows 1251)' },
  { value: 'koi8-r', label: 'Cyrillic (KOI8-R)' },
  { value: 'ibm866', label: 'Cyrillic (DOS 866)' },
  { value: 'windows-1257', label: 'Baltic (Windows 1257)' },
  { value: 'windows-1253', label: 'Greek (Windows 1253)' },
  { value: 'windows-1254', label: 'Turkish (Windows 1254)' },
  { value: 'windows-1255', label: 'Hebrew (Windows 1255)' },
  { value: 'windows-1256', label: 'Arabic (Windows 1256)' },
  { value: 'windows-874', label: 'Thai (Windows 874)' },
  { value: 'shift_jis', label: 'Japanese (Shift JIS)' },
  { value: 'euc-jp', label: 'Japanese (EUC-JP)' },
  { value: 'gb18030', label: 'Chinese, simplified (GB 18030)' },
  { value: 'big5', label: 'Chinese, traditional (Big5)' },
  { value: 'euc-kr', label: 'Korean (EUC-KR)' },
]

// Whether the file starts with a byte order mark is seen when it's read, so there is
// nothing to choose; saving it in UTF-16 without one would leave it hard to recognise.
const isForReading = (encoding: string) => !encoding.endsWith('-bom')
const isForSaving = (encoding: string) => !encoding.startsWith('utf-16') || encoding.endsWith('-bom')

// What to offer for reading a file or saving it; with the one it's in now, always.
export function encodingOptions(purpose: 'read' | 'save', current: string) {
  const isOffered = purpose === 'read' ? isForReading : isForSaving
  return TEXT_ENCODINGS.filter(({ value }) => value === current || isOffered(value))
}

export function encodingLabel(encoding: string): string {
  return TEXT_ENCODINGS.find(({ value }) => value === encoding)?.label ?? encoding
}

// "Windows 1252" for "Western European (Windows 1252)".
export function encodingShortLabel(encoding: string): string {
  const label = encodingLabel(encoding)
  return label.match(/\((.+)\)$/)?.[1] ?? label
}

// Whether the server recognises a file saved in this by itself.
export function tellsItself(encoding: string): boolean {
  return encoding === 'utf-8' || encoding.endsWith('-bom')
}

// ── In the URL ───────────────────────────────────────────────────────────────
// What the previewed file is read as, when that was chosen: ?encoding=windows-1250.
const ENCODING_QUERY_KEY = 'encoding'

export function textEncodingFrom(query: LocationQuery): string | undefined {
  const chosen = queryString(query[ENCODING_QUERY_KEY])
  return TEXT_ENCODINGS.find(({ value }) => value === chosen && isForReading(value))?.value
}

export function withTextEncoding(query: LocationQuery, encoding: string | undefined): LocationQuery {
  return withKeys(query, [ENCODING_QUERY_KEY], { [ENCODING_QUERY_KEY]: encoding })
}

// next with what current has chosen, as long as both show the same file the same way.
export function keepTextEncoding(next: LocationQuery, current: LocationQuery): LocationQuery {
  const sameView = samePreview(next, current) && queryString(next.view) === queryString(current.view)
  return withTextEncoding(next, sameView ? textEncodingFrom(current) : undefined)
}

export interface SubtitlePrefs {
  color: string
  bg_opacity: number
  font_size: number
  text_style: string
  font_family: string
}

export interface User {
  id: number
  username: string
  display_name?: string
  root_dir: string
  is_admin: boolean
  subtitle_prefs?: SubtitlePrefs
  storage_limit?: number // bytes root_dir may take; 0: no limit
}

export interface LoginResponse {
  user: User
}

export interface FileEntry {
  name: string
  path: string
  is_dir: boolean
  size: number
  mod_time: string
  created_at?: string
  mime: string
  has_thumb: boolean
  thumb_hash?: string
  content_hash?: string
  can_extract?: boolean
}

// What a folder (or file) takes, from a disk usage scan: disk is the space
// taken on disk, with a file's hard links counted once.
export interface UsageTotals {
  files: number
  dirs: number
  disk: number
}

// An item of the folder shown on the disk usage page. A folder that isn't
// scanned (made since the scan, or a link) carries only its own size.
// hard_links: a file's number of names when it has several (they share its
// space, which the scan's totals count once).
export interface UsageEntry extends FileEntry, UsageTotals {
  link?: boolean
  hard_links?: number
  scanned: boolean
}

export interface UsageListing {
  root: string
  at: string
  scanned_at: string
  unreadable: number
  root_total: UsageTotals
  total: UsageTotals
  entries: UsageEntry[]
}

export interface ArchiveEntry {
  name: string
  size: number
  is_dir: boolean
  encrypted?: boolean // extracting it needs a password (its name can still be read)
}

import type { IconName } from '@/utils/icons'

export interface FileOp {
  key: string
  label: string
  icon: IconName
  danger?: boolean
  visible?: boolean
  disabled?: boolean
  action: () => void
}

export interface RenamePreset {
  id: number
  name: string
  template: string
  created_at: string
}

export interface RenamePreviewItem {
  original_name: string
  new_name: string
  error?: string
}

export type FileCategory =
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'office'
  | 'archive'
  | 'text'
  | 'todo'
  | 'kanban'
  | 'watchlist'
  | 'other'

// A movie, series or anime found by the title lookup (TMDB), for .watchlist files.
export interface TitleMatch {
  id: number
  media: 'tv' | 'movie' // which of TMDB's two catalogues the id belongs to
  title: string
  year: string // '' when not known
  poster: string // address of its cover image; '' when it has none
  backdrop: string // address of a wide picture of it; '' when it has none
  overview: string
}

export interface TitleDetails extends TitleMatch {
  link: string // its page on TMDB
  genres: string[] // by name; "Anime" first for Japanese animation
  episodes: number[] // episodes per season, specials left out; empty for movies
  nextEpisode: { season: number; episode: number; date: string } | null // the next one to air, on that day (YYYY-MM-DD); null when none is announced
  score: number // TMDB's users' score out of 10; 0 when too few gave one
  imdb: string // address of its page on IMDb; '' when not known
  trailer: string // address of its trailer on YouTube; '' when it has none
}

// What the server can't read of something that is to be downloaded as a zip.
export interface ZipCheck {
  readable: boolean // whether there is anything that it can
  unreadable: string[] // the first of them
  unreadable_count: number
}

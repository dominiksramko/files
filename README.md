# Files

A self-hosted file browser with a Vue 3 frontend and Go backend. Browse, preview, and manage your files from any browser.

> This project was built entirely through pair programming with [Claude Code](https://claude.com/claude-code), Anthropic's AI coding assistant — as an experiment in how far you can take a real-world app that way.

## Screenshots

![File browser](screenshots/list.png)

More screenshots in the [`screenshots/`](screenshots/) folder.

## Features

### File Browser
- Navigate directories, sort by name/size/date
- Multi-select with checkbox or keyboard shortcuts
- Create folders and new text files
- Rename, move, copy, delete — single or batch
- Upload files with drag-and-drop or file picker
- Download files or bulk-download as ZIP; it says beforehand if the server can't read some of it
- Real-time file system watching (directory updates without refresh)
- Search within the current directory

### Previews
- **Images** — JPEG, PNG, GIF, WebP, BMP, TIFF, SVG, plus AVIF, HEIC, HEIF, JXL, ICO, PSD, TGA, XCF, HDR, EXR, DDS (converted server-side via ImageMagick)
- **Video** — MP4, M4V, WebM, plus MKV, AVI, MOV, OGV, M2TS, MTS, WMV, ASF, FLV, MPG, MPEG, VOB, 3GP (played via adaptive HLS transcoding) — with subtitle track selection, and screenshot capture at the current timestamp
- **Subtitles** — SRT, VTT, ASS, SSA files next to the video, plus embedded subtitle tracks
- **Audio** — MP3, OGG, OGA, Opus, WebA, WAV, FLAC, AAC, M4A, plus WMA, AIFF, APE, WavPack, MKA, AC3, AMR, CAF (transcoded server-side to AAC)
- **PDF** — inline viewer with fallback for mobile
- **Text / Code** — plain text, Markdown, JSON, XML, HTML, CSS, JS, and about 150 more languages, with line numbers, colours and search (Ctrl+F), also while editing (Ctrl+S saves); files in older encodings (Windows, DOS, UTF-16, …) are recognised, can be read as another one, and are saved in their own or the one you choose. A file with an unknown extension opens as text when it is one
- **Todo lists** — `.todo` files open in a checklist editor
- **Kanban boards** — `.kanban` files open as a drag-and-drop board (see below)
- **Watchlists** — `.watchlist` files track what you're watching, want to watch and have watched (see below)

Text files, todo lists, boards and watchlists can be edited by several people (or devices) at once: open editors pick up changes saved elsewhere within a second, and edits made at the same time are merged: line by line, in a watchlist title by title. On boards, lists and watchlists, if two people change the same item at once, the later save wins for that item. In text files, lines changed on both sides are kept between conflict markers for you to resolve before saving.
- **Office** — DOC, DOCX, XLS, XLSX, PPT, PPTX, ODT, ODS, ODP (rendered via Microsoft Office Online — requires the server to be publicly reachable)
- **Archives** — browse contents of ZIP, TAR, TAR.GZ, TAR.BZ2, TAR.XZ, TAR.ZST, RAR, 7Z without extracting

### Thumbnails
Generated automatically and cached for: JPEG, PNG, GIF, WebP, BMP, TIFF (pure Go), SVG, PDF, video, and all ImageMagick-supported formats above.

Each file gets two from one pass over it: a 320 px square for the file list and grid, and the whole picture within 640 px, shown in the preview while the file itself loads (and as a video's poster).

### Archive Operations
- Extract ZIP, TAR, TAR.GZ, TAR.BZ2, TAR.XZ, TAR.ZST, RAR, 7Z (including password-protected); extracting stops before the disk is full
- Compress selected files to ZIP or 7Z (with optional password)
- File conflict resolution: replace, keep both, or cancel

### Kanban Boards
Each `.kanban` file is one board. Drag cards within and between columns (drop anywhere above or below a column), reorder columns, and open a card to edit its labels, due date (highlighted when due or overdue, green once marked done), Markdown description, attachments and checklist. Click a card's due date to mark it done; right-click a card, or use its ⋯ button, to open, mark done, move, duplicate or delete it. An open card is in the page's address, so a refresh or a link opens it again. Changes auto-save.

Attach files to a card by uploading them (or dropping them on the open card) or by choosing files you already have. Uploads go into a folder next to the board, named after it (`Roadmap.kanban` → `Roadmap files/`), made by the first upload. Click an attachment to open it; Back returns to the card. A card's first attached image is shown as its cover on the board. Removing an attachment, deleting its card or deleting the board leaves the files where they are.

Boards are stored as plain Markdown, so they stay readable and editable in any text editor:

```markdown
## To do
- Design login page #frontend #urgent @2026-11-01
  Needs a dark mode variant.
  @file Roadmap files/mockup.png
  - [x] wireframe
  - [ ] build component

## Doing
- Fix HLS seek bug #backend
- Release notes @2026-10-20 @done

## Done
```

`## ` starts a column and `- ` starts a card. Trailing `#labels` (must start with a letter) and an `@YYYY-MM-DD` due date sit on the card's line, with `@done` once the due date is marked done. Indented lines belong to the card: `- [ ]` / `- [x]` are checklist items, `@file <path>` attaches a file (the path relative to the board's folder, or from your home folder when it starts with `/`), everything else is its description.

### Watchlists
Each `.watchlist` file is a list of things to watch — movies, series, anime, anything. Titles are grouped by state: **Watching**, **Waiting for new episodes**, **Want to watch**, **Completed** and **Dropped**, each on its own tab — along the bottom on a phone, down the side on a wider screen — as a grid of covers from A to Z ("The Wire" under W), the ones you pin first. The button on a cover marks the next episode watched, or a movie seen; anywhere else on it opens the details. A right click (or holding it, on a phone) has the rest: moving it to another tab, pinning, renaming, removing. A title that thereby belongs on another tab stays where it is until you leave the tab. One you completed before its end can be picked up where you stopped. A title counts by season, straight through its episodes, or not at all (a movie); where you are is changed with season and episode steppers, from the ⋯ menu in its details, which also pins a title, removes it, and renames one you typed by hand. A title also has its genres (each tab can be filtered by those its titles have), where you watch it, and notes. Titles you've put aside — waiting for new episodes, or completed — say so when there is more to watch: "New episodes" once they're out, or the day they start ("S3 from Jan 17"), and come first on their tab, which has a dot when there is something to watch. One you're watching and have caught up with says when its next episode airs. Opening a title (it's then in the page's address, so a refresh or a link opens it again) shows a wide picture of it; right under it, its state and where you watch it ("Watching | on Apple TV") and the next step — the next episode watched or, once there is none and for a movie, completed — then where you are and your notes. Changes auto-save.

With a free [TMDB](https://www.themoviedb.org/) API key (`TMDB_API_KEY`), adding a title searches TMDB and fills in its year, genres, episode counts, poster and a wide picture. Those stay TMDB's to keep: whenever you open a title added this way — and, for titles you're watching or have put aside, whenever you open the list — they are brought up to date: a new season's episodes appear, a picture TMDB replaced is replaced, one it removed is dropped. Its details also link to its TMDB page (with the score there), its IMDb page and its trailer. Without a key, titles are typed by hand: you choose how they count and give their episodes per season yourself (or change the season by hand when one ends), and they have no pictures or news. *This product uses the TMDB API but is not endorsed or certified by TMDB.*

Watchlists are stored as plain text, so they stay readable and editable in any text editor:

```markdown
## Watching
- Severance (2022)
  genres: Drama, Mystery
  where: Apple TV+
  progress: S2 E5
  episodes: 9, 10
  pinned: yes
  link: https://www.themoviedb.org/tv/95396
  poster: https://image.tmdb.org/t/p/w342/poster.jpg
  backdrop: https://image.tmdb.org/t/p/w780/wide.jpg
  Rewatching before season 3.

## Want to watch
- Dune: Part Two (2024)
```

`## ` starts a state and `- ` starts a title, with its year in brackets. Indented `key: value` lines are its details: `genres` (names, separated by commas), `where` (the service you watch it on), `progress` (the last episode seen: `S2 E5` for a title counted by season, `E137` for one counted straight through; `S1 E0` / `E0` when none has been seen yet; a title without this line counts nothing — a movie), `episodes` (how many each season has), `pinned` (`yes` to show it before the others), `stopped` (where you were when you completed it before its end), `link` (its page on TMDB, which is how the lookup knows it; any other address is kept, but used for nothing), `poster` (the address of its cover) and `backdrop` (the address of a wide picture, shown across the top of its details). Any other indented line is a note, and so is everything after a blank line, also when it looks like a detail. Titles under a heading that isn't one of the five states are listed under **Want to watch**, with the heading's words in their notes. For a title whose `link` is its TMDB page, `genres`, `episodes`, `poster` and `backdrop` are kept as TMDB has them; for any other title they are only what the file says.

### Disk Usage
Find out what takes the space in a folder: open **Details** on it and choose **Disk usage**. It opens over the file browser (close it with ×, Escape or a click outside, and you're back where you were). The folder is scanned once (with live progress), then shown largest first, each item with a bar for its share, next to a treemap where each item's area matches its size. Click into folders to dig deeper, or open the **Largest files** tab for the biggest files anywhere in the scan. Sizes are the space taken on disk, as `du` measures it: a file with several hard links is counted once. That's often more than the files' size, since each file takes whole disk blocks (4 KB each, usually); **Details** shows both, as **Size** and **On disk**. Select items to delete them for good, or jump to one in the file browser. Symbolic links aren't followed. The scan is kept for 30 minutes after it was last looked at; **Rescan** measures again.

### Advanced Renamer
- Batch rename with a template language (counters, original name, extension, date, etc.)
- Live preview before applying
- Save and manage named presets
- Per-folder template memory

### Watch Progress
Video and audio resume from where you left off, per user.

### Subtitles
- Load external subtitle files alongside video
- Per-user style preferences (font, size, colour, position)

### Multi-user
- New passwords need at least 8 characters (existing ones keep working)
- Password guessing is slowed down: 10 failed logins from one address within 15 minutes block it for the rest of that time; after 10 for one username, it takes one attempt a minute. A browser you have logged in with before is counted by itself, so nobody guessing elsewhere can keep you out. Failed and refused logins are logged with the client address (for fail2ban and the like)
- Server-side login sessions in an HttpOnly cookie; they stay alive while used and end after 7 days unused (30 days at most), on logout, on a password change and when a user is deleted
- Each user has their own root directory (restricts access to their folder)
- Admin panel to create, edit, and delete users
- Storage limit per user (none unless an admin sets one), counted over their root directory: what would go over it (uploads, copies, extracting, compressing) is refused. Nothing is ever deleted, and a user over the limit can still open, move, delete and edit their files
- Per-user display names and passwords

---

## Deployment

### Quick start

1. Copy the example env file and fill in the required values:

```bash
cp .env.example .env
```

```env
# Required — generate with: openssl rand -hex 32
JWT_SECRET=

# Optional — admin account created on first run
# If ADMIN_PASSWORD is left empty, a random password is printed to the logs
ADMIN_USERNAME=admin
ADMIN_PASSWORD=
ADMIN_PATH=
```

2. Mount your files in a `docker-compose.override.yml` next to `docker-compose.yml`. Docker Compose merges it in automatically, and git ignores it, so updating with `git pull` never conflicts with your setup. Start from the example:

```bash
cp docker-compose.override.example.yml docker-compose.override.yml
```

```yaml
services:
  backend:
    volumes:
      - /your/files:/data/users/admin   # the admin's root folder
```

3. Start the container:

```bash
docker compose up -d
```

The app is available at `http://localhost:8080` on that machine.

### Updating

```bash
./deploy.sh
```

It pulls the latest code, builds a new image (the build runs the tests and stops if any fail, leaving the running app alone) and replaces the container. Each image is tagged `files:<commit>` as well as `files:latest`; the script keeps the current one and the one before it, and removes older ones. To go back to the previous version:

```bash
docker image ls files                      # find the previous commit's tag
docker tag files:<previous-commit> files:latest
docker compose up -d --no-build
```

### Versions

Releases are git tags (`v1.2.0`). Settings shows the version the server was built from: `deploy.sh` bakes in `git describe`, so it reads `v1.2.0` for a release, `v1.2.0-3-g849a251` three commits after it, and `dev` for builds not made by `deploy.sh`. The number to raise for a new release:

- **major** — updating needs something done by hand, or can't be undone (a new required setting, a database change an older version can't read)
- **minor** — new features
- **patch** — only fixes

```bash
git tag v1.2.0 && git push origin v1.2.0
```

### Reaching the app

The port is published on `127.0.0.1` only, so nothing outside the machine reaches the app until you choose how:

- **Reverse proxy on the same machine** (Caddy, nginx, … installed on the host): point it at `localhost:8080`. Nothing else to change.
- **Reverse proxy in another container** (e.g. a Caddy container): put both on a shared Docker network and drop the published port — the commented section in `docker-compose.override.example.yml` does this, for a proxy pointed at `files:8080`. Needs Docker Compose 2.24.4 or later.
- **No proxy**: set `BIND_ADDRESS=0.0.0.0` in `.env` to publish the port on the network. Traffic, including passwords, is then unencrypted — only do this on a network you trust.

`PORT` in `.env` changes the published port (default 8080).

### Configuration

| Variable | Default | Description |
|---|---|---|
| `JWT_SECRET` | *(required)* | Signs the short-lived links Office previews use, and what marks a browser as one you have logged in with before. Auto-generated if unset (after a restart, open Office previews then stop working and such browsers aren't recognized). Login sessions don't depend on it. |
| `PORT` | `8080` | Port the server listens on. |
| `DB_PATH` | `/data/files.db` | SQLite database path. |
| `USERS_ROOT` | `/data/users` | Parent directory for all user root folders. |
| `THUMB_CACHE_DIR` | `/data/thumbs` | Thumbnail cache directory. Thumbnails not shown for 30 days are deleted. |
| `HLS_CACHE_DIR` | `/data/hls` | HLS transcoding cache directory. A video's segments are deleted 7 days after it was last played. |
| `HLS_CACHE_MAX_GB` | `20` | Size limit of the HLS cache; beyond it the least recently played videos' segments are deleted first (checked hourly). `0` = no limit. |
| `CONV_CACHE_DIR` | `/data/conv` | Cache of images and audio converted for previewing, kept for 7 days. |
| `CONV_CACHE_MAX_GB` | `2` | Size limit of the conversion cache; the oldest conversions are deleted first. `0` = no limit. |
| `ADMIN_USERNAME` | `admin` | Initial admin username (first run only). |
| `ADMIN_PASSWORD` | *(random)* | Initial admin password (first run only). Printed to logs if unset. |
| `ADMIN_PATH` | `USERS_ROOT/<ADMIN_USERNAME>` | Initial admin root directory (first run only; created if missing). Can be changed later. |
| `TMDB_API_KEY` | *(none)* | Optional. Lets [watchlists](#watchlists) look titles up on TMDB. Free: create an account at themoviedb.org, then Settings → API; either the "API Key" or the "API Read Access Token" works. The key stays on the server. |
| `BIND_ADDRESS` | `127.0.0.1` | Where docker compose publishes the port (see [Reaching the app](#reaching-the-app)). |
| `TRUSTED_PROXIES` | private networks | Comma-separated addresses or ranges of reverse proxies whose `X-Forwarded-For` is believed for the client's address. Defaults to loopback and private networks (`10/8`, `172.16/12`, `192.168/16`, `fc00::/7`), where a proxy normally sits; `none` trusts no proxy. |
| `PUID` / `PGID` | `1000` | User and group the server runs as (never root). Must be able to read and write your mounted folders. On startup the app's own data (database, caches) is handed to them; mounted folders are never changed. |

---

## Development

**Docker dev stack** (recommended: only Docker needed, every CLI tool the backend uses is included):
```bash
./dev.sh
```
It starts (or rebuilds) the stack in the background and follows its logs; Ctrl-C stops following, `./dev.sh down` stops the stack. Open `http://localhost:5173` and log in with `admin` / `admin`. The admin's root folder is your host `$HOME`, which is mounted read-write at the same path, so file operations in the dev app act on your real files. Ports are bound to localhost only; to open the dev app from another device, change the admin's password in its Settings, set `DEV_BIND_ADDRESS` in `.env` to the address this machine has in the network you share (best a VPN's, such as ZeroTier or Tailscale: nothing encrypts the traffic otherwise) and run `./dev.sh` again. Both `backend/` and `frontend/` are bind-mounted: the Go server rebuilds and restarts on save (via [air](https://github.com/air-verse/air)), and Vite hot-reloads the frontend. Dev data (DB, caches, user folders) lives in `backend/data/`.

Run commands inside the containers (the stack must be running):
```bash
./dev.sh test                    # backend and frontend tests, and the frontend type check
./dev.sh lint                    # go vet + the frontend linters
./dev.sh migrate add_something   # a new database migration
./dev.sh sh backend              # a shell in a container
./dev.sh logs frontend           # one service's logs
./dev.sh exec frontend npm install some-package   # anything else goes to docker compose
```
The containers run with your user and group ids, so files they create stay yours (`DEV_UID` / `DEV_GID` override them).

**Without Docker**, you need Go 1.25+, Node 24 (see `frontend/.nvmrc`), and for full functionality `ffmpeg`, `7z`, `unrar`, ImageMagick, `rsvg-convert` and `pdftoppm` on your `PATH`.

**Backend** (Go + Gin + SQLite):
```bash
cd backend && go run ./cmd/server
```

**Frontend** (Vue 3 + Vite):
```bash
cd frontend && npm install && npm run dev
```

Vite proxies `/api` to `http://localhost:8080`, so both servers need to be running.

**Docker** (full production build):
```bash
docker compose up --build
```

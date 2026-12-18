# Biwang · Your Little Home Helper

**"Where did I put it?" — just search and you'll know.**

v0.2 · [MIT License](LICENSE) · [简体中文](README.md)

<p align="center">
  <img src="screenshots/01-home.png" width="23%" alt="Home" />
  <img src="screenshots/03-search.png" width="23%" alt="Search" />
  <img src="screenshots/04-detail.png" width="23%" alt="Item detail" />
  <img src="screenshots/08-graph.png" width="23%" alt="Relationship graph" />
</p>

**Biwang (必忘)** is a small, self-hosted **home inventory & item locator** for your family: where the spare keys live, which drawer the charging cables are in, where the winter quilt went. Note it once — search for it whenever you need it.

It runs on your own NAS or home computer. **Your data stays at home**: no sign-up, no cloud, no telemetry. The UI is mobile-first and can be added to your home screen to feel just like an app.

- 🐳 Single Docker container, **zero third-party dependencies** (Node 24 built-in SQLite)
- 📱 Mobile-first PWA, add it to your home screen
- 👨‍👩‍👧 Each family member logs in with a 4–6 digit passcode; the admin assigns permissions
- 💾 All data = one SQLite file + one photos folder. Backup = copy the `data/` folder
- 🖥️ Tested on UGREEN NAS (UGOS Pro); works on ARM64 (DH4300 Plus) and x86

> Its name 必忘 literally means "sure to forget" — but it remembers for you.

---

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Install & Deploy](#install--deploy)
  - [Option 1: Docker Compose (anywhere)](#option-1-docker-compose-anywhere)
  - [Option 2: UGREEN NAS (UGOS Pro)](#option-2-ugreen-nas-ugos-pro)
  - [Option 3: Without Docker](#option-3-without-docker)
- [Usage Guide](#usage-guide)
- [Environment Variables](#environment-variables)
- [Data, Backup & Upgrade](#data-backup--upgrade)
- [FAQ](#faq)
- [Security Notes](#security-notes)
- [Technical Details (for developers)](#technical-details-for-developers)
- [Contributing & License](#contributing--license)

---

## Features

- **Add an item** in three steps: photo (optional) → name → location. Brand, model, price, tags and notes live in a collapsible "More info" section; you can also save an item without a location first.
- **Find things**: search by name, brand, model, tag or location. You can also browse by **location** or **tag**.
- **Locations**: two levels — **room → cabinet / drawer / box**. A Finder-style split view lets you drill down; locations can have photos and notes.
- **Use & return**: tap **Use** when you take something out; it shows up in a "In use" list on the home screen. Tap **Put back** to return it to its original spot or somewhere else.
- **One-tap confirm**: tap **Still here** to confirm an item is where it belongs, or **Somewhere else** to move it.
- **Family members**: the admin adds family members, each with their own 4–6 digit passcode and hint, and can grant permissions for editing items and managing locations.
- **Tags & links**: tag items freely; link related items to each other.
- **Relationship graph**: two views — links between items, and what lives in each room / cabinet.
- **Stats**: item count, total price, by-room distribution, long-unconfirmed items, recent activity.
- **Trash**: deleted items go to the trash and can be restored; the admin can delete permanently.
- **Export backup**: admins download a ZIP with a database snapshot, JSON tables and all photos.

## Screenshots

| Home | Add item | Search |
|:---:|:---:|:---:|
| <img src="screenshots/01-home.png" width="220" alt="Home" /> | <img src="screenshots/02-add.png" width="220" alt="Add item" /> | <img src="screenshots/03-search.png" width="220" alt="Search" /> |

| Item detail | Locations | Pick a location |
|:---:|:---:|:---:|
| <img src="screenshots/04-detail.png" width="220" alt="Item detail" /> | <img src="screenshots/07-locations.png" width="220" alt="Locations" /> | <img src="screenshots/11-location-picker.png" width="220" alt="Location picker" /> |

| Graph · storage view | Stats | Create your home |
|:---:|:---:|:---:|
| <img src="screenshots/08-graph.png" width="220" alt="Storage graph" /> | <img src="screenshots/06-stats.png" width="220" alt="Stats" /> | <img src="screenshots/13-setup.png" width="220" alt="Create your home" /> |

More screenshots are in the `screenshots/` folder.

---

## Install & Deploy

### What you need

- An **always-on** device: a NAS, an old home computer, or a mini PC
- **Docker** (recommended) or **Node.js ≥ 22.5** (if you skip Docker)
- Your phone / computer on the **same Wi‑Fi or LAN** as the device

### Option 1: Docker Compose (anywhere)

Works on a NAS, a computer or a server.

1. Get the code: `git clone https://github.com/questionjie-max/home-inventory-app.git` (or **Code → Download ZIP** on GitHub)
2. Make sure `docker-compose.yml` and `server.js` are in the same folder
3. Start it:

   ```bash
   docker compose up -d
   ```
4. Open **http://localhost:18765** in your browser

> `docker-compose.yml` pulls the Node image from `docker.1ms.run/library/node:24-alpine` (a mirror reachable from mainland China) and runs `node server.js` directly — **no image build needed**. This also avoids 403 errors from some NAS default registry mirrors.
> If Docker Hub is reachable from your network, change `image` to `node:24-alpine`. You can also replace the `image:` line with `build: .` to build the `Dockerfile` in this repo.

Data is stored in `data/` next to the compose file (`app.db` + `photos/`). Copy that folder to back it up.

### Option 2: UGREEN NAS (UGOS Pro)

These steps were verified on a UGREEN DH4300 Plus running UGOS Pro.

1. Upload the `home-inventory-app` folder to a shared folder on the NAS, e.g. `Shared / Apps / Biwang / home-inventory-app`
2. On the UGREEN desktop open **Docker → Projects → Create** (or import a project)
3. Name the project `home-inventory` and paste the whole contents of `docker-compose.yml`
4. Make sure the compose file path points to the folder from step 1 (both `./` and `./data` are relative to it)
5. Click **Deploy / Redeploy**. The first run pulls `node:24-alpine` (~1 minute, no build)
6. When the status is **Running**, open **Logs** — you should see:

   ```
   [boot] 必忘 listening on http://0.0.0.0:18765  data=/data
   ```
7. Find the NAS LAN IP in **Control Panel → Network → Network Connection → LAN1** (e.g. `192.168.1.100`)
8. On your phone / computer (same Wi‑Fi), open **http://NAS_IP:18765**

Tips:

- ✅ `restart: unless-stopped` is set: the container starts automatically when the NAS boots. No need to keep a computer or the UGREEN app open
- ✅ Bind a static DHCP lease for the NAS MAC in your router so the address never changes; port `18765` is fixed
- ✅ If deployment fails (especially `403 Forbidden` / `docker.nju.edu.cn`), see the [FAQ](#faq)

### Option 3: Without Docker

Requires Node.js ≥ 22.5 (uses built-in `node:sqlite`):

```bash
node server.js                     # http://localhost:18765, data in ./data
SEED_DEMO=1 node server.js         # seed demo data when the DB is empty
APP_PASSWORD=xxxx node server.js   # gate for the first-time setup (not a login password)
```

### See demo data first

Set `SEED_DEMO=0` → `SEED_DEMO=1` in the compose file and redeploy. On first start with an empty database it seeds demo data (8 items, 10 locations, tags, links, location photos). Open the page and create your home to see it.

> For real use, set `SEED_DEMO` back to `0`, or delete `data/` and redeploy for a clean home.

### Add to home screen

- **iPhone**: open in Safari → **Share** → **Add to Home Screen**
- **Android**: open in Chrome → menu → **Install app / Add to Home Screen**

---

## Usage Guide

### 1. First run: create your home

<img src="screenshots/13-setup.png" width="260" align="right" alt="Create your home" />

On first open you'll see **Create your home**:

1. **Home / storage name**: e.g. "My Home"
2. **Admin name**: e.g. "Dad" / "Mom"
3. **Admin passcode**: 4–6 digits
4. **Passcode hint** (optional): shown on the login screen if you forget

Tap **Create my home** and you become the admin. Family members then pick their name on the **Who's using?** screen and enter their own passcode.

> If `APP_PASSWORD` is set, you'll be asked for it first — it is only a gate for creating the home when no members exist yet.

<br clear="all" />

### 2. Add an item

<img src="screenshots/02-add.png" width="260" align="right" alt="Add item" />

Tap **Add item** on the home screen:

1. **Take / pick a photo** (optional)
2. **What is it?** — enter a name, e.g. "Spare keys"
3. **Where?** — pick a location (room → cabinet / drawer, or create one); you can also leave it unset and choose later
4. Expand **More info** for brand, model, price, tags, notes
5. Tap **Saved**

<br clear="all" />

### 3. Find things

<img src="screenshots/03-search.png" width="260" align="right" alt="Search" />

Type a name, brand, model, tag or location in the home search box — results appear right below.

You can also browse without searching:

- **Locations**: drill down room → cabinet / drawer
- **Tags**: filter by tag

Tap the × on the filter chip to return to the home screen.

<br clear="all" />

### 4. Confirm, take out, put back

<img src="screenshots/04-detail.png" width="260" align="right" alt="Item detail" />

Open an item — the first screen offers:

- **Still here**: confirm the item hasn't moved (records the time)
- **Use**: mark the item as "In use"; it shows up on the home screen
- **Somewhere else**: move it to a new location
- If the item has no location yet, you'll see **Pick a spot for it**

<br clear="all" />

<img src="screenshots/12-home-in-use.png" width="260" align="right" alt="In use list" />

Once something is taken out, an **In use N** list appears under the two big home buttons, each row with a **Put back** button:

- **Put back** → original spot, or somewhere else
- Tap the item name → details

<br clear="all" />

### 5. Storage locations

<img src="screenshots/07-locations.png" width="260" align="right" alt="Locations" />

Locations have two levels: **room → cabinet / drawer / box**.

- The left column lists rooms; pick one to see its cabinets / drawers and "Whole room" on the right
- **＋ Add cabinet / drawer** on the right, **＋ New room** at the bottom left
- Tap the pencil to rename, add a note or change a photo
- Tap a location to list everything stored there

<br clear="all" />

### 6. Tags

<img src="screenshots/05-tags.png" width="260" align="right" alt="Tags" />

Pick or create tags while adding an item. The Tags tab lists all tags with counts; tapping a tag filters items, and the trash icon removes the tag (it only unlinks items, never deletes them).

<br clear="all" />

### 7. Relationship graph

<img src="screenshots/08-graph.png" width="260" align="right" alt="Graph" />

**More → Relationship graph** has two switchable views:

- **Item links**: item-to-item links (created with "Link an item" on an item's detail page)
- **Storage**: what lives in each room / cabinet

Drag to rearrange, zoom in/out, tap an item for details or a room / cabinet to filter.

<br clear="all" />

### 8. Stats

<img src="screenshots/06-stats.png" width="260" align="right" alt="Stats" />

The Stats tab gives an overview: item, location and tag counts, items in use, items without a location, total price of priced items, distribution by room, long-unconfirmed items (180 days by default) and recent activity with the member who did it.

<br clear="all" />

### 9. Family members

<img src="screenshots/14-members.png" width="260" align="right" alt="Members" />

The admin adds family in **More → Family members**: name, 4–6 digit passcode, hint and permissions:

- **Edit item info**: edit/delete/restore items, manage tags and links
- **Manage locations**: create / edit / delete rooms and cabinets
- Every member can view, search, add, confirm, use, move and put back items

Tap the avatar (top right) to switch member or log out.

<br clear="all" />

### 10. Trash & export backup

<img src="screenshots/09-more.png" width="260" align="right" alt="More" />

- **Trash**: deleted items go here and can be restored; the admin can delete them permanently (including photos)
- **Export backup (ZIP)** (admin only): downloads the `app.db` snapshot, JSON for every table, and all photos

<br clear="all" />

### A small tip

Only record things that are **easy to forget**: cables, tools, documents, spare keys, seasonal stuff, manuals. Don't bother with things you put back every day — data entry shouldn't become a chore.

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `18765` | Port the server listens on |
| `DATA_DIR` | `./data` (Docker: `/data`) | Data folder: `app.db` and `photos/` |
| `SEED_DEMO` | `0` | `1` seeds demo data when the database is empty (visible after creating your home) |
| `APP_PASSWORD` | empty | **First-time setup gate**: only checked while no members exist; not used for daily login |
| `RUN_AS` | empty | When set to `node`, the container starts as root, chowns `DATA_DIR` to that user and drops privileges (set in `Dockerfile`; not set in the current compose, which runs as root for NAS mount compatibility) |

---

## Data, Backup & Upgrade

All data lives in `data/` inside the project folder (or the mounted volume):

```
data/
  app.db      # SQLite: locations / items / tags / links / events / members / sessions
  photos/     # item and location photos
```

### Backup

1. **Copy the folder**: copy `data/` to your computer, an external drive or cloud storage. Restore by copying it back and restarting the container.
2. **In-app export** (admin only): **More → Export backup (ZIP)** — database snapshot, JSON tables and all photos.
   > ⚠️ `app.db` in the ZIP contains passcode hashes and login sessions. Keep it somewhere you trust; don't post it publicly.
3. **NAS backup / snapshots**: add `data/` to your NAS's own backup or snapshot tasks.

### Upgrade

1. Pull the new code (`git pull`) or overwrite the source files
2. Click **Redeploy** in the Docker project
3. Data is preserved: the database is migrated automatically on boot (idempotent `ALTER TABLE` / `CREATE TABLE IF NOT EXISTS`); existing locations, items and photos stay intact

---

## FAQ

**Q: Deployment fails with `failed to solve: node:24-alpine … https://docker.nju.edu.cn/… 403 Forbidden`.**

A: The NAS's default Docker registry mirror (`docker.nju.edu.cn`) returns 403. This repo's `docker-compose.yml` already pulls `docker.1ms.run/library/node:24-alpine` and runs `node server.js` directly — **no build on the NAS**. Redeploy with the repo compose. If that mirror is unreachable too, try another mirror such as `docker.m.daocloud.io/library/node:24-alpine`.

**Q: The page won't load / spins forever.**

A: Check: ① phone and NAS on the same Wi‑Fi / LAN; ② the IP is the NAS's current IP (NAS Control Panel → Network → Network Connection); ③ the port is `18765`; ④ the Docker project status is Running; ⑤ the NAS / router firewall isn't blocking the port.

**Q: Will the `192.168.x.x:18765` address change?**

A: Port `18765` never changes. The IP comes from the router's DHCP and may change after a router reboot or when a lease expires. Bind a static DHCP lease for the NAS MAC in your router to keep it fixed. If it ever changes, check the NAS IP again — your data is unaffected.

**Q: Can I use it away from home?**

A: By default it's LAN-only (safer, nothing exposed to the internet). To use it outside, install **Tailscale** on the NAS and your phone (same account) and open `http://NAS_Tailscale_IP:18765`. **Don't** port-forward 18765 to the internet — the 4–6 digit passcodes are a family door lock, not an internet-grade account system.

**Q: I forgot the passcode.**

A: The admin can reset other members' passcodes in **More → Family members**. If the admin forgets: stop the container, delete `data/app.db` and redeploy — you'll get "Create your home" again (data is lost, so keep regular backups).

**Q: Port 18765 is already in use.**

A: Change `ports` in the compose file to `"18766:18765"` (host port first), redeploy and open `http://NAS_IP:18766`.

**Q: Do I need to keep my computer or the UGREEN app running?**

A: No. The container runs on the NAS with `restart: unless-stopped`, so it starts with the NAS. Opening the web page doesn't need the UGREEN app.

**Q: How do I add it to my phone's home screen?**

A: iPhone: Safari → Share → Add to Home Screen. Android: Chrome → menu → Install app / Add to Home Screen. It opens full-screen like a native app.

**Q: Where are photos stored? Are they compressed?**

A: In `data/photos/`. Before upload the browser compresses photos to JPEG with a 1280px longest edge — typically tens to a couple hundred KB each.

**Q: Can several people use it?**

A: Yes. Each family member logs in with their own passcode. Everyone can view, search, add, confirm, use, move and put back items; editing items and managing locations can be granted per member.

**Q: Is the database large? How's the performance?**

A: It's a single SQLite file, very light — the container idles at around 12 MB RAM. The graph view automatically degrades gracefully beyond 300 items.

**Q: How do I switch back to building from the Dockerfile?**

A: Replace the `image: docker.1ms.run/library/node:24-alpine` line with `build: .` and remove `working_dir`, `command` and the `- ./:/app` volume mount (the repo's `Dockerfile` builds and runs as the `node` user). Your Docker must be able to pull `node:24-alpine`.

---

## Security Notes

- Designed for **home LAN use**. Do not expose port `18765` directly to the internet; use Tailscale or similar for remote access.
- Member passcodes are 4–6 digits + a hint: a **family door lock**, not an internet account system. Passcodes are stored as salted `scrypt` hashes; session tokens are stored as sha256 in the DB; the cookie is `HttpOnly` + `SameSite=Lax`.
- Every member can view, search, add, use, move and put back; only "edit item info / manage locations" are permissions. Member management, export and permanent deletion are admin-only.
- Five failed logins lock the member + IP for 30 seconds. Disabling a member or resetting a passcode invalidates their sessions immediately.
- **No telemetry, no ads, no outbound calls**: no AI / cloud services, no CDN resources, icons are inlined.
- Exported backup ZIPs contain passcode hashes, sessions and all photos — keep them private.

---

## Technical Details (for developers)

- **Architecture**: a single-file Node HTTP server (`server.js`, built-in `node:http` + `node:sqlite` + `node:crypto`) plus a vanilla HTML / CSS / JS front-end in `public/` (`index.html`, `app.js`, `graph.js`). No build step, no npm dependencies, no CDN.
- **Requires**: Node.js ≥ 22.5 (built-in `node:sqlite`; Node 22 prints an ExperimentalWarning).
- **Database**: single SQLite file `data/app.db`, auto-migrated on boot (`CREATE TABLE IF NOT EXISTS` and idempotent `ALTER TABLE`).
- **Photos**: compressed in the browser via canvas (1280px longest edge, JPEG) → uploaded as a data URL → saved to `data/photos/`.
- **API**: full reference and examples in [docs/API.md](docs/API.md).
- **Directory layout**:

  ```
  server.js                # HTTP server + SQLite data layer + API
  public/                  # single-page front-end (index.html / app.js / graph.js / icons)
  Dockerfile               # alternative: build an image from node:24-alpine
  docker-compose.yml       # one-command deployment (runs node:24-alpine image directly)
  screenshots/             # UI screenshots
  docs/API.md              # API reference
  docs/LEDGER.md           # development ledger (implementation notes, verification)
  docs/REPORT.md           # development report (design decisions & reviews)
  THIRD_PARTY_NOTICES.md   # third-party notices (Lucide icons, ISC)
  ```

- See the [Chinese README](README.md) for the full-length guides, and [docs/REPORT.md](docs/REPORT.md) / [docs/LEDGER.md](docs/LEDGER.md) for implementation details (in Chinese).

---

## Contributing & License

- Issues and PRs are welcome; there's no guaranteed response time. Please be kind.
- Licensed under the [MIT License](LICENSE).
- UI icons by [Lucide](https://lucide.dev/) (ISC License) — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

If this little tool helps you, a ⭐ is the best encouragement.

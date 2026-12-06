# Zorin Card Window Switcher

**Author:** MD_ANV

A GNOME Shell (46+) extension that replaces the default **Alt+Tab** window
switcher with a fanned hand of **playing cards**.

## What it does

Hold **Alt** and tap **Tab**: instead of the usual icon grid, every open window
appears as a playing card dealt into a gentle arc across the middle of the
screen, like a hand of cards on a table. Cards are portrait-shaped (220x310) by
default, but the card silhouette is fully configurable - rounded, square,
circle, oval, portrait, landscape, star or outline (see
[Customization](#customization)).

- **Live thumbnails** - each card is a real, continuously updated preview of
  the window it stands for. Move or resize a window and its card updates live.
- **Crowned app icon** - the owning application's icon is perched over the top
  edge of every card (three-quarters above the border) so it always reads
  clearly against any theme.
- **Deal-in animation** - the deck starts stacked at the exact centre of the
  screen at a single card's width, then smoothly fans out into the arc with an
  ease-out curve.
- **The focused card leads** - the selected card lifts, scales up and rises to
  the front of the hand, just like pulling the top card from a deck.
- **Theme-aware** - cards reuse the native `switcher-list` / `item-box` styling,
  so the panel, border, shadow, corner radius and the selected highlight all
  follow your active Zorin / GNOME theme, light or dark, automatically.
- **Keyboard + mouse** - cycle with Tab / arrow keys, hover or click with the
  mouse; confirm by releasing Alt or clicking a card.

## Requirements

- GNOME Shell **46** (developed and tested on **Zorin OS 18**, GNOME 46).
- Works on both **X11** and **Wayland**.

## Install

### Option A - Debian package (recommended on Zorin / Ubuntu)

```bash
sudo dpkg -i zorin-card-window-switcher_1.0.0_all.deb
# fix any missing deps if asked:
sudo apt-get -f install
# enable for your user, then log out and back in:
gnome-extensions enable card-switcher@local
```

### Option B - Extension zip

```bash
gnome-extensions install card-switcher@local.shell-extension.zip
# log out and back in, then:
gnome-extensions enable card-switcher@local
```

(or double-click the `.zip` in the *Extensions* / *Extension Manager* app.)

### Option C - From source

```bash
cp -r card-switcher@local ~/.local/share/gnome-shell/extensions/
gnome-extensions enable card-switcher@local
```

The folder name **must** match the UUID (`card-switcher@local`).

## Usage

| Input | Action |
|-------|--------|
| `Alt+Tab` / `Super+Tab` | Open the card fan (previous window preselected) |
| `Tab` / `Right` | Cycle forward through the hand |
| `Shift+Tab` / `Left` | Cycle backward |
| Release `Alt` / `Enter` / `Space` | Focus the selected window and close |
| `Escape` | Cancel without switching |
| Hover a card | Select it and pop it forward |
| Click a card | Focus that window and close |
| Click empty space | Dismiss without switching |

## Customization

Open the preferences window to tune the look of the cards:

```bash
gnome-extensions prefs card-switcher@local
```

(or click the gear next to *Zorin Card Window Switcher* in the Extensions app).

| Setting | Values | Default | Effect |
|---------|--------|---------|--------|
| **Card shape** | `rounded`, `square`, `circle`, `oval`, `portrait`, `landscape`, `star`, `outline` | `rounded` | Overall silhouette of each card. `portrait`/`landscape` also change the card aspect ratio so previews fit better; `star` clips a star frame around the preview; `outline` shapes only the outer border while keeping the inner content square. |
| **Border width** | integer px (`0` disables) | `1` | Thickness of the custom card border. |
| **Border style** | `single`, `double` | `single` | A single line, or a double (inner + outer) line. |
| **Border color** | any CSS color | `rgba(136, 166, 181, 0.10)` | Outer border colour. |
| **Inner border color** | any CSS color | `rgba(255, 255, 255, 0.08)` | Inner line colour (used by `double`). |
| **Corner radius** | integer px | `14` | Corner rounding for rounded shapes. |
| **Label font family** | CSS font-family | `Cantarell, Sans-Serif` | Font of the `AppName - Title` pill. |
| **Label font size** | integer px | `13` | Pill text size. |
| **Label font weight** | `normal`, `bold`, `500`, `600`, ... | `normal` | Pill text weight. |
| **Label text color** | any CSS color | `#ffffff` | Pill text colour. |
| **Selected highlight color** | any CSS color | `rgba(255, 255, 255, 0.12)` | Background of the lifted/selected card face. |
| **Selected border color** | any CSS color | `rgba(255, 255, 255, 0.3)` | Border of the selected card face. |

Changes apply instantly (no restart needed) — the extension regenerates its
card metrics and theme stylesheet on every settings change.

## Reloading after an update

- **X11 (no logout):** run the bundled helper. It sends `SIGTERM` to the
  `gnome-shell` process; systemd (`Restart=always`) relaunches it with a fresh
  module cache while keeping your session and windows alive:

  ```bash
  ./restart-shell.sh
  ```

  (The built-in `Alt+F2` -> `r` does **not** re-exec on GNOME 46.)
- **Wayland:** log out and back in (Wayland cannot restart the shell in place).

## How it works

1. **Keybinding interception** - `Main.wm.setCustomKeybindingHandler` hooks the
   `switch-windows` / `switch-applications` actions and is restored on disable.
   Windows come from `global.display.get_tab_list(Meta.TabList.NORMAL, null)`.
2. **Card UI** - a plain `St.Widget` overlay holds shape-sized cards (portrait
   220x310 by default). Each card clones the live window **actor**
   (`Clutter.Clone`) as its thumbnail; the app icon is drawn on top.
3. **Fan layout** - parabolic drop (`|offset| * 9 px`) plus rotation
   (`offset * 5.5 deg`) around a bottom-centre pivot, vertically centred on the
   monitor. Overlap is clamped so 8+ windows still fit on screen.
4. **Deal-in animation** - a `GLib` timeout loop interpolates each card from a
   stacked deck at screen centre to its arc slot with an ease-out-cubic curve.
5. **Input** - a modal grab (`Main.pushModal`) drives both keyboard and mouse.

### Notes on GNOME 46 specifics

- `Meta.WindowActor.get_texture()` returns a `Meta.ShapedTexture` (a
  `Clutter.Content`), **not** a `ClutterActor`, so it cannot be a `Clutter.Clone`
  source. The extension clones the `WindowActor` itself, which stays live.
- Namespace GI imports expose no members on this GJS build, so every GI module
  is imported via its default export.

## Building the release artifacts

```bash
./build-package.sh
```

This produces, in `dist/`:

| Artifact | Purpose |
|----------|---------|
| `card-switcher@local.shell-extension.zip` | Upload to extensions.gnome.org / install via the Extensions app |
| `zorin-card-window-switcher_1.0.0_all.deb` | Installable Debian package (Zorin / Ubuntu / App Center / apt repo) |
| `card-switcher-1.0.0.tar.gz` | Source tarball |

## Publishing to a store

- **extensions.gnome.org (the GNOME extension marketplace):** first change the
  UUID in `metadata.json` to a domain you control, e.g.
  `card-switcher@mdanv.dev` (the site rejects generic `@local` UUIDs), rebuild,
  then upload `dist/*.shell-extension.zip` at
  <https://extensions.gnome.org/upload/>.
- **Zorin / Ubuntu App Center or apt repository:** host the `.deb` in an apt
  repo (e.g. with `reprepro` or `aptly`) or a PPA, or distribute the `.deb`
  directly. The package installs to
  `/usr/share/gnome-shell/extensions/card-switcher@local/`.

## Files

| File | Purpose |
|------|---------|
| `metadata.json` | Extension manifest (UUID `card-switcher@local`) |
| `extension.js` | Window capture, fan-layout engine, animation, input handlers |
| `stylesheet.css` | Card shape, shadows, typography, selected states |
| `prefs.js` | Preferences window (`ExtensionPreferences` / `fillPreferencesWindow`) |
| `schemas/` | GSettings schema (`org.gnome.shell.extensions.card-switcher`) |
| `README.md` | This document |
| `LICENSE` | MIT license |
| `restart-shell.sh` | Restart GNOME Shell in place (X11, no logout) |
| `build-package.sh` | Build the zip, `.deb` and source tarball into `dist/` |

## Troubleshooting

- **Nothing happens on Alt+Tab:** another switcher (e.g. Zorin's
  `zorin-spatial-window-switcher`) may own the keybinding. Disable it:
  `gnome-extensions disable zorin-spatial-window-switcher@zorinos.com`.
- **Logs:** `journalctl -f -o cat /usr/bin/gnome-shell` (set `DEBUG = true` at the
  top of `extension.js` for verbose tracing).
- **Extension not listed:** log out and back in so the shell rescans extensions.

## Disclaimer

This software is provided **"as is"**, without warranty of any kind, express or
implied, including but not limited to the warranties of merchantability, fitness
for a particular purpose and non-infringement. **The developer (MD_ANV) is not
responsible for any error, bug, malfunction, crash, data loss or damage** of any
kind arising from the use, misuse, or inability to use this extension. You
install and use it entirely at your own risk; please test it on your system
before relying on it for daily work.

## License

MIT License - see [`LICENSE`](LICENSE).
Copyright (c) 2026 MD_ANV.

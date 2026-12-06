# Zorin Ext Window Switcher MD

Fanned playing-card Alt+Tab window switcher for GNOME Shell (Zorin OS 18 / GNOME 46+).

![Switcher preview](assets/screenshots/screenshot-1.png)

## Overview

Zorin Ext Window Switcher MD replaces the default Alt+Tab switcher with a fanned hand of playing cards. Each card is a live preview of an open window with its app icon crowned above it. The deck deals itself out into a smooth arc, the selected window lifts and grows to the front, and the whole overlay follows your active Zorin or GNOME theme.

## Features

- Live, continuously updated window thumbnails on every card
- Crowned app icons perched over the top edge of each card
- Deal-in animation that fans the deck out from the centre of the screen
- Selected card lifts, scales up and rises to the front of the hand
- Theme-aware styling (panel, border, shadow, corner radius, highlight)
- Configurable card shape: rounded, square, circle, oval, portrait, landscape, star, outline
- Configurable border width, border style (single / double), border colours and radius
- Keyboard and mouse control (Tab / arrow keys / hover / click)
- Preferences dialog with live updates

## Screenshots

- assets/screenshots/screenshot-1.png - rounded portrait cards
- assets/screenshots/screenshot-2.png - oval cards
- assets/screenshots/screenshot-3.png - landscape cards

## Install

### Flatpak (Flathub)

    flatpak install flathub com.mdanv.zorinextwindowswitcher
    flatpak run com.mdanv.zorinextwindowswitcher

Note: this project is a GNOME Shell extension. A shell extension executes inside GNOME Shell and cannot be injected into the host session from a sandboxed Flatpak application. The Flatpak bundles the extension files and a launcher; to actually activate the switcher, install the extension into GNOME Shell (see From source below) and enable it in the Extensions app. Use Alt+Tab afterwards.

### From source

    git clone https://github.com/mdanv09/card-switcher.git
    cd card-switcher
    ./build-package.sh
    gnome-extensions install --force dist/card-switcher@local.shell-extension.zip
    gnome-extensions enable card-switcher@local

Log out and back in (on Wayland) or restart GNOME Shell (on X11) after installing, then enable the extension. Requires GNOME Shell 46+ and glib-compile-schemas (package libglib2.0-bin on Debian/Ubuntu, or glib on other distributions).

## License

MIT. See the LICENSE file.

## Author

MD_ANV

## Disclaimer

DISCLAIMER: THIS SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED. THE DEVELOPER IS NOT RESPONSIBLE FOR ANY MALFUNCTION, DATA LOSS, OR DAMAGE CAUSED BY THE USE OF THIS SOFTWARE. USE AT YOUR OWN RISK.

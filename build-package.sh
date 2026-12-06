#!/usr/bin/env bash
# Build release artifacts for Zorin Card Window Switcher.
# Author: MD_ANV
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/card-switcher@local"
DIST="$HERE/dist"
BUILD="$HERE/.build"

UUID="card-switcher@local"
PKG="zorin-card-window-switcher"
VERSION="1.0.0"
MAINTAINER="MD_ANV <md_anv@localhost>"
HOMEPAGE="https://github.com/mdanv09/card-switcher"

if [ ! -f "$SRC/metadata.json" ]; then
    echo "error: $SRC/metadata.json not found" >&2
    exit 1
fi

# Always refresh the compiled GSettings schema so the packaged artifacts carry
# the current key set (gnome-extensions pack only ships the .gschema.xml, so we
# compile it here and bundle schemas/gschemas.compiled ourselves).
if command -v glib-compile-schemas >/dev/null 2>&1 && [ -d "$SRC/schemas" ]; then
    glib-compile-schemas "$SRC/schemas/" && echo "[schema] compiled schemas/gschemas.compiled"
fi

rm -rf "$DIST" "$BUILD"
mkdir -p "$DIST" "$BUILD"

# ---------------------------------------------------------------
# 1. GNOME Shell extension zip (extensions.gnome.org / Extensions app)
# ---------------------------------------------------------------
# Prefer the official packer, but it flattens/omits schemas/gschemas.compiled,
# which a zip install needs. So build the zip directly to guarantee schemas/
# (both the .gschema.xml and the compiled schema) lands at the right path.
rm -f "$DIST/$UUID.shell-extension.zip"
( cd "$SRC" && zip -qr "$DIST/$UUID.shell-extension.zip" \
    metadata.json extension.js stylesheet.css README.md LICENSE prefs.js schemas )
echo "[zip]  $DIST/$UUID.shell-extension.zip"

# ---------------------------------------------------------------
# 2. Debian package (.deb)
# ---------------------------------------------------------------
ROOT="$BUILD/deb"
EXTDIR="$ROOT/usr/share/gnome-shell/extensions/$UUID"
SCHEMADIR="$ROOT/usr/share/glib-2.0/schemas"
mkdir -p "$EXTDIR" "$SCHEMADIR" "$ROOT/DEBIAN"

install -m644 "$SRC/metadata.json"   "$EXTDIR/metadata.json"
install -m644 "$SRC/extension.js"    "$EXTDIR/extension.js"
install -m644 "$SRC/stylesheet.css"  "$EXTDIR/stylesheet.css"
install -m644 "$SRC/README.md"       "$EXTDIR/README.md"
install -m644 "$SRC/LICENSE"         "$EXTDIR/LICENSE"
install -m644 "$SRC/prefs.js"        "$EXTDIR/prefs.js"
# Copy schemas directory for GSettings (installed to /usr/share/glib-2.0/schemas)
if [ -d "$SRC/schemas" ]; then
    cp -r "$SRC/schemas"/* "$SCHEMADIR/"
fi

SIZE_KB=$(du -sk "$ROOT/usr" | cut -f1)

cat > "$ROOT/DEBIAN/control" <<CONTROL
Package: $PKG
Version: $VERSION
Section: gnome
Priority: optional
Architecture: all
Depends: gnome-shell (>= 45)
Installed-Size: $SIZE_KB
Maintainer: $MAINTAINER
Homepage: $HOMEPAGE
Description: Fanned playing-card Alt+Tab window switcher for GNOME 46+
 Replaces the default GNOME Shell Alt+Tab switcher with a hand of
 playing cards. Each card shows a live window thumbnail with the app
 icon crowned above it, deals itself out into an arc, and follows the
 active Zorin / GNOME theme. Tailored for Zorin OS 18 / GNOME 46 but
 works on any modern GNOME Shell. Provided as is; the author (MD_ANV)
 is not responsible for any errors or damage.
CONTROL

cat > "$ROOT/DEBIAN/postinst" <<'POSTINST'
#!/bin/sh
set -e
if [ "$1" = "configure" ]; then
    echo "Zorin Card Window Switcher installed."
    echo "Enable it for your user, then log out and back in:"
    echo "    gnome-extensions enable card-switcher@local"
    echo "(or use the Extensions / Extension Manager app.)"
    # Compile GSettings schemas
    if command -v glib-compile-schemas >/dev/null 2>&1; then
        glib-compile-schemas /usr/share/glib-2.0/schemas/ 2>/dev/null || true
    fi
fi
exit 0
POSTINST
chmod 0755 "$ROOT/DEBIAN/postinst"

cat > "$ROOT/DEBIAN/prerm" <<'PRERM'
#!/bin/sh
set -e
exit 0
PRERM
chmod 0755 "$ROOT/DEBIAN/prerm"

dpkg-deb --root-owner-group --build "$ROOT" \
    "$DIST/${PKG}_${VERSION}_all.deb" >/dev/null
echo "[deb]  $DIST/${PKG}_${VERSION}_all.deb"

# ---------------------------------------------------------------
# 3. Source tarball
# ---------------------------------------------------------------
tar -C "$HERE" -czf "$DIST/card-switcher-${VERSION}.tar.gz" \
    card-switcher@local build-package.sh
echo "[tar]  $DIST/card-switcher-${VERSION}.tar.gz"

echo
echo "All release artifacts written to: $DIST"

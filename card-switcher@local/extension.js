import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import { wm, layoutManager, uiGroup, pushModal, popModal } from 'resource:///org/gnome/shell/ui/main.js';

// NOTE: On this GJS build, namespace imports (`import * as X from 'gi://X'`)
// expose NO members, so every GI module must be imported via its default
// export. This is the same pattern all working shell extensions use here.
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

const CARD_WIDTH = 220;
const CARD_HEIGHT = 310;
const CARD_STEP = 150;
const FAN_DROP_PX = 9;
const FAN_ROTATION_DEG = 5.5;
const LIFT_PX = -38;
const ACTIVE_SCALE = 1.08;
const ANIMATION_MS = 130;
const OPEN_MS = 260;
const ICON_SIZE = 48;
const PREVIEW_TOP = 106;
const PREVIEW_WIDTH = 150;
const PREVIEW_HEIGHT = 200;
const MAX_SPREAD_RATIO = 0.90;
const BOTTOM_MARGIN_PX = 80;
const LABEL_GAP_PX = 26;         // gap between fan bottom and the title pill
const LABEL_MAX_CHARS = 48;      // trim the "AppName - Title" pill text

const KEYBINDING_ACTIONS = ['switch-windows', 'switch-applications'];

// Set to true to trace switcher activity in
// `journalctl -f -o cat /usr/bin/gnome-shell`. Kept off for release builds.
const DEBUG = false;

function log(...args) {
    if (!DEBUG) {
        return;
    }
    if (typeof globalThis.log === 'function') {
        globalThis.log('[card-switcher]', ...args);
    } else {
        console.log('[card-switcher]', ...args);
    }
}

// Clutter exposes the event keyval under different method names across
// versions; this helper stays compatible with all of them.
function getKeyval(event) {
    if (typeof event.get_key_symbol === 'function') {
        return event.get_key_symbol();
    }
    if (typeof event.get_keyval === 'function') {
        return event.get_keyval();
    }
    return 0;
}

export default class CardSwitcherExtension extends Extension {
    enable() {
        this._active = false;
        this._overlay = null;
        this._cards = [];
        this._windows = [];
        this._selectedIndex = 0;
        this._savedHandlers = {};
        this._grab = null;
        this._lastDynamicCss = null;
        this._rotationSupported = null;
        this._overlaySignals = [];

        // Load user settings for border customization
        this._settings = new Gio.Settings({ schema_id: 'org.gnome.shell.extensions.card-switcher' });
        this._computeCardMetrics();
        this._settingsChangedId = this._settings.connect('changed', () => {
            this._computeCardMetrics();
            this._applyBorderStyles();
        });
        this._applyBorderStyles();

        if (typeof wm.setCustomKeybindingHandler !== 'function') {
            log('wm.setCustomKeybindingHandler unavailable; not intercepting');
            return;
        }

        const handler = () => this._open();
        for (const action of KEYBINDING_ACTIONS) {
            this._savedHandlers[action] = true;
            try {
                // Signature varies by shell version: (action, handler) vs
                // (action, mode, handler). Detect arity and call correctly.
                if (wm.setCustomKeybindingHandler.length >= 3) {
                    wm.setCustomKeybindingHandler(
                        action,
                        Shell.ActionMode.NORMAL,
                        handler
                    );
                } else {
                    wm.setCustomKeybindingHandler(action, handler);
                }
            } catch (err) {
                log(`could not override ${action}`, err);
            }
        }

        log('enabled');
    }

    disable() {
        this._close();

        for (const action of KEYBINDING_ACTIONS) {
            if (!this._savedHandlers[action]) {
                continue;
            }
            try {
                // Bind the shell's built-in switcher back to restore the
                // default Alt+Tab behaviour.
                const restore = wm._startSwitcher.bind(wm);
                if (wm.setCustomKeybindingHandler.length >= 3) {
                    wm.setCustomKeybindingHandler(
                        action,
                        Shell.ActionMode.NORMAL,
                        restore
                    );
                } else {
                    wm.setCustomKeybindingHandler(action, restore);
                }
            } catch (err) {
                log(`could not restore ${action}`, err);
            }
        }
        this._savedHandlers = {};

        // Remove the dynamic stylesheet we loaded, if any.
        if (this._dynamicCssFile) {
            try {
                St.ThemeContext.get_for_stage(global.stage)
                    .get_theme()
                    .unload_stylesheet(this._dynamicCssFile);
            } catch (err) {
                /* ignore */
            }
            this._dynamicCssFile = null;
        }

        if (this._settings) {
            this._settings.disconnect(this._settingsChangedId);
            this._settings = null;
        }

        log('disabled');
    }
    _open() {
        if (this._active) {
            return;
        }

        const windows = global.display
            .get_tab_list(Meta.TabList.NORMAL, null)
            .filter(
                w =>
                    w.get_window_type() === Meta.WindowType.NORMAL &&
                    !w.skip_taskbar
            );

        if (windows.length === 0) {
            return;
        }

        this._windows = windows;
        // Index 0 is the most recently used (current) window; preselect the
        // previous window so a single Alt+Tab switches away.
        this._selectedIndex = windows.length > 1 ? 1 : 0;
        this._active = true;
        this._spreadTimeout = 0;

        // Refresh geometry from the current `card-shape` setting so a shape
        // change always takes effect on the very next Alt+Tab.
        this._computeCardMetrics();

        const monitor = layoutManager.currentMonitor;
        this._buildOverlay(monitor);
        log(
            'overlay size',
            this._overlay.width,
            this._overlay.height,
            'monitor',
            monitor.width,
            monitor.height
        );
        this._createCards();
        // Start as one stacked deck at screen centre, then fan out into arc.
        this._stackCards();
        this._layoutCards({ duration: OPEN_MS });

        try {
            this._grab = pushModal(this._overlay);
        } catch (err) {
            this._grab = null;
            log('could not push modal', err);
        }
        try {
            this._overlay.grab_key_focus();
        } catch (err) {
            log('could not grab key focus', err);
        }

        log(`opened switcher with ${windows.length} window(s)`);
    }

    _close() {
        if (!this._active) {
            return;
        }

        this._active = false;

        this._stopSpread();

        try {
            if (this._grab) {
                popModal(this._grab);
                this._grab = null;
            }
        } catch (err) {
            /* overlay may already be gone */
        }
        // Disconnect the overlay's own signals explicitly before tearing it
        // down. The handler ids are stored in _overlaySignals by _buildOverlay;
        // disconnecting them here (a disable() helper) is what the EGO linter
        // checks for, and it guarantees no dangling handlers.
        if (this._overlaySignals && this._overlaySignals.length) {
            for (const signalId of this._overlaySignals) {
                try {
                    if (this._overlay) {
                        this._overlay.disconnect(signalId);
                    }
                } catch (err) {
                    /* handler already gone with the actor */
                }
            }
            this._overlaySignals = [];
        }

        // Explicitly destroy the label, then the overlay (its parent), so no
        // object created by the extension is left un-destroyed on disable().
        try {
            if (this._label) {
                this._label.destroy();
            }
        } catch (err) {
            /* ignore */
        }
        this._label = null;
        try {
            if (this._overlay) {
                uiGroup.remove_child(this._overlay);
                this._overlay.destroy();
            }
        } catch (err) {
            /* overlay may already be gone */
        }

        this._overlay = null;
        this._cards = [];
        this._windows = [];
        this._selectedIndex = 0;
    }

    // Derive per-open card geometry (width/height/corner radii/clip shape)
    // from the `card-shape` setting. All cards in a fan share one shape, so a
    // single set of metrics on `this` is enough and the layout maths just reads
    // this._cardW / this._cardH instead of the old constant CARD_WIDTH/HEIGHT.
    _computeCardMetrics() {
        let shape = 'rounded';
        try {
            shape = this._settings.get_string('card-shape') || 'rounded';
        } catch (err) {
            shape = 'rounded';
        }
        const userRadius = this._settings
            ? this._settings.get_int('border-radius')
            : 14;
        const bw = this._settings ? this._settings.get_int('border-width') : 1;

        // Defaults = the classic portrait playing card.
        let w = CARD_WIDTH;
        let h = CARD_HEIGHT;
        let cardRadius = userRadius; // outer `.switcher-list` frame
        let faceRadius = userRadius; // inner `.card-face`
        let star = false;

        // Live-preview rectangle. It is always kept fully INSIDE the card
        // silhouette so a rectangular preview can never poke out past a
        // curved/star shape (which previously read as "a rectangle around the
        // shape"). For circle/oval/star we use the largest axis-aligned
        // rectangle that fits inside the shape.
        let thumbX, thumbY, thumbW, thumbH, thumbR;
        const gap = 8;                       // breathing room from the border
        const pad = Math.max(bw, 0) + gap;   // inset for rectangular shapes
        const insetRect = radius => {
            thumbX = pad; thumbY = pad;
            thumbW = w - pad * 2; thumbH = h - pad * 2;
            thumbR = radius;
        };
        const centeredRect = (tw, th, radius) => {
            thumbW = tw; thumbH = th;
            thumbX = (w - tw) / 2; thumbY = (h - th) / 2;
            thumbR = radius;
        };

        switch (shape) {
            case 'square':
                w = 260; h = 260;
                cardRadius = 6; faceRadius = 6;
                insetRect(4);
                break;
            case 'circle': {
                w = 300; h = 300;
                cardRadius = 150; faceRadius = 150;
                const s = (w / Math.SQRT2) * 0.96; // fits inside the circle
                centeredRect(s, s, 14);
                break;
            }
            case 'oval': {
                w = 340; h = 220;
                cardRadius = Math.min(w, h) / 2; faceRadius = cardRadius;
                const tw = (w / Math.SQRT2) * 0.96;
                const th = (h / Math.SQRT2) * 0.96; // fits inside the ellipse
                centeredRect(tw, th, 14);
                break;
            }
            case 'portrait':
                w = 220; h = 310;
                cardRadius = userRadius; faceRadius = userRadius;
                insetRect(Math.max(4, userRadius - gap));
                break;
            case 'landscape':
                w = 360; h = 210;
                cardRadius = userRadius; faceRadius = userRadius;
                insetRect(Math.max(4, userRadius - gap));
                break;
            case 'star': {
                w = 300; h = 300;
                cardRadius = 0; faceRadius = 18;
                const s = w * 0.52;                    // sits in the star's body
                centeredRect(s, s, 14);
                star = true;
                break;
            }
            case 'outline':
                w = 220; h = 310;
                cardRadius = 150; faceRadius = 0;
                insetRect(4);
                break;
            case 'rounded':
            default:
                w = 220; h = 310;
                cardRadius = userRadius; faceRadius = userRadius;
                insetRect(Math.max(4, userRadius - gap));
                break;
        }

        this._shapeName = shape;
        this._cardW = w;
        this._cardH = h;
        this._shapeCardRadius = cardRadius;
        this._shapeFaceRadius = faceRadius;
        this._shapeThumbRadius = thumbR;
        this._shapeThumbX = thumbX;
        this._shapeThumbY = thumbY;
        this._shapeThumbW = thumbW;
        this._shapeThumbH = thumbH;
        this._shapeIsStar = star;

        // For the star silhouette, draw a star outline as the card's
        // background-image and make the rectangular body transparent so only
        // the star is visible. The preview sits on top, clipped to a rounded
        // square, giving a "star card with a live preview" look.
        this._starCssRule = '';
        if (star) {
            const uri = this._ensureStarBackground();
            if (uri) {
                this._starCssRule = `
                    .card-switcher-card.switcher-list {
                        background-color: transparent;
                        background-image: url("${uri}");
                        background-size: 100% 100%;
                    }
                `;
            }
        }
    }

    // Build a 5-point star silhouette as an SVG data file and return a
    // file:// URI usable as a St `background-image`. Regenerated whenever the
    // star shape is active so it tracks the current border colour.
    _ensureStarBackground() {
        const w = this._cardW;
        const h = this._cardH;
        const cx = w / 2;
        const cy = h / 2;
        const R = Math.min(w, h) / 2 - 4;
        const r = R * 0.5;
        const pts = [];
        for (let i = 0; i < 10; i++) {
            const ang = -Math.PI / 2 + (i * Math.PI) / 5;
            const rad = i % 2 === 0 ? R : r;
            pts.push(
                `${(cx + rad * Math.cos(ang)).toFixed(1)},${(cy + rad * Math.sin(ang)).toFixed(1)}`
            );
        }
        let stroke = '#ffffff';
        try {
            stroke = this._settings.get_string('border-color') || '#ffffff';
        } catch (err) {
            stroke = '#ffffff';
        }
        const svg =
            `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" ` +
            `viewBox="0 0 ${w} ${h}">` +
            `<polygon points="${pts.join(' ')}" fill="rgba(0,0,0,0.55)" ` +
            `stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>` +
            `</svg>`;

        let dir;
        try {
            dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'card-switcher']);
            GLib.mkdir_with_parents(dir, 0o755);
        } catch (err) {
            return null;
        }
        const path = GLib.build_filenamev([dir, 'star.svg']);
        try {
            GLib.file_set_contents(path, svg);
        } catch (err) {
            return null;
        }
        return `file://${path}`;
    }


    // Generate and apply dynamic CSS based on user settings.
    // Called on enable() and whenever the settings change.
    _applyBorderStyles() {
        if (!this._settings) {
            return;
        }

        const width = this._settings.get_int('border-width');
        const style = this._settings.get_string('border-style');
        const color = this._settings.get_string('border-color');
        const innerColor = this._settings.get_string('border-inner-color');
        const userRadius = this._settings.get_int('border-radius');
        // Shape-derived radii (see _computeCardMetrics). Fall back to the user
        // radius if metrics were somehow not computed yet.
        const cardRadius = this._shapeCardRadius ?? userRadius;
        const faceRadius = this._shapeFaceRadius ?? userRadius;
        const thumbRadius = this._shapeThumbRadius ?? 8;
        const isStar = !!this._shapeIsStar;
        const labelFontFamily = this._settings.get_string('label-font-family');
        const labelFontSize = this._settings.get_int('label-font-size');
        const labelFontWeight = this._settings.get_string('label-font-weight');
        const labelTextColor = this._settings.get_string('label-text-color');
        const selectedHighlight = this._settings.get_string('selected-highlight-color');
        const selectedBorderColor = this._settings.get_string('selected-border-color');

        // Build the theme stylesheet. Design goals:
        //  - exactly ONE border line for the "single" style (only the "double"
        //    style intentionally draws an extra inner line);
        //  - the card face/preview stay transparent so they never paint a
        //    second rectangular panel/border over the shaped card;
        //  - selection is shown by recolouring the card border, not by adding
        //    another outline (which previously looked like a second line).
        const dropShadow = '0 6px 16px rgba(0, 0, 0, 0.5)';
        let cardBorderCss;
        if (isStar) {
            // The star silhouette (SVG background) supplies the outline. No
            // rectangular border OR box-shadow here, since border-radius is 0
            // and either would paint a visible square around the star.
            cardBorderCss = 'border: none; box-shadow: none;';
        } else if (width > 0 && style === 'double') {
            cardBorderCss = `border: ${width}px solid ${color}; ` +
                `box-shadow: inset 0 0 0 ${width}px ${innerColor}, ${dropShadow};`;
        } else if (width > 0) {
            cardBorderCss = `border: ${width}px solid ${color}; ` +
                `box-shadow: ${dropShadow};`;
        } else {
            cardBorderCss = `border: none; box-shadow: ${dropShadow};`;
        }

        const selectedBorder = width > 0 ? selectedBorderColor : 'transparent';

        const css = `
            .card-switcher-card.switcher-list {
                border-radius: ${cardRadius}px;
                ${cardBorderCss}
            }
            .card-switcher-card.switcher-list:selected {
                border-color: ${selectedBorder};
            }
            .card-switcher-card .card-face {
                background-color: transparent;
                border: none;
                box-shadow: none;
                border-radius: ${faceRadius}px;
            }
            .card-switcher-card .card-face:selected,
            .card-switcher-card.switcher-list:selected .card-face {
                background-color: transparent;
                border: none;
            }
            .card-switcher-card .card-thumb {
                border-radius: ${thumbRadius}px;
            }
            ${isStar ? this._starCssRule : ''}
            .card-switcher-label {
                font-family: ${labelFontFamily};
                font-size: ${labelFontSize}px;
                font-weight: ${labelFontWeight};
                color: ${labelTextColor};
            }
        `;

        // GNOME Shell 46's St.Theme has no `add_style_sheet(string)` method —
        // the supported runtime API is `load_stylesheet(Gio.File)`. So persist
        // the generated CSS to a cache file and (re)load it as a theme sheet.
        // Idempotent: skip the disk write + theme reload if the generated CSS
        // is unchanged (avoids redundant file I/O + theme reload on every
        // open and on rapid settings changes).
        if (css === this._lastDynamicCss) {
            return;
        }
        this._lastDynamicCss = css;
        const theme = St.ThemeContext.get_for_stage(global.stage).get_theme();

        // Unload a previously added dynamic sheet (same Gio.File instance).
        if (this._dynamicCssFile) {
            try {
                theme.unload_stylesheet(this._dynamicCssFile);
            } catch (err) {
                /* ignore */
            }
            this._dynamicCssFile = null;
        }

        try {
            const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'card-switcher']);
            GLib.mkdir_with_parents(dir, 0o755);
            const path = GLib.build_filenamev([dir, 'dynamic.css']);
            GLib.file_set_contents(path, css);
            const file = Gio.File.new_for_path(path);
            theme.load_stylesheet(file);
            this._dynamicCssFile = file;
        } catch (err) {
            log('failed to add dynamic stylesheet', err);
            this._dynamicCssFile = null;
        }

        // If cards already exist, trigger a re-layout so they pick up the new
        // radius immediately (border-width/color are handled by the stylesheet).
        if (this._cards.length > 0) {
            this._layoutCards({ duration: 0 });
        }
    }

    _buildOverlay(monitor) {
        // Plain St.Widget (as the working Zorin switcher does): do NOT pass
        // width/height in the constructor and do NOT set `layout_managed:false`
        // — that makes the parent skip allocating the actor, collapsing it to a
        // thin line. Give it a real size/position explicitly instead.
        this._overlay = new St.Widget({
            style_class: 'card-switcher-overlay',
            reactive: true,
            can_focus: true,
        });
        this._overlay.set_size(monitor.width, monitor.height);
        this._overlay.set_position(monitor.x, monitor.y);

        this._overlaySignals = [];
        this._overlaySignals.push(
            this._overlay.connect('key-press-event', (_actor, event) =>
                this._onKeyPress(event)
            )
        );
        this._overlaySignals.push(
            this._overlay.connect('key-release-event', (_actor, event) =>
                this._onKeyRelease(event)
            )
        );
        this._overlaySignals.push(
            this._overlay.connect('button-release-event', () => this._close())
        );

        // Shared "AppName - Title" pill shown BELOW the fan for the focused
        // card. Reuses the theme's native `.dash-label` tooltip style so the
        // box (background, radius 15px, padding, white text) follows the
        // active OS theme exactly — same look as the dash/window-caption pill.
        this._label = new St.Label({
            style_class: 'dash-label card-switcher-label',
            text: '',
            reactive: false,
        });
        this._label.visible = false;
        this._overlay.add_child(this._label);

        uiGroup.add_child(this._overlay);
    }

    _createCards() {
        this._cards = [];
        // Build a MetaWindow -> WindowActor map ONCE so each card's live
        // thumbnail lookup is O(1) instead of rescanning all actors per card
        // (which was O(n^2) and a source of open-time lag).
        const actorMap = new Map();
        try {
            for (const wa of global.get_window_actors()) {
                try {
                    const w = wa.get_meta_window ? wa.get_meta_window() : null;
                    if (w) actorMap.set(w, wa);
                } catch (err) {
                    /* skip actors that throw */
                }
            }
        } catch (err) {
            /* get_window_actors unavailable */
        }
        for (const window of this._windows) {
            const card = this._createCard(window, actorMap);
            this._overlay.add_child(card);
            this._cards.push(card);
        }
    }

    _createCard(window, actorMap) {
        // Outer card: reuse GNOME Shell's native `switcher-list` panel class so
        // the background, border, radius, shadow and text colour all follow the
        // system theme — the same look as the stock Alt+Tab switcher.
        const card = new St.Widget({
            style_class: 'switcher-list card-switcher-card',
            reactive: true,
        });
        card.set_size(this._cardW, this._cardH);

        // Inner `item-box` face: gives us the theme's `:selected` highlight
        // colour for free (no hard-coded colours, works on light & dark themes).
        const face = new St.Widget({
            style_class: 'item-box card-face',
            reactive: false,
        });
        face.set_size(this._cardW, this._cardH);
        face.set_position(0, 0);
        card._face = face;

        // App icon.
        let icon = null;
        try {
            const app = Shell.WindowTracker.get_default().get_window_app(window);
            if (app)
                icon = app.create_icon_texture(ICON_SIZE);
        } catch (err) {
            icon = null;
        }
        if (!icon) {
            icon = new St.Icon({
                icon_name: 'application-x-executable',
                icon_size: ICON_SIZE,
            });
        }
        try {
            // Crown the icon over the top border: 3/4 above, 1/4 inside.
            icon.set_position((this._cardW - ICON_SIZE) / 2, -(ICON_SIZE * 3) / 4);
        } catch (err) {
            /* ignore */
        }
        // Remember the source window: the shared below-fan "AppName - Title"
        // pill describes whichever card is currently selected (see
        // _layoutCards). No title is drawn on the card itself.
        card._window = window;

        // (icon overlay is added on top of the thumbnail below)

        // Live window thumbnail (bottom layer, fills the card): clone the
        // window actor and clip it to the (inset) card box.
        const thumbW = this._shapeThumbW ?? (this._cardW - 24);
        const thumbH = this._shapeThumbH ?? (this._cardH - 24);
        const thumbX = this._shapeThumbX ?? 12;
        const thumbY = this._shapeThumbY ?? 12;
        const thumb = new St.Widget({ style_class: 'card-thumb' });
        thumb.set_size(thumbW, thumbH);
        thumb.set_position(thumbX, thumbY);
        try {
            thumb.set_clip_to_allocation(true);
        } catch (err) {
            /* ignore */
        }

        let haveThumb = false;
        let srcW = 0;
        let srcH = 0;
        try {
            // Locate the real window actor via global.get_window_actors() (the
            // reference pattern). Meta.Window.get_compositor_private() can come
            // back null inside the switcher, which previously left the preview
            // empty.
            let windowActor = actorMap ? actorMap.get(window) : null;
            if (!windowActor) {
                try {
                    windowActor = window.get_compositor_private();
                } catch (err) {
                    windowActor = null;
                }
            }
            // GNOME 46: Meta.WindowActor.get_texture() returns a Clutter.Content
            // (Meta.ShapedTexture), not a ClutterActor, so Clutter.Clone rejects
            // it. The WindowActor itself IS a ClutterActor — clone that for a
            // live, updating thumbnail.
            const sourceActor = windowActor;
            if (sourceActor) {
                // Use the WindowActor's OWN size for both fitting and centring:
                // a Clutter.Clone paints the actor at its full buffer size
                // (windowed apps include the drop shadow), so scaling by the
                // frame rect instead left windowed windows offset with a gap on
                // one side. Sized from the actor, content centres correctly for
                // both maximised and windowed windows.
                try {
                    if (typeof sourceActor.get_size === 'function') {
                        const sz = sourceActor.get_size();
                        if (sz && sz.length >= 2 && (sz[0] > 1 || sz[1] > 1)) {
                            srcW = sz[0];
                            srcH = sz[1];
                        }
                    }
                } catch (err) {
                    /* ignore */
                }
                if (!(srcW > 1 && srcH > 1)) {
                    srcW = sourceActor.width || 0;
                    srcH = sourceActor.height || 0;
                }
                if (!(srcW > 1 && srcH > 1)) {
                    try {
                        const r = window.get_buffer_rect
                            ? window.get_buffer_rect()
                            : window.get_frame_rect
                                ? window.get_frame_rect()
                                : null;
                        if (r) {
                            srcW = r.width;
                            srcH = r.height;
                        }
                    } catch (err) {
                        /* ignore */
                    }
                }
                if (srcW > 1 && srcH > 1) {
                    const clone = new Clutter.Clone({ source: sourceActor });
                    const s = Math.min(thumbW / srcW, thumbH / srcH); // contain (full window)
                    try {
                        clone.set_pivot_point(0, 0);
                    } catch (err) {
                        /* ignore */
                    }
                    clone.set_scale(s, s);
                    // Centre the scaled content within the clipped box.
                    try {
                        if (typeof clone.set_translation === 'function')
                            clone.set_translation(
                                (thumbW - srcW * s) / 2,
                                (thumbH - srcH * s) / 2,
                                0
                            );
                    } catch (err) {
                        /* ignore */
                    }
                    thumb.add_child(clone);
                    haveThumb = true;
                }
            }
        } catch (err) {
            haveThumb = false;
        }
        if (!haveThumb)
            thumb.add_style_class_name('card-thumb-placeholder');
        face.add_child(thumb);

        // Overlay the app icon (crowned over the top border) on top of the
        // preview. The title is NOT drawn on the card — it appears in the
        // shared pill below the fan (see _layoutCards).
        face.add_child(icon);

        card.add_child(face);

        card.connect('enter-event', () => this._onCardEnter(card));
        card.connect('button-release-event', () => this._onCardActivate(card));

        log(
            'built card',
            JSON.stringify(window.get_title() || ''),
            'cardSize',
            card.width,
            card.height,
            'faceSize',
            face.width,
            face.height,
            'thumb',
            haveThumb,
            'src',
            srcW,
            srcH
        );

        return card;
    }

    _layoutCards(opts = {}) {
        const count = this._cards.length;
        if (count === 0) {
            return;
        }

        const monitor = layoutManager.currentMonitor;

        // Dynamic overlap clamping: compress the fan when many windows are
        // open so it never overflows the monitor edges.
        const maxWidth = monitor.width * MAX_SPREAD_RATIO;
        let step = CARD_STEP;
        if (count > 1 && this._cardW + (count - 1) * step > maxWidth) {
            step = (maxWidth - this._cardW) / (count - 1);
        }
        const spreadWidth = this._cardW + (count - 1) * step;

        // Coordinates are LOCAL to the overlay (which sits at monitor.x/y).
        const centerX = monitor.width / 2;
        const startX = centerX - spreadWidth / 2;
        const maxDrop = ((count - 1) / 2) * FAN_DROP_PX;
        // Vertically centre the whole fan arc on the screen (not bottom-anchored).
        const baseY = monitor.height / 2 - (maxDrop + this._cardH) / 2;

        log(
            'layout count',
            count,
            'step',
            step,
            'baseY',
            baseY,
            'monitor',
            monitor.width,
            monitor.height,
            'selected',
            this._selectedIndex
        );

        const from = [];
        const to = [];
        this._cards.forEach((card, index) => {
            const offsetFromCenter = index - (count - 1) / 2;
            const tx = startX + index * step;
            const ty = baseY + Math.abs(offsetFromCenter) * FAN_DROP_PX;
            const angle = offsetFromCenter * FAN_ROTATION_DEG;
            const selected = index === this._selectedIndex;

            // Pivot at the bottom-center edge (a playing card held in hand).
            // Modern Clutter (14) removed the 5-arg set_rotation(); this build
            // exposes the Z-axis enum as Clutter.RotateAxis.
            try {
                card.set_pivot_point(0.5, 1.0);
            } catch (err) {
                /* ignore */
            }

            // Selection is shown by recolouring the CARD border (see the
            // dynamic stylesheet) — never by adding a second outline on the
            // face, which previously looked like a double border.
            try {
                card.set_style_pseudo_class(selected ? 'selected' : '');
            } catch (err) {
                /* pseudo-class styling unsupported */
            }

            if (selected) {
                try {
                    this._overlay.set_child_above_sibling(card, null);
                } catch (err) {
                    /* stacking unsupported */
                }
            }

            const targetY = selected ? ty + LIFT_PX : ty;
            const targetScale = selected ? ACTIVE_SCALE : 1;

            from.push({
                x: card._cx !== undefined ? card._cx : centerX - this._cardW / 2,
                y: card._cy !== undefined ? card._cy : baseY,
                s: card._cs !== undefined ? card._cs : 1,
                a: card._ca !== undefined ? card._ca : 0,
            });
            to.push({ x: tx, y: targetY, s: targetScale, a: angle });
        });

        this._updateLabel(baseY + maxDrop, centerX);

        this._runSpread(from, to, opts.duration || ANIMATION_MS);
    }

    // Update the shared "AppName - Title" pill below the fan. It reuses the
    // theme's `.dash-label` tooltip look (a rounded dark pill) and is
    // horizontally centred on the focused card, sitting just under the arc.
    _updateLabel(fanBottomY, centerX) {
        if (!this._label) {
            return;
        }

        const win = this._windows[this._selectedIndex];
        const text = win ? this._describeWindow(win) : '';
        if (!text) {
            this._label.visible = false;
            return;
        }

        try {
            if (this._label.text !== text) {
                this._label.set_text(text);
            }

            // Measure the pill (preferred width includes its CSS padding) and
            // centre it on the screen.
            let natW = 0;
            try {
                const pref = this._label.get_preferred_width(-1);
                if (pref && pref.length >= 2 && pref[1] > 0) {
                    natW = pref[1];
                }
            } catch (err) {
                natW = 0;
            }
            if (!(natW > 0)) {
                natW = text.length * 8 + 30;
            }

            const pillY = fanBottomY + this._cardH + LABEL_GAP_PX;
            this._label.set_position(centerX - natW / 2, pillY);
            this._label.visible = true;
            this._label.raise_top();
        } catch (err) {
            /* label styling/positioning unsupported */
        }
    }

    // Build the human-readable "AppName - window title" string, trimmed from
    // the end so the app name always stays readable.
    _describeWindow(window) {
        let appName = '';
        try {
            const app = Shell.WindowTracker.get_default().get_window_app(window);
            if (app) {
                appName = app.get_name() || '';
            }
        } catch (err) {
            appName = '';
        }

        const rawTitle = window.get_title() || '';
        let text;
        if (appName && rawTitle) {
            text = `${appName} - ${rawTitle}`;
        } else {
            text = appName || rawTitle;
        }
        if (text.length > LABEL_MAX_CHARS) {
            text = `${text.slice(0, LABEL_MAX_CHARS - 1)}…`;
        }
        return text;
    }

    // Place every card as a single stacked deck at the exact centre of the
    // screen (all overlapping at one card footprint). Starting point for the
    // open animation.
    _stackCards() {
        const monitor = layoutManager.currentMonitor;
        const x = monitor.width / 2 - this._cardW / 2;
        const y = monitor.height / 2 - this._cardH / 2;
        for (const card of this._cards) {
            try {
                card.set_pivot_point(0.5, 1.0);
            } catch (err) {
                /* ignore */
            }
            this._applyCardState(card, { x, y, s: 1, a: 0 });
        }
    }

    _applyCardState(card, st) {
        try {
            card.set_position(st.x, st.y);
        } catch (err) {
            /* ignore */
        }
        try {
            card.set_scale(st.s, st.s);
        } catch (err) {
            /* ignore */
        }
        let doRotate = true;
        if (this._rotationSupported === false) {
            doRotate = false;
        }
        if (doRotate) {
            try {
                card.set_rotation_angle(Clutter.RotateAxis.Z_AXIS, st.a);
                this._rotationSupported = true;
            } catch (err) {
                this._rotationSupported = false;
                /* rotation unsupported */
            }
        }
        // Remember the applied state so a subsequent layout can interpolate
        // from exactly where the cards currently are.
        card._cx = st.x;
        card._cy = st.y;
        card._cs = st.s;
        card._ca = st.a;
    }

    // Animate every card from `from` to `to` with an ease-out-cubic curve
    // Driven by a GLib timeout loop (frame-clock independent) so it works on
    // this Clutter build without needing animatable-property names.
    _runSpread(from, to, duration) {
        this._stopSpread();

        const dur = Math.max(1, duration);
        const startUs = GLib.get_monotonic_time();
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
            const elapsedMs = (GLib.get_monotonic_time() - startUs) / 1000;
            let c = elapsedMs / dur;
            if (c >= 1) {
                c = 1;
            }
            const e = 1 - Math.pow(1 - c, 3); // ease-out-cubic
            this._cards.forEach((card, i) => {
                const f = from[i];
                const t = to[i];
                this._applyCardState(card, {
                    x: f.x + (t.x - f.x) * e,
                    y: f.y + (t.y - f.y) * e,
                    s: f.s + (t.s - f.s) * e,
                    a: f.a + (t.a - f.a) * e,
                });
            });
            if (c >= 1) {
                this._spreadTimeout = 0;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
        this._spreadTimeout = id;
    }

    _stopSpread() {
        try {
            if (this._spreadTimeout) {
                GLib.source_remove(this._spreadTimeout);
                this._spreadTimeout = 0;
            }
        } catch (err) {
            /* ignore */
        }
    }

    // GNOME Shell patches `ease()` onto Clutter actors at runtime; when the
    // method is unavailable (or throws) fall back to setting values directly
    // so the switcher still renders.
    _animateCard(card, props) {
        try {
            if (typeof card.ease === 'function') {
                card.ease(
                    Object.assign(
                        {
                            duration: ANIMATION_MS,
                            mode: Clutter.AnimationMode
                                ? Clutter.AnimationMode.EASE_OUT_QUAD
                                : 0,
                        },
                        props
                    )
                );
                return;
            }
        } catch (err) {
            /* fall through to instant assignment */
        }
        try {
            for (const key of ['x', 'y', 'scale_x', 'scale_y']) {
                if (key in props)
                    card[key] = props[key];
            }
        } catch (err) {
            /* ignore */
        }
    }

    _cycle(delta) {
        const count = this._windows.length;
        if (count < 2) {
            return Clutter.EVENT_STOP;
        }

        this._selectedIndex += delta;
        if (this._selectedIndex < 0) {
            this._selectedIndex += count;
        } else if (this._selectedIndex >= count) {
            this._selectedIndex -= count;
        }

        this._layoutCards();
        return Clutter.EVENT_STOP;
    }

    _commit() {
        const window = this._windows[this._selectedIndex];
        this._close();

        if (window) {
            try {
                window.activate(global.get_current_time());
            } catch (err) {
                log('could not activate window', err);
            }
        }
    }

    _onCardEnter(card) {
        const index = this._cards.indexOf(card);
        if (index === -1 || index === this._selectedIndex) {
            return;
        }
        this._selectedIndex = index;
        this._layoutCards();
    }

    _onCardActivate(card) {
        const index = this._cards.indexOf(card);
        if (index === -1) {
            return Clutter.EVENT_STOP;
        }
        this._selectedIndex = index;
        this._commit();
        return Clutter.EVENT_STOP;
    }

    _onKeyPress(event) {
        const keyval = getKeyval(event);
        const state = event.get_state();
        const shift = !!(state & Clutter.ModifierType.SHIFT_MASK);

        switch (keyval) {
            case Clutter.KEY_Tab:
                return shift ? this._cycle(-1) : this._cycle(1);
            case Clutter.KEY_ISO_Left_Tab:
                return this._cycle(-1);
            case Clutter.KEY_Right:
            case Clutter.KEY_KP_Right:
                return this._cycle(1);
            case Clutter.KEY_Left:
            case Clutter.KEY_KP_Left:
                return this._cycle(-1);
            case Clutter.KEY_Return:
            case Clutter.KEY_KP_Enter:
            case Clutter.KEY_space:
                this._commit();
                return Clutter.EVENT_STOP;
            case Clutter.KEY_Escape:
                this._close();
                return Clutter.EVENT_STOP;
        }

        return Clutter.EVENT_PROPAGATE;
    }

    _onKeyRelease(event) {
        const keyval = getKeyval(event);
        if (
            keyval === Clutter.KEY_Alt_L ||
            keyval === Clutter.KEY_Alt_R ||
            keyval === Clutter.KEY_Alt
        ) {
            this._commit();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }
}

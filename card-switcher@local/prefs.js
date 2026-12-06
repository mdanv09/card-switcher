import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

/**
 * Preferences for Zorin Card Window Switcher.
 * GNOME Shell 45+/46 API: extend ExtensionPreferences and fill the
 * provided Adw.PreferencesWindow. No widget subclassing.
 */
export default class CardSwitcherPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings('org.gnome.shell.extensions.card-switcher');

        // ---------------- PAGE: Card Border ----------------
        const borderPage = new Adw.PreferencesPage({
            title: 'Card Border',
            icon_name: 'preferences-desktop-theme-symbolic',
        });
        window.add(borderPage);

        const borderGroup = new Adw.PreferencesGroup({
            title: 'Border Style',
            description: 'Configure the card border appearance in the Alt+Tab fan.',
        });
        borderPage.add(borderGroup);

        const widthRow = new Adw.SpinRow({
            title: 'Border Width',
            subtitle: "Thickness in pixels. Set to 0 to use only the theme's native border.",
            adjustment: new Gtk.Adjustment({ lower: 0, upper: 4, step_increment: 1, page_increment: 1 }),
            value: settings.get_int('border-width'),
            numeric: true,
        });
        widthRow.connect('notify::value', row => settings.set_int('border-width', row.get_value()));
        borderGroup.add(widthRow);

        const styleRow = new Adw.ComboRow({
            title: 'Border Style',
            subtitle: 'Single line or double-line effect (outer + inner)',
            model: Gtk.StringList.new(['single', 'double']),
            selected: settings.get_string('border-style') === 'double' ? 1 : 0,
        });
        styleRow.connect('notify::selected', row => {
            settings.set_string('border-style', row.get_selected() === 1 ? 'double' : 'single');
        });
        borderGroup.add(styleRow);

        const colorRow = new Adw.EntryRow({
            title: 'Border Color (Outer)',
            text: settings.get_string('border-color'),
        });
        colorRow.connect('notify::text', row => settings.set_string('border-color', row.get_text()));
        borderGroup.add(colorRow);

        const innerColorRow = new Adw.EntryRow({
            title: 'Border Color (Inner)',
            text: settings.get_string('border-inner-color'),
        });
        innerColorRow.connect('notify::text', row => settings.set_string('border-inner-color', row.get_text()));
        borderGroup.add(innerColorRow);

        const radiusRow = new Adw.SpinRow({
            title: 'Border Radius',
            subtitle: 'Corner roundness in pixels. 0 = square corners.',
            adjustment: new Gtk.Adjustment({ lower: 0, upper: 32, step_increment: 1, page_increment: 2 }),
            value: settings.get_int('border-radius'),
            numeric: true,
        });
        radiusRow.connect('notify::value', row => settings.set_int('border-radius', row.get_value()));
        borderGroup.add(radiusRow);

        // Card silhouette shape.
        const shapeValues = ['rounded', 'square', 'circle', 'oval', 'portrait', 'landscape', 'star', 'outline'];
        const shapeRow = new Adw.ComboRow({
            title: 'Card Shape',
            subtitle: 'Silhouette of each card. Portrait fits tall windows, landscape fits wide ones.',
            model: Gtk.StringList.new(shapeValues),
            selected: Math.max(0, shapeValues.indexOf(settings.get_string('card-shape'))),
        });
        shapeRow.connect('notify::selected', row => {
            settings.set_string('card-shape', shapeValues[row.get_selected()] ?? 'rounded');
        });
        borderGroup.add(shapeRow);

        // ---------------- PAGE: Capsule Label ----------------
        const labelPage = new Adw.PreferencesPage({
            title: 'Capsule Label',
            icon_name: 'font-select-symbolic',
        });
        window.add(labelPage);

        const labelGroup = new Adw.PreferencesGroup({
            title: 'Label Typography',
            description: 'Customize the pill shown below the card fan.',
        });
        labelPage.add(labelGroup);

        const fontFamilyRow = new Adw.EntryRow({
            title: 'Font Family',
            text: settings.get_string('label-font-family'),
        });
        fontFamilyRow.connect('notify::text', row => settings.set_string('label-font-family', row.get_text()));
        labelGroup.add(fontFamilyRow);

        const fontSizeRow = new Adw.SpinRow({
            title: 'Font Size',
            subtitle: 'Font size in pixels for the label text.',
            adjustment: new Gtk.Adjustment({ lower: 8, upper: 24, step_increment: 1, page_increment: 2 }),
            value: settings.get_int('label-font-size'),
            numeric: true,
        });
        fontSizeRow.connect('notify::value', row => settings.set_int('label-font-size', row.get_value()));
        labelGroup.add(fontSizeRow);

        const fontWeightRow = new Adw.EntryRow({
            title: 'Font Weight',
            text: settings.get_string('label-font-weight'),
        });
        fontWeightRow.connect('notify::text', row => settings.set_string('label-font-weight', row.get_text()));
        labelGroup.add(fontWeightRow);

        const textColorRow = new Adw.EntryRow({
            title: 'Text Color',
            text: settings.get_string('label-text-color'),
        });
        textColorRow.connect('notify::text', row => settings.set_string('label-text-color', row.get_text()));
        labelGroup.add(textColorRow);

        // ---------------- PAGE: Selected Card ----------------
        const selectPage = new Adw.PreferencesPage({
            title: 'Selected Card',
            icon_name: 'emblem-ok-symbolic',
        });
        window.add(selectPage);

        const selectGroup = new Adw.PreferencesGroup({
            title: 'Selection Highlight',
            description: 'Style the currently selected (lifted) card in the fan.',
        });
        selectPage.add(selectGroup);

        const highlightRow = new Adw.EntryRow({
            title: 'Highlight Background',
            text: settings.get_string('selected-highlight-color'),
        });
        highlightRow.connect('notify::text', row => settings.set_string('selected-highlight-color', row.get_text()));
        selectGroup.add(highlightRow);

        const selectBorderRow = new Adw.EntryRow({
            title: 'Selected Border Color',
            text: settings.get_string('selected-border-color'),
        });
        selectBorderRow.connect('notify::text', row => settings.set_string('selected-border-color', row.get_text()));
        selectGroup.add(selectBorderRow);

        // ---------------- PAGE: Actions ----------------
        const actionPage = new Adw.PreferencesPage({
            title: 'Actions',
            icon_name: 'applications-system-symbolic',
        });
        window.add(actionPage);

        const actionGroup = new Adw.PreferencesGroup({ title: 'Reset' });
        actionPage.add(actionGroup);

        const resetRow = new Adw.ActionRow({
            title: 'Reset to Defaults',
            subtitle: 'Restores all border, label, and selection settings to defaults',
        });
        const resetBtn = new Gtk.Button({
            label: 'Reset All',
            valign: Gtk.Align.CENTER,
            css_classes: ['destructive-action'],
        });
        resetBtn.connect('clicked', () => {
            for (const key of [
                'border-width', 'border-style', 'border-color', 'border-inner-color',
                'border-radius', 'label-font-family', 'label-font-size', 'label-font-weight',
                'label-text-color', 'selected-highlight-color', 'selected-border-color',
            ])
                settings.reset(key);
        });
        resetRow.add_suffix(resetBtn);
        actionGroup.add(resetRow);
    }
}

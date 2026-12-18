const assert = require('assert');
const fs = require('fs');
const api = require('../../jotsum.js');
const { PASTE_COMMA_STORAGE_KEY, load_paste_comma, toggle_paste_comma } = api;

for (const [text, start, end, pasted, lines, caret_line, caret_offset] of [
    ['19 + 8 * ', 9, 9, ['9008'], ['19 + 8 * 9008'], 0, 13],
    ['19 + 8 * 2', 9, 10, ['9008'], ['19 + 8 * 9008'], 0, 13],
    ['a b', 2, 2, ['x'], ['a xb'], 0, 3],
    ['12 + 3', 3, 3, ['1', '2', '3'], ['12 1', '2', '3+ 3'], 2, 1],
    ['', 0, 0, ['5', '6'], ['5', '6'], 1, 1],
    ['a OLD b', 2, 5, ['first', 'last'], ['a first', 'last b'], 1, 4]
]) {
    const result = api.paste_into_line(text, start, end, Object.freeze(pasted));
    assert.deepStrictEqual(result, { lines, caret_line, caret_offset }, text);
}

// Only decimal-comma conversions differ between the two settings.
for (const [input, on, off] of [
    ['80 * 347.896 - 12 * 3.14 + 1,224.08', '80 * 347.896 - 12 * 3.14 + 1224.08', '80 * 347.896 - 12 * 3.14 + 1224.08'],
    ['9,008.12', '9008.12', '9008.12'],
    ['12,345,678', '12345678', '12345678'],
    ['12,345,678.9', '12345678.9', '12345678.9'],
    ['9,008', '9.008', '9,008'],
    ['1,224', '1.224', '1,224'],
    ['1.228,08', '1228.08', '1.228,08'],
    ['1,80', '1.80', '1,80'],
    ['Brot 1,80, Milch 2,50', 'Brot 1.80, Milch 2.50', 'Brot 1,80, Milch 2,50'],
    ['1,80,', '1.80,', '1,80,'],
    ['9,008.12, 1,5', '9008.12, 1.5', '9008.12, 1,5'],
    ['1,80,5', '1,80,5', '1,80,5'],
    ['1,800', '1.800', '1,800'],
    ['1,2,3', '1,2,3', '1,2,3'],
    ['a, b 3', 'a, b 3', 'a, b 3'],
    ['x = 1, y = 2', 'x = 1, y = 2', 'x = 1, y = 2'],
    ['12.5', '12.5', '12.5'],
    ['10:30 Uhr 2,5h', '10:30 Uhr 2.5h', '10:30 Uhr 2,5h'],
    ['1,22.08', '1,22.08', '1,22.08'],
    ['1,234,56', '1,234,56', '1,234,56'],
    ['1.234,56', '1234.56', '1.234,56'],
    ['1,234.56', '1234.56', '1234.56'],
    ['3,5kg', '3.5kg', '3,5kg'],
    ['1.80', '1.80', '1.80'],
    ['1.234', '1.234', '1.234'],
    ['Brot 1,80 + 1,224.08 + Milch 0,99', 'Brot 1.80 + 1224.08 + Milch 0.99', 'Brot 1,80 + 1224.08 + Milch 0,99']
]) {
    for (const [enabled, text] of [[true, on], [false, off]]) {
        const converted_decimal = enabled && on !== off;
        assert.deepStrictEqual(api.convert_decimal_commas(input, enabled), { text, converted_decimal }, input + ' / ' + enabled);
    }
}

const html = fs.readFileSync('jotsum.html', 'utf8');
// The settings are a sibling of the row hidden in top mode.
assert.match(html, /id="total-position"[^\n]*<\/button>\s*<\/div>\s*<div id="settings-hint">/);
assert.match(html, /id="settings-hint">\s*<button type="button" id="decimals-hint"><\/button> · <button type="button" id="paste-comma-hint"><\/button>/);
assert.doesNotMatch(html, /#(?:settings|decimals|paste-comma)-hint[^{]*\{[^}]*(?:display:\s*none|visibility:\s*hidden|attr\(title\))/);
assert.match(html, /id="decimals-toggle"[^<]*<\/button><\/li>\s*<li><button type="button" id="paste-comma-toggle" aria-pressed="false">Paste 1,80 as 1.80: off<\/button>/);
assert.strictEqual(PASTE_COMMA_STORAGE_KEY, 'jotsum.paste-comma');

// Use real sheet calculation, persistence and insertion with a minimal DOM.
const sheet = Object.setPrototypeOf(mockUiElement('jo-sheet'), api.JoSheet.prototype);
const lines = () => sheet.children.filter(node => node.tagName === 'JO-LINE');
const texts = () => lines().map(line => line.textContent);
sheet.querySelectorAll = lines;
sheet.insertBefore = (node, next) => {
    sheet.children.splice(next ? sheet.children.indexOf(next) : sheet.children.length, 0, node);
    node.parentElement = sheet;
};
const button = mockUiElement('button');
const nodes = { sheet, messages: mockUiElement(), total: mockUiElement(), 'paste-comma-toggle': button };
const decimals_hint = nodes['decimals-hint'] = mockUiElement('button');
const paste_hint = nodes['paste-comma-hint'] = mockUiElement('button');
nodes['decimals-toggle'] = mockUiElement('button');
document.body = mockUiElement('body');
const content = nodes.content = document.body.appendChild(mockUiElement('main'));
nodes['top-total-inner'] = content.appendChild(mockUiElement());
content.appendChild(sheet);
nodes['total-row'] = content.appendChild(mockUiElement());
const settings = nodes['settings-hint'] = content.appendChild(mockUiElement());
settings.appendChild(decimals_hint);
settings.appendChild(paste_hint);
for (const id of ['shortsave-list', 'more-actions', 'more-toggle', 'quick-help', 'quick-help-dialog', 'keyboard-shortcuts']) {
    nodes[id] = mockUiElement();
}
nodes['more-actions'].hidden = true;
const stack = nodes.messages.children;
const listeners = {};
const selection = mockLineSelection();
document.getElementById = id => nodes[id] || null;
document.addEventListener = (name, fn) => { listeners[name] = fn; };
document.createElement = tag => {
    const node = mockUiElement(tag);
    if (tag === 'jo-line') {
        Object.setPrototypeOf(node, api.JoLine.prototype);
        node.appendChild(mockUiElement('#text'));
        node.childNodes = node.children;
        node.dispatchEvent = () => {};
        Object.defineProperty(node, 'parentNode', { get: () => node.parentElement });
    }
    Object.defineProperty(node, 'nextElementSibling', {
        get: () => sheet.children[sheet.children.indexOf(node) + 1] || null
    });
    return node;
};
window.location = new URL('https://example.test/');
window.history = { replaceState: (_state, _title, url) => { window.location = new URL(url); } };

const timers = new Map();
global.setTimeout = (run, delay) => { timers.set(run, delay); return run; };
global.clearTimeout = run => timers.delete(run);
function expire(delay) {
    for (const [run, ms] of [...timers]) {
        if (ms === delay) {
            timers.delete(run);
            run();
        }
    }
}

// Invalid language tags fall back to "no decimal comma" instead of throwing.
for (const locale of ['', 'C', 'en_US']) {
    assert.strictEqual(api.locale_uses_decimal_comma(locale), false);
}

function check_paste_setting(enabled) {
    const value = enabled ? 'on' : 'off';
    assert.strictEqual(button.getAttribute('aria-pressed'), String(enabled));
    assert.strictEqual(button.textContent, 'Paste 1,80 as 1.80: ' + value);
    assert.strictEqual(paste_hint.textContent, enabled ? 'comma → dot' : 'comma kept');
    assert.strictEqual(paste_hint.getAttribute('aria-label'), 'Paste comma to dot: ' + value);
    assert.ok(!paste_hint.title);
}
function check_settings(mode, enabled) {
    check_paste_setting(enabled);
    assert.strictEqual(nodes['decimals-toggle'].textContent, 'Decimals: ' + mode);
    assert.strictEqual(nodes['decimals-toggle'].getAttribute('aria-pressed'), String(mode === 6));
    assert.strictEqual(decimals_hint.textContent, mode === 6 ? '.000000' : '.00');
    assert.strictEqual(decimals_hint.getAttribute('aria-label'), 'Decimals: ' + mode);
    assert.ok(!decimals_hint.title);
}
function click_setting(hint, mode, enabled, message) {
    assert.ok(nodes['more-actions'].hidden);
    hint.focus();
    hint.emit('click');
    check_settings(mode, enabled);
    assert.strictEqual(document.activeElement, hint);
    assert.ok(nodes['more-actions'].hidden);
    assert.strictEqual(stack.length, 1);
    assert.strictEqual(stack[0].className, 'message message-success');
    assert.strictEqual(stack[0].children[1].textContent, message);
    expire(5000);
    assert.strictEqual(stack.length, 0);
}
for (const [locale, enabled] of [['de-DE', true], ['fr-CH', true], ['en-US', false], ['de-CH', false]]) {
    assert.strictEqual(api.locale_uses_decimal_comma(locale), enabled);
    window.navigator.language = locale;
    load_paste_comma();
    check_paste_setting(enabled);
}
const storage = window.localStorage;
assert.strictEqual(storage.getItem(PASTE_COMMA_STORAGE_KEY), null);
toggle_paste_comma();
assert.strictEqual(storage.getItem(PASTE_COMMA_STORAGE_KEY), 'on');
assert.strictEqual(stack.at(-1).className, 'message message-success');
load_paste_comma();
check_paste_setting(true);
toggle_paste_comma();
assert.strictEqual(storage.getItem(PASTE_COMMA_STORAGE_KEY), 'off');
window.navigator.language = 'de-DE';
load_paste_comma();
check_paste_setting(false);
expire(5000);
const get = storage.getItem;
storage.getItem = () => { throw Error('blocked'); };
load_paste_comma();
storage.getItem = get;
check_paste_setting(true);
assert.strictEqual(stack[0].getAttribute('role'), 'alert');
stack[0].children.at(-1).emit('click');

function paste(target, text) {
    target.focus();
    let prevented = false;
    listeners.paste({
        preventDefault() { prevented = true; },
        clipboardData: { getData: type => { assert.strictEqual(type, 'text/plain'); return text; } }
    });
    assert.ok(prevented);
}
function check_caret(line, offset) {
    assert.strictEqual(document.activeElement, line);
    assert.strictEqual(selection.line, line);
    assert.strictEqual(selection.start, offset);
    assert.strictEqual(selection.end, offset);
}
function check_signal(expected) {
    assert.strictEqual(stack.length, 0);
    assert.strictEqual(paste_hint.classList.contains('is-converted'), expected);
    expire(2000);
    assert.ok(!paste_hint.classList.contains('is-converted'));
}
function check_saved(expected, id) {
    assert.deepStrictEqual(texts(), expected);
    assert.deepStrictEqual(JSON.parse(storage.getItem(api.SHEET_STORAGE_KEY)), expected);
    const entries = JSON.parse(storage.getItem(api.STORE_STORAGE_KEY));
    assert.deepStrictEqual(entries.find(entry => entry.id === id).lines, expected);
    assert.strictEqual(api.list_shortsaves().find(entry => entry.active).id, id);
}

(async () => {
    // The stored 'off' wins over the comma locale on startup.
    window.location.search = '?text=1%2C80%0A%0A';
    await window.onload();
    assert.deepStrictEqual(texts(), ['1,80', '', '']);
    api.import_sheet_text('Brot 1,80');
    assert.deepStrictEqual(texts(), ['Brot 1,80']);
    paste(lines()[0], ' + 2,5');
    assert.deepStrictEqual(texts(), ['Brot 1,80 + 2,5']);
    check_caret(lines()[0], 'Brot 1,80 + 2,5'.length);
    check_signal(false);
    check_settings(2, false);

    selection.select(lines()[0], 0, texts()[0].length);
    paste(lines()[0], '1,224.08 + 1,224');
    assert.deepStrictEqual(texts(), ['1224.08 + 1,224']);
    check_signal(false);

    await api.import_sheet_file({ name: 'prices.txt', size: 13, text: async () => '1,224.08\n1,80' });
    check_saved(['1224.08', '1,80'], api.load_store().at(-1).id);
    check_signal(false);

    window.location.search = '?text=12%2C345%2C678%0A%0A1%2C80';
    api.handle_url_params();
    assert.deepStrictEqual(texts(), ['12345678', '', '1,80']);
    check_signal(false);

    api.toggle_total_position();
    assert.ok(document.body.classList.contains('total-top'));
    assert.strictEqual(settings.parentElement, content);
    for (let node = settings; node; node = node.parentElement) {
        assert.ok(!node.hidden);
        assert.notStrictEqual(node, nodes['total-row']);
    }
    click_setting(decimals_hint, 6, false, 'Showing up to 6 decimals');
    click_setting(paste_hint, 6, true, 'Paste 1,80 as 1.80: on');
    assert.strictEqual(storage.getItem(PASTE_COMMA_STORAGE_KEY), 'on');
    assert.strictEqual(storage.getItem(api.DECIMALS_STORAGE_KEY), '6');
    api.toggle_total_position();
    assert.strictEqual(settings.parentElement, content);
    click_setting(decimals_hint, 2, true, 'Showing 2 decimals');
    click_setting(paste_hint, 2, false, 'Paste 1,80 as 1.80: off');

    // The menu still updates the same controls and closes after a selection.
    nodes['more-toggle'].emit('click');
    assert.strictEqual(nodes['more-actions'].hidden, false);
    button.emit('click');
    assert.ok(nodes['more-actions'].hidden);
    check_settings(2, true);
    nodes['more-toggle'].emit('click');
    nodes['decimals-toggle'].emit('click');
    assert.ok(nodes['more-actions'].hidden);
    check_settings(6, true);
    expire(5000);

    selection.select(lines()[0], 0, texts()[0].length);
    paste(lines()[0], '9,008.12 + 12,345,678');
    assert.strictEqual(texts()[0], '9008.12 + 12345678');
    check_signal(false);
    selection.select(lines()[0], 0, texts()[0].length);
    paste(lines()[0], '9,008 + 1,224.08');
    assert.strictEqual(texts()[0], '9.008 + 1224.08');
    check_signal(true);
    api.import_sheet_text('1.234\n1,2,3');
    check_signal(false);
    api.import_sheet_text('  Brot 1,80  \r\n\r\nMilch 0,99\r\n');
    const file_id = api.load_store().at(-1).id;
    check_saved(['  Brot 1.80  ', '', 'Milch 0.99', ''], file_id);
    assert.strictEqual(nodes.total.textContent, '2.79');
    check_signal(true);

    window.location.search = '?text=1.234%2C56%0A%0A%252C';
    api.handle_url_params();
    assert.strictEqual(window.location.search, '');
    check_saved(['1234.56', '', '%2C'], api.load_store().at(-1).id);
    check_signal(true);
    api.handle_url_params();
    assert.deepStrictEqual(texts(), ['1234.56', '', '%2C']);
    check_signal(false);

    api.import_sheet_text('10\n1 + replace + 2\n20');
    const paste_id = api.load_store().at(-1).id;
    selection.select(lines()[1], 4, 11);
    paste(lines()[1], '  \n\t\n');
    assert.strictEqual(texts()[1], '1 + replace + 2');
    paste(lines()[1], '  \n1,5\n\n2,5 + 3,5 + 4,5\n');
    check_saved(['10', '1 + 1.5', '2.5 + 3.5 + 4.5 + 2', '20'], paste_id);
    check_caret(lines()[2], '2.5 + 3.5 + 4.5'.length);
    assert.strictEqual(nodes.total.textContent, '45');
    check_signal(true);

    // The manual fallback replaces only the selection and only converts the paste.
    lines()[1].textContent = '1,80 + old + 4';
    selection.select(lines()[1], 7, 10);
    paste(lines()[1], '1.228,08');
    assert.strictEqual(texts()[1], '1,80 + 1228.08 + 4');
    check_caret(lines()[1], 14);
    check_signal(true);

    // A selection in another line must move before the native edit.
    const fallback = document.execCommand;
    let edits = 0;
    document.execCommand = (command, show_ui, text) => {
        edits++;
        assert.deepStrictEqual([command, show_ui, text], ['insertText', false, ' + 2.5']);
        check_caret(lines()[0], 2);
        lines()[0].textContent += text;
        selection.select(lines()[0], 2 + text.length);
        return true;
    };
    paste(lines()[0], ' + 2,5');
    document.execCommand = fallback;
    assert.strictEqual(edits, 1);
    assert.strictEqual(texts()[0], '10 + 2.5');
    check_caret(lines()[0], 8);
    check_signal(true);

    // Only another decimal conversion restarts a running highlight.
    paste(sheet, '1,80');
    const first_timer = [...timers].find(([, ms]) => ms === 2000)[0];
    paste(sheet, '9,008.12');
    assert.ok(timers.has(first_timer));
    paste(sheet, '1,80');
    assert.ok(!timers.has(first_timer));
    assert.deepStrictEqual(texts().slice(-3), ['1.80', '9008.12', '1.80']);
    check_signal(true);

    lines()[0].textContent = '3,5 + 1,224.08';
    lines()[0].recalculate();
    assert.strictEqual(texts()[0], '3,5 + 1,224.08');
    check_signal(false);
    api.open_shortsave(file_id);
    assert.deepStrictEqual(texts(), ['  Brot 1.80  ', '', 'Milch 0.99', '']);
    check_signal(false);

    const shared = ['Brot 1,80', '', '1.234,56', '1,224.08', '12,345,678'];
    window.location.hash = '#s=' + await api.encode_shared_sheet(shared);
    await window.onload();
    assert.deepStrictEqual(texts(), shared);
    assert.ok(!paste_hint.classList.contains('is-converted'));
    assert.deepStrictEqual(stack.map(node => node.children[1].textContent), ['Shared sheet · not saved here']);
    await api.import_sheet_file({ name: 'prices.txt', size: 4, text: async () => '1,80' });
    check_saved(['1.80'], api.load_store().at(-1).id);
    check_signal(true);
    console.log('Comma conversion, settings, highlights, paste, imports and sharing passed!');
})().catch(error => { console.error(error); process.exitCode = 1; });

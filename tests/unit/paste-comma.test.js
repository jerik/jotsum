const assert = require('assert');
const fs = require('fs');
const api = require('../../jotsum.js');
const { PASTE_COMMA_STORAGE_KEY, load_paste_comma, toggle_paste_comma } = api;

// Expected replacement with the setting on and off, and the original number if embedded.
for (const [input, on, off, from = input] of [
    ['80 * 347.896 - 12 * 3.14 + 1,224.08', '1224.08', '1224.08', '1,224.08'],
    ['1,224.08', '1224.08', '1224.08'],
    ['12,345,678', '12345678', '12345678'],
    ['12,345,678.9', '12345678.9', '12345678.9'],
    ['1,224', '1.224', '1224'],
    ['1.228,08', '1228.08', '1.228,08'],
    ['1,80', '1.80', '1,80'],
    ['1,800', '1.800', '1800'],
    ['1,2,3', '1,2,3', '1,2,3'],
    ['a, b 3', 'a, b 3', 'a, b 3'],
    ['x = 1, y = 2', 'x = 1, y = 2', 'x = 1, y = 2'],
    ['12.5', '12.5', '12.5'],
    ['10:30 Uhr 2,5h', '2.5', '2,5', '2,5'],
    ['1,22.08', '1,22.08', '1,22.08'],
    ['1,234,56', '1,234,56', '1,234,56'],
    ['1.234,56', '1234.56', '1.234,56'],
    ['1,234.56', '1234.56', '1234.56'],
    ['3,5kg', '3.5', '3,5', '3,5'],
    ['1.80', '1.80', '1.80'],
    ['1.234', '1.234', '1.234']
]) {
    for (const [enabled, to] of [[true, on], [false, off]]) {
        const text = input.replace(from, to);
        const changes = from === to ? [] : [{ from, to }];
        assert.deepStrictEqual(api.convert_decimal_commas(input, enabled), { text, changes }, input + ' / ' + enabled);
    }
}
assert.deepStrictEqual(api.convert_decimal_commas('Brot 1,80 + 1,224.08 + Milch 0,99', true), {
    text: 'Brot 1.80 + 1224.08 + Milch 0.99',
    changes: [{ from: '1,80', to: '1.80' }, { from: '1,224.08', to: '1224.08' }, { from: '0,99', to: '0.99' }]
});

const html = fs.readFileSync('jotsum.html', 'utf8');
assert.match(html, /id="settings-hint">\s*<span id="decimals-hint"[^>]+tabindex="0"><\/span> · <span id="paste-comma-hint"[^>]+tabindex="0"><\/span>/);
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
const decimals_hint = nodes['decimals-hint'] = mockUiElement('span');
const paste_hint = nodes['paste-comma-hint'] = mockUiElement('span');
nodes['decimals-toggle'] = mockUiElement('button');
nodes['total-row'] = mockUiElement();
nodes['top-total-inner'] = mockUiElement();
nodes['settings-hint'] = nodes['total-row'].appendChild(mockUiElement());
nodes['settings-hint'].appendChild(decimals_hint);
nodes['settings-hint'].appendChild(paste_hint);
for (const id of ['shortsave-list', 'more-actions', 'more-toggle', 'quick-help', 'quick-help-dialog', 'keyboard-shortcuts']) {
    nodes[id] = mockUiElement();
}
document.body = mockUiElement('body');
const stack = nodes.messages.children;
const listeners = {};
document.getElementById = id => nodes[id] || null;
document.addEventListener = (name, fn) => { listeners[name] = fn; };
document.createElement = tag => {
    const node = mockUiElement(tag);
    if (tag === 'jo-line') {
        Object.setPrototypeOf(node, api.JoLine.prototype);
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
const action = { label: 'Run', run() {} };
const persistent = api.show_message({ tone: 'success', text: 'Persistent', action });
assert.strictEqual(timers.size, 0);
api.show_message({ tone: 'success', text: 'Timed', action, timeout: 123 });
expire(123);
assert.deepStrictEqual(stack, [persistent.node]);
persistent.dismiss();
// An explicit timeout never makes an error disappear by itself.
const sticky_error = api.show_message({ tone: 'error', text: 'Sticky error', timeout: 77 });
assert.strictEqual([...timers.values()].includes(77), false);
sticky_error.dismiss();
// Invalid language tags fall back to "no decimal comma" instead of throwing.
for (const locale of ['', 'C', 'en_US']) {
    assert.strictEqual(api.locale_uses_decimal_comma(locale), false);
}

function check_setting(enabled) {
    assert.strictEqual(button.getAttribute('aria-pressed'), String(enabled));
    assert.strictEqual(button.textContent, 'Paste 1,80 as 1.80: ' + (enabled ? 'on' : 'off'));
    assert.strictEqual(paste_hint.textContent, enabled ? ', → .' : ', kept');
    assert.strictEqual(paste_hint.title, enabled
        ? 'Pasted or imported 1,80 becomes 1.80; 1,224.08 becomes 1224.08. Change it in the ⋯ menu: Paste 1,80 as 1.80.'
        : 'Pasted or imported numbers keep their commas, except English 1,224.08 becomes 1224.08. Change it in the ⋯ menu.');
    assert.strictEqual(paste_hint.getAttribute('aria-label'), paste_hint.title);
}
function check_decimals(mode) {
    assert.strictEqual(decimals_hint.textContent, mode === 6 ? '.000000' : '.00');
    assert.strictEqual(decimals_hint.title, mode === 6
        ? 'Results show up to 6 decimal places (2 with Decimals: 2). Change it in the ⋯ menu.'
        : 'Results show 2 decimal places (up to 6 with Decimals: 6). Change it in the ⋯ menu.');
    assert.strictEqual(decimals_hint.getAttribute('aria-label'), decimals_hint.title);
}
for (const [locale, enabled] of [['de-DE', true], ['fr-CH', true], ['en-US', false], ['de-CH', false]]) {
    assert.strictEqual(api.locale_uses_decimal_comma(locale), enabled);
    window.navigator.language = locale;
    load_paste_comma();
    check_setting(enabled);
}
const storage = window.localStorage;
assert.strictEqual(storage.getItem(PASTE_COMMA_STORAGE_KEY), null);
toggle_paste_comma();
assert.strictEqual(storage.getItem(PASTE_COMMA_STORAGE_KEY), 'on');
assert.strictEqual(stack.at(-1).className, 'message message-success');
load_paste_comma();
check_setting(true);
toggle_paste_comma();
assert.strictEqual(storage.getItem(PASTE_COMMA_STORAGE_KEY), 'off');
window.navigator.language = 'de-DE';
load_paste_comma();
check_setting(false);
expire(5000);
const get = storage.getItem;
storage.getItem = () => { throw Error('blocked'); };
load_paste_comma();
storage.getItem = get;
check_setting(true);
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
async function undo(expected) {
    const notice = stack.at(-1);
    assert.strictEqual(notice.className, 'message message-info');
    assert.strictEqual(notice.children[1].textContent, expected);
    assert.strictEqual(notice.children[2].textContent, 'Undo');
    notice.children[2].emit('click');
    await Promise.resolve();
    assert.ok(!stack.includes(notice));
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
    paste(lines()[0], '2,5');
    assert.deepStrictEqual(texts(), ['2,5']);
    assert.strictEqual(stack.length, 0);
    check_setting(false);
    check_decimals(2);
    assert.ok(!paste_hint.classList.contains('is-converted'));

    paste(lines()[0], '1,224.08 + 1,224');
    assert.deepStrictEqual(texts(), ['1224.08 + 1224']);
    assert.strictEqual(nodes.total.textContent, '2448.08');
    assert.ok(paste_hint.classList.contains('is-converted'));
    expire(2000);
    assert.ok(!paste_hint.classList.contains('is-converted'));
    await undo('Converted 2 numbers: 1,224.08 → 1224.08, 1,224 → 1224');
    assert.deepStrictEqual(texts(), ['1,224.08 + 1,224']);

    await api.import_sheet_file({ name: 'prices.txt', size: 13, text: async () => '1,224.08\n1,80' });
    const english_id = api.load_store().at(-1).id;
    check_saved(['1224.08', '1,80'], english_id);
    assert.ok(paste_hint.classList.contains('is-converted'));
    await undo('Converted 1 number: 1,224.08 → 1224.08');
    check_saved(['1,224.08', '1,80'], english_id);

    window.location.search = '?text=12%2C345%2C678%0A%0A1%2C80';
    api.handle_url_params();
    assert.deepStrictEqual(texts(), ['12345678', '', '1,80']);
    await undo('Converted 1 number: 12,345,678 → 12345678');
    assert.deepStrictEqual(texts(), ['12,345,678', '', '1,80']);
    expire(2000);
    assert.ok(!paste_hint.classList.contains('is-converted'));

    api.toggle_total_position();
    assert.strictEqual(nodes['settings-hint'].parentElement, nodes['top-total-inner']);
    nodes['decimals-toggle'].emit('click');
    check_decimals(6);
    check_setting(false);

    nodes['more-toggle'].emit('click');
    assert.strictEqual(nodes['more-actions'].hidden, false);
    button.emit('click');
    assert.strictEqual(nodes['more-actions'].hidden, true);
    check_setting(true);
    check_decimals(6);
    api.toggle_total_position();
    assert.strictEqual(nodes['settings-hint'].parentElement, nodes['total-row']);
    nodes['decimals-toggle'].emit('click');
    check_decimals(2);
    check_setting(true);
    expire(5000);
    api.import_sheet_text('1.234\n1,2,3');
    assert.strictEqual(stack.length, 0);
    api.import_sheet_text('  Brot 1,80  \r\n\r\nMilch 0,99\r\n');
    assert.ok(paste_hint.classList.contains('is-converted'));
    const file_id = api.load_store().at(-1).id;
    check_saved(['  Brot 1.80  ', '', 'Milch 0.99', ''], file_id);
    assert.strictEqual(nodes.total.textContent, '2.79');
    await undo('Converted 2 numbers: 1,80 → 1.80, 0,99 → 0.99');
    check_saved(['  Brot 1,80  ', '', 'Milch 0,99', ''], file_id);
    assert.strictEqual(nodes.total.textContent, 0);

    window.location.search = '?text=1.234%2C56%0A%0A%252C';
    api.handle_url_params();
    assert.strictEqual(window.location.search, '');
    const url_id = api.load_store().at(-1).id;
    check_saved(['1234.56', '', '%2C'], url_id);
    await undo('Converted 1 number: 1.234,56 → 1234.56');
    check_saved(['1.234,56', '', '%2C'], url_id);
    api.handle_url_params();
    assert.deepStrictEqual(texts(), ['1.234,56', '', '%2C']);
    assert.strictEqual(stack.length, 0);

    api.import_sheet_text('10\nreplace\n20');
    const paste_id = api.load_store().at(-1).id;
    paste(lines()[1], '  \n1,5\n\n2,5 + 3,5 + 4,5\n');
    check_saved(['10', '1.5', '2.5 + 3.5 + 4.5', '20'], paste_id);
    assert.strictEqual(nodes.total.textContent, 42);
    lines()[0].textContent = '11';
    await undo('Converted 4 numbers: 1,5 → 1.5, 2,5 → 2.5, 3,5 → 3.5, …');
    check_saved(['11', '1,5', '2,5 + 3,5 + 4,5', '20'], paste_id);
    assert.strictEqual(nodes.total.textContent, 31);

    // Repeated notices with identical text must undo their own paste.
    paste(sheet, '1,80');
    const first_timer = [...timers].find(([, ms]) => ms === 2000)[0];
    paste(sheet, '1,80');
    assert.ok(!timers.has(first_timer));
    assert.ok(paste_hint.classList.contains('is-converted'));
    expire(2000);
    assert.ok(!paste_hint.classList.contains('is-converted'));
    await undo('Converted 1 number: 1,80 → 1.80');
    assert.deepStrictEqual(texts().slice(-2), ['1.80', '1,80']);
    expire(8000);
    assert.strictEqual(stack.length, 0);
    lines()[0].textContent = '3,5 + 1,224.08';
    lines()[0].recalculate();
    assert.strictEqual(texts()[0], '3,5 + 1,224.08');
    assert.ok(!paste_hint.classList.contains('is-converted'));
    assert.strictEqual(stack.length, 0);

    paste(sheet, '3,5');
    assert.strictEqual(stack.length, 1);
    api.open_shortsave(file_id);
    assert.strictEqual(stack.length, 0);
    assert.deepStrictEqual(texts(), ['  Brot 1,80  ', '', 'Milch 0,99', '']);

    const shared = ['Brot 1,80', '', '1.234,56', '1,224.08', '12,345,678'];
    window.location.hash = '#s=' + await api.encode_shared_sheet(shared);
    await window.onload();
    assert.deepStrictEqual(texts(), shared);
    assert.deepStrictEqual(stack.map(node => node.children[1].textContent), ['Shared sheet · not saved here']);
    await api.import_sheet_file({ name: 'prices.txt', size: 4, text: async () => '1,80' });
    const import_id = api.load_store().at(-1).id;
    check_saved(['1.80'], import_id);
    await undo('Converted 1 number: 1,80 → 1.80');
    check_saved(['1,80'], import_id);
    assert.strictEqual(stack.length, 0);
    console.log('Decimal comma conversion, preferences, paste, imports, sharing and Undo passed!');
})().catch(error => { console.error(error); process.exitCode = 1; });

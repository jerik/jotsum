// Resolve once per page so every storage path, including backups, stays isolated.
const preview_objective = typeof window !== 'undefined' && window.location &&
    /(?:^|\/)preview\/(.+?)\/(?:index\.html)?$/.exec(window.location.pathname);
// Escape branch separators and dots so arbitrary branch names stay distinct.
const storage_namespace = preview_objective ? `jotsum.preview.${encodeURIComponent(preview_objective[1]).replace(/\./g, '%2E')}.` : 'jotsum.';
const SHEET_STORAGE_KEY = storage_namespace + 'sheet';
// Shown instead of the example total where the hint line is not beside it.
const TOTAL_PLACEHOLDER = '—';
const STORE_STORAGE_KEY = storage_namespace + 'sheets';
const DECIMALS_STORAGE_KEY = storage_namespace + 'decimals';
let decimals_mode = '2';
const PASTE_COMMA_STORAGE_KEY = storage_namespace + 'paste-comma';
let paste_comma_enabled = false;
const ACTIVE_STORAGE_KEY = storage_namespace + 'active';
// Set once the legacy keys above have been migrated; they are never read again.
const MIGRATED_STORAGE_KEY = storage_namespace + 'migrated';
// The open sheet belongs to the tab, so it lives in sessionStorage.
const SELECTION_STORAGE_KEY = storage_namespace + 'selected';
// Set while jotsum.sheet holds edits the store could not take (e.g. quota).
// Loading a sheet then leaves that copy alone instead of overwriting it.
const UNSYNCED_STORAGE_KEY = storage_namespace + 'unsynced';
let sheet_copy_unsynced = false;
// True when the marker was already set at page load: jotsum.sheet then holds
// text this tab never showed, and it is backed up before being replaced.
let sheet_copy_inherited = false;
// True for the whole of render_sheet, including its final total.
let rendering_sheet = false;
let active_shortsave_id = null;
let last_editor_lines = null;
let last_editor_sheet_id = null;
let observed_remote_lines = null;
// Undefined until read; stays authoritative in memory when sessionStorage is unavailable.
let tab_selection;
let restoring_sheet = false;
let sheet_id_sequence = 0;

// Shared fragments stay outside every persistence path until explicitly saved.
let shared_preview = false;
let shared_preview_lines = null;

// The live region exists before any message is announced. No message moves focus.
const messages = [];
function show_message({ tone = 'info', text, action, timeout }) {
    const existing = messages.find(message => message.text === text);
    // Identical conversion notices can have different Undo targets.
    if (existing && !(action && timeout)) { existing.restart(); return existing; }
    const container = document.getElementById('messages');
    const node = document.createElement('section');
    node.className = 'message message-' + tone;
    node.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    const icon = document.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = { success: '✓', info: 'ⓘ', warning: '⚠', error: '!' }[tone];
    icon.className = 'message-icon';
    const wording = document.createElement('span');
    wording.className = 'message-text';
    wording.textContent = text;
    node.appendChild(icon);
    node.appendChild(wording);
    let timer, started, remaining, hovered = false, focused = false;
    // Errors stay until dismissed, whatever timeout a caller passes.
    const duration = tone === 'error' ? 0 : timeout ?? (tone === 'success' && !action ? 5000 : 0);
    const handle = { text, tone, node, dismiss() {
        clearTimeout(timer);
        const index = messages.indexOf(handle);
        if (index < 0) return;
        messages.splice(index, 1);
        node.parentElement.removeChild(node);
    }, restart() {
        clearTimeout(timer);
        remaining = duration;
        started = undefined;
        resume();
    } };
    function resume() {
        if (!remaining || hovered || focused) return;
        started = Date.now();
        timer = setTimeout(() => handle.dismiss(), remaining);
    }
    function pause() {
        clearTimeout(timer);
        if (started !== undefined) remaining = Math.max(1, remaining - (Date.now() - started));
        started = undefined;
    }
    node.addEventListener('mouseenter', () => { pause(); hovered = true; });
    node.addEventListener('mouseleave', () => { hovered = false; resume(); });
    node.addEventListener('focusin', () => { pause(); focused = true; });
    node.addEventListener('focusout', event => {
        if (node.contains(event.relatedTarget)) return;
        focused = false; resume();
    });
    if (action) {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'btn message-action'; button.textContent = action.label;
        button.addEventListener('click', async () => {
            try {
                if (await action.run() !== false) handle.dismiss();
            } catch (error) {
                // Keep the message available when its action could not complete.
            }
        });
        node.appendChild(button);
    }
    const dismiss = document.createElement('button');
    dismiss.type = 'button'; dismiss.className = 'message-dismiss'; dismiss.textContent = '×';
    dismiss.setAttribute('aria-label', 'Dismiss'); dismiss.title = 'Dismiss (Esc)';
    dismiss.addEventListener('click', () => handle.dismiss());
    node.appendChild(dismiss);
    if (messages.length === 3) (messages.find(message => message.tone === 'success') || messages[0]).dismiss();
    messages.push(handle);
    container.appendChild(node);
    handle.restart();
    return handle;
}

const failed_storage_keys = new Set();
function storage_write(method, key, value) {
    try {
        window.localStorage[method](key, value);
        failed_storage_keys.delete(key);
    } catch (error) {
        if (!failed_storage_keys.size) show_message({ tone: 'error',
            text: "Couldn't save in this browser. Export to keep a copy.",
            action: { label: 'Export', run: () => { export_sheet(); return false; } } });
        failed_storage_keys.add(key);
        throw error;
    }
}

let preview_message, remote_message, file_message;
function sharing_notice(text, tone = 'error') { return show_message({ tone, text }); }

function base64url(bytes) {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function encode_shared_sheet(lines) {
    const bytes = new TextEncoder().encode(lines.join('\n'));
    const plain = base64url(bytes);
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const compressed = base64url(new Uint8Array(await new Response(stream).arrayBuffer()));
    return compressed.length < plain.length ? '1d.' + compressed : '1u.' + plain;
}

async function decode_shared_sheet(encoded) {
    if (encoded.length > 64 * 1024 || !/^1[du]\.[A-Za-z0-9_-]*$/.test(encoded)) throw new Error('Invalid shared sheet');
    const payload = encoded.slice(3);
    if (payload.length % 4 === 1) throw new Error('Invalid base64');
    const bytes = Uint8Array.from(atob(payload.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    if (base64url(bytes) !== payload) throw new Error('Invalid base64');
    let stream = new Blob([bytes]).stream();
    if (encoded.startsWith('1d.')) stream = stream.pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = stream.getReader();
    const chunks = [];
    let size = 0;
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            size += value.length;
            if (size > 256 * 1024) throw new Error('Shared sheet is too large');
            chunks.push(value);
        }
    } finally {
        await reader.cancel().catch(() => {});
    }
    const decoded = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { decoded.set(chunk, offset); offset += chunk.length; }
    const lines = new TextDecoder('utf-8', { fatal: true }).decode(decoded).split('\n');
    if (lines.length > 2000) throw new Error('Too many lines');
    return lines;
}

async function share_sheet() {
    try {
        const lines = Array.from(document.getElementById('sheet').querySelectorAll('jo-line'), line => line.textContent);
        const url = window.location.origin + window.location.pathname + '#s=' + await encode_shared_sheet(lines);
        await window.navigator.clipboard.writeText(url);
        sharing_notice('Link copied. Anyone with it can open this snapshot.' +
            (url.length > 2000 ? ' The URL is longer than 2000 characters; some messengers may cut it.' : ''), 'success');
    } catch (error) {
        sharing_notice('Could not copy the shared sheet link.');
    }
}

function leave_shared_preview() {
    shared_preview = false;
    shared_preview_lines = null;
    if (preview_message) preview_message.dismiss();
    const url = new URL(window.location.href);
    if (url.hash.startsWith('#s=')) {
        url.hash = '';
        window.history.replaceState(null, '', url);
    }
}

function save_shared_sheet() {
    if (!shared_preview || !shared_preview_lines) return;
    leave_shared_preview();
    const sheet = document.getElementById('sheet');
    const lines = Array.from(sheet.querySelectorAll('jo-line'), line => line.textContent);
    const store = load_store();
    set_active_shortsave(new_sheet_id());
    store.push({ id: active_shortsave_id, lines });
    save_store(store, active_shortsave_id);
    sheet.update_total();
}

async function open_shared_fragment() {
    shared_preview = true;
    shared_preview_lines = null;
    active_shortsave_id = null;
    try {
        const lines = await decode_shared_sheet(window.location.hash.slice(3));
        shared_preview_lines = lines;
        render_sheet(lines);
        preview_message = show_message({ tone: 'info', text: 'Shared sheet · not saved here',
            action: { label: 'Save to my sheets', run: save_shared_sheet } });
    } catch (error) {
        const sheet = document.getElementById('sheet');
        while (sheet.firstChild) sheet.removeChild(sheet.firstChild);
        sharing_notice('Could not open shared sheet: invalid or oversized link. Try a fresh link; the limit is 256 KiB and 2000 lines.');
    }
}

function sheet_name(lines) {
    const first = lines.find(line => line.trim() !== '');
    if (first === undefined) return 'Untitled';
    const text = first.trim();
    return classify_line(text).type === 'heading' ? text.replace(/^#+\s*/, '').trim() || 'Untitled' : text;
}

function new_sheet_id() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    // The counter also distinguishes calls within the same millisecond.
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${++sheet_id_sequence}`;
}

// Keep unreadable entries verbatim and retain failed writes in memory.
let store_memory = [];
let store_pending = false;
let pending_mutations = new Map();
let store_initialized = false;
let store_invalid = [];
let store_backups = new Map();
let store_unreadable = false;
let migration_pending = false;
// True while the migration could not read the legacy keys.
let legacy_unread = false;

function readable_entry(entry) {
    return entry && typeof entry.id === 'string' && Array.isArray(entry.lines) &&
        entry.lines.every(line => typeof line === 'string');
}

function read_store() {
    store_unreadable = false;
    const raw = window.localStorage.getItem(STORE_STORAGE_KEY);
    if (raw === null) return null;
    try {
        const entries = JSON.parse(raw);
        if (Array.isArray(entries)) return entries;
    } catch (error) {
        // Preserve the original text before replacing an unreadable store.
    }
    store_unreadable = true;
    if (!store_backups.has(raw)) {
        store_backups.set(raw, STORE_STORAGE_KEY + '.broken.' + new Date().toISOString() + '.' + new_sheet_id());
        console.warn('Unreadable shortsave store; preserving a backup.');
    }
    return [];
}

function load_store() {
    try {
        const entries = read_store();
        // Corrupt JSON is not evidence that the previously readable sheets vanished.
        if (!store_unreadable) {
            store_invalid = (entries || []).filter(entry => !readable_entry(entry));
            store_memory = (entries || []).filter(readable_entry);
        }
        store_memory = apply_pending_mutations(store_memory);
        if (!store_initialized) {
            store_initialized = true;
            migrate_legacy_sheet();
        }
    } catch (error) {
        // Reads can fail independently of writes. Keep the current sheet usable.
    }
    return store_memory.map(entry => ({ ...entry, lines: [...entry.lines] }));
}

function same_lines(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}

// One-time transition from the single-sheet keys. Afterwards neither legacy key
// is read again, so stale legacy data can neither copy nor restore a sheet.
// A failed read leaves the migration open: no marker is written, and
// jotsum.sheet is not touched until a retry has read it (see update_total).
// Only the first attempt during page load picks the sheet to open.
function migrate_legacy_sheet(select = true) {
    legacy_unread = true;
    if (window.localStorage.getItem(MIGRATED_STORAGE_KEY) !== null) {
        legacy_unread = false;
        return;
    }
    const raw = window.localStorage.getItem(SHEET_STORAGE_KEY);
    const legacy_active = select ? window.localStorage.getItem(ACTIVE_STORAGE_KEY) : null;
    legacy_unread = false;
    let legacy = null;
    try { legacy = JSON.parse(raw); } catch (error) {}
    let match = null;
    let copied = false;
    if (Array.isArray(legacy) && legacy.every(line => typeof line === 'string') &&
        legacy.some(line => line.trim())) {
        match = store_memory.find(entry => same_lines(entry.lines, legacy));
        if (!match) {
            match = { id: new_sheet_id(), lines: legacy };
            store_memory.push(match);
            copied = true;
        }
    }
    if (select) {
        if (!match) match = store_memory.find(entry => entry.id === legacy_active);
        const own = read_tab_selection();
        if (match && !store_memory.some(entry => entry.id === own)) set_active_shortsave(match.id);
    }
    // The marker follows the store write, so a failed write retries the migration.
    migration_pending = true;
    if (!copied) write_migration_marker();
    else if (store_unreadable) {
        pending_mutations.set(match.id, match);
        store_pending = true;
    }
    else save_store(store_memory, match.id);
}

function retry_legacy_migration() {
    try {
        load_store();
        migrate_legacy_sheet(false);
    } catch (error) {
        // Still unreadable; jotsum.sheet stays as it is.
    }
}

function write_migration_marker() {
    try {
        storage_write('setItem', MIGRATED_STORAGE_KEY, '1');
        migration_pending = false;
    } catch (error) {
        // Retried after the next successful store write.
    }
}

function notify_shortsaves() {
    if (typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new Event('shortsaves-changed'));
    }
}

// A null replacement records a deletion even though no entry remains in memory.
function apply_pending_mutations(entries) {
    const merged = entries.slice();
    for (const [id, replacement] of pending_mutations) {
        const index = merged.findIndex(entry => entry.id === id);
        if (replacement) {
            if (index < 0) merged.push(replacement);
            else merged[index] = replacement;
        } else if (index >= 0) merged.splice(index, 1);
    }
    return merged;
}

function save_store(store, sheet_id) {
    let saved = false;
    const ids = sheet_id === undefined ? store.map(entry => entry.id) : [sheet_id];
    for (const id of ids) {
        const entry = store.find(entry => entry.id === id);
        pending_mutations.set(id, entry ? { ...entry, lines: [...entry.lines] } : null);
    }
    store_pending = true;
    store_memory = sheet_id === undefined ? store.map(entry => ({ ...entry, lines: [...entry.lines] })) : apply_pending_mutations(store_memory);
    try {
        // Check again: another tab may have replaced the value since our read.
        const entries = read_store();
        if (!store_unreadable) {
            store_invalid = (entries || []).filter(entry => !readable_entry(entry));
            if (sheet_id !== undefined) store_memory = apply_pending_mutations((entries || []).filter(readable_entry));
        }
        for (const [raw, key] of store_backups) {
            storage_write('setItem', key, raw);
            store_backups.delete(raw);
        }
        storage_write('setItem', STORE_STORAGE_KEY, JSON.stringify([...store_memory, ...store_invalid]));
        saved = true;
        pending_mutations.clear();
        store_pending = false;
        if (migration_pending) write_migration_marker();
    } catch (error) {
        // Retry on the next save, including any backup that still needs writing.
    }
    notify_shortsaves();
    return saved;
}

function handle_store_change(event) {
    if (event.key !== STORE_STORAGE_KEY && event.key !== null) return;
    if (event.storageArea && event.storageArea !== window.localStorage) return;
    try {
        const entries = read_store() || [];
        if (!store_unreadable) {
            store_invalid = entries.filter(entry => !readable_entry(entry));
            if (active_shortsave_id) {
                const entry = entries.find(entry => readable_entry(entry) && entry.id === active_shortsave_id);
                const lines = entry ? entry.lines : null;
                if (!same_lines(observed_remote_lines, lines)) {
                    observed_remote_lines = lines && [...lines];
                    show_remote_change_notice(!entry);
                }
            }
        }
        // Storage events refresh the sidebar, never the open editor or selection.
        notify_shortsaves();
    } catch (error) {
        // An unavailable store must not discard edits in this tab.
    }
}

// The notice never changes editor content or the tab's sheet association.
function close_remote_change_notice() {
    if (remote_message) remote_message.dismiss();
}

function show_remote_change_notice(deleted) {
    close_remote_change_notice();
    remote_message = show_message({ tone: 'warning', text: deleted
        ? 'Changed in another window. This sheet was deleted. Reload opens a new, empty sheet. If you keep typing, this sheet comes back with your text.'
        : 'Changed in another window. Reload shows the latest saved version. If you keep typing, your text replaces the other change.',
        action: { label: 'Reload', run: reload_remote_sheet } });
}

function reload_remote_sheet() {
    try {
        // Reload explicitly abandons this sheet's failed local write. Read the
        // persisted snapshot before dropping it, without overlaying mutations.
        const entries = read_store() || [];
        if (store_unreadable) return false;
        const entry = entries.find(entry => readable_entry(entry) && entry.id === active_shortsave_id);
        pending_mutations.delete(active_shortsave_id);
        store_pending = pending_mutations.size > 0;
        store_invalid = entries.filter(entry => !readable_entry(entry));
        store_memory = apply_pending_mutations(entries.filter(readable_entry));
        if (entry) {
            clear_text_url();
            set_active_shortsave(entry.id);
            render_sheet(entry.lines);
        } else new_sheet();
    } catch (error) {
        // Keep the editor and notice when the saved snapshot cannot be read.
        return false;
    }
}

function read_tab_selection() {
    if (tab_selection !== undefined) return tab_selection;
    try {
        tab_selection = window.sessionStorage ? window.sessionStorage.getItem(SELECTION_STORAGE_KEY) : null;
    } catch (error) {
        tab_selection = null;
    }
    return tab_selection;
}

function set_active_shortsave(id) {
    close_remote_change_notice();
    active_shortsave_id = id;
    tab_selection = id;
    try {
        if (id) window.sessionStorage.setItem(SELECTION_STORAGE_KEY, id);
        else window.sessionStorage.removeItem(SELECTION_STORAGE_KEY);
    } catch (error) {
        // Keep the in-memory selection when sessionStorage is unavailable.
    }
    // Objective previews still mirror the selection: the preview isolation test
    // asserts this key. It is never read after the migration. The app's own
    // jotsum.active is never written.
    if (!preview_objective) return;
    try {
        if (id) storage_write('setItem', ACTIVE_STORAGE_KEY, id);
        else storage_write('removeItem', ACTIVE_STORAGE_KEY);
    } catch (error) {
        // The mirror is informational only.
    }
}

function persist_shortsave(lines) {
    if (restoring_sheet) return;
    // Focus, blur and navigation keys recalculate without editing. They must
    // not overwrite a foreign save or resurrect a remotely deleted sheet.
    const unchanged = last_editor_sheet_id === active_shortsave_id &&
        same_lines(last_editor_lines, lines);
    last_editor_lines = [...lines];
    last_editor_sheet_id = active_shortsave_id;
    const importing = rendering_sheet && !active_shortsave_id && lines.some(line => line.trim());
    if (!importing && (rendering_sheet || unchanged) && !store_pending) return;
    const store = load_store();
    if (!active_shortsave_id && !lines.some(line => line.trim())) return;
    let entry = store.find(entry => entry.id === active_shortsave_id);
    if (!entry) {
        entry = { id: active_shortsave_id || new_sheet_id(), lines };
        store.push(entry);
        if (active_shortsave_id !== entry.id) set_active_shortsave(entry.id);
    } else {
        entry.lines = lines;
    }
    last_editor_sheet_id = entry.id;
    if (save_store(store, entry.id)) {
        observed_remote_lines = [...lines];
        close_remote_change_notice();
    }
}

// Preferences belong to this browser, never to sheet content or exports.
function load_decimals() {
    decimals_mode = '2';
    try {
        const stored = window.localStorage.getItem(DECIMALS_STORAGE_KEY);
        if (stored === '6' || stored === 'all') decimals_mode = '6';
        if (stored === 'all') {
            // Migrate the old display preference without a confirmation message.
            try { window.localStorage.setItem(DECIMALS_STORAGE_KEY, '6'); }
            catch (error) { /* Keep the migrated preference usable in memory. */ }
        }
    } catch (error) {
        show_message({ tone: 'error', text: "Couldn't read decimals setting in this browser." });
    }
    update_decimals_button();
}

function update_setting_hint(id, text, explanation) {
    const hint = ui_element(id);
    if (!hint) return;
    hint.textContent = text;
    hint.title = explanation;
    hint.setAttribute('aria-label', explanation);
}

function update_decimals_button() {
    update_setting_hint('decimals-hint', decimals_mode === '6' ? '.000000' : '.00', decimals_mode === '6'
        ? 'Results show up to 6 decimal places (2 with Decimals: 2). Change it in the ⋯ menu.'
        : 'Results show 2 decimal places (up to 6 with Decimals: 6). Change it in the ⋯ menu.');
    const button = ui_element('decimals-toggle');
    if (!button) return;
    button.textContent = 'Decimals: ' + decimals_mode;
    button.setAttribute('aria-pressed', String(decimals_mode === '6'));
}

function toggle_decimals() {
    set_more_open(false);
    decimals_mode = decimals_mode === '2' ? '6' : '2';
    try { storage_write('setItem', DECIMALS_STORAGE_KEY, decimals_mode); }
    catch (error) { /* Keep the display usable when persistence fails. */ }
    update_decimals_button();
    const sheet = document.getElementById('sheet');
    if (sheet && sheet.update_total) sheet.update_total(true);
    render_shortsave_list();
    show_message({ tone: 'success', text: decimals_mode === '6' ? 'Showing up to 6 decimals' : 'Showing 2 decimals' });
}

function locale_uses_decimal_comma(locale) {
    // An invalid language tag throws a RangeError; fall back to "no comma".
    try {
        return new Intl.NumberFormat(locale).formatToParts(1.5)
            .some(part => part.type === 'decimal' && part.value === ',');
    } catch (error) {
        return false;
    }
}

function load_paste_comma() {
    let stored;
    try {
        stored = window.localStorage.getItem(PASTE_COMMA_STORAGE_KEY);
    } catch (error) {
        show_message({ tone: 'error', text: "Couldn't read paste setting in this browser." });
    }
    paste_comma_enabled = stored === 'on' || (stored !== 'off' && locale_uses_decimal_comma(window.navigator.language));
    update_paste_comma_button();
}

function update_paste_comma_button() {
    update_setting_hint('paste-comma-hint', paste_comma_enabled ? ', → .' : ', kept', paste_comma_enabled
        ? 'Pasted or imported 1,80 becomes 1.80; 1,224.08 becomes 1224.08. Change it in the ⋯ menu: Paste 1,80 as 1.80.'
        : 'Pasted or imported numbers keep their commas, except English 1,224.08 becomes 1224.08. Change it in the ⋯ menu.');
    const button = ui_element('paste-comma-toggle');
    if (!button) return;
    button.textContent = 'Paste 1,80 as 1.80: ' + (paste_comma_enabled ? 'on' : 'off');
    button.setAttribute('aria-pressed', String(paste_comma_enabled));
}

function toggle_paste_comma() {
    set_more_open(false);
    paste_comma_enabled = !paste_comma_enabled;
    const value = paste_comma_enabled ? 'on' : 'off';
    try { storage_write('setItem', PASTE_COMMA_STORAGE_KEY, value); }
    catch (error) { /* Keep the setting usable in memory. */ }
    update_paste_comma_button();
    show_message({ tone: 'success', text: 'Paste 1,80 as 1.80: ' + value });
}

function round_for_display(num) {
    if (decimals_mode === '6') {
        if (!Number.isFinite(num)) return num;
        const trim = value => value.replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');
        const [coefficient, exponent = '0'] = String(Math.abs(num)).split('e');
        const shifted = Number(coefficient + 'e' + (Number(exponent) + 6));
        if (shifted > Number.MAX_SAFE_INTEGER) return trim(num.toFixed(6));
        // Round the magnitude so ties on either side go away from zero.
        const value = Number(String(Math.round(shifted)) + 'e-6') * Math.sign(num);
        return value === 0 ? 0 : trim(value.toFixed(6));
    }
    if (num % 1 !== 0 && Number.isFinite(num)) {
        // Shift the decimal string, avoiding binary multiplication errors at
        // half cents. Round the magnitude so negative ties go away from zero.
        const [coefficient, exponent = '0'] = String(Math.abs(num)).split('e');
        const shifted = Number(coefficient + 'e' + (Number(exponent) + 2));
        // Beyond safe integers, shifting loses cents; doubles this large
        // cannot land on half-cent ties, so native formatting is exact.
        if (Math.abs(shifted) > Number.MAX_SAFE_INTEGER) return num.toFixed(2);
        const rounded = Math.round(shifted);
        const value = Number(String(rounded) + 'e-2') * Math.sign(num);
        return value === 0 ? 0 : value.toFixed(2);
    }
    return num === 0 ? 0 : num;
}

// The total shown under a sheet, as text, or null if no line contributes a
// number. Text, headings and error lines evaluate to 0 too, so a 0 alone
// cannot tell an empty sheet from numbers that cancel out.
function sheet_total(lines) {
    const { total, counted } = evaluate_sheet(lines);
    return counted.some(Boolean) ? String(JoSheet.prototype.round.call(JoSheet.prototype, total)) : null;
}

function list_shortsaves() {
    // The total is derived for display only and never written to the store.
    return load_store().map(entry => ({
        ...entry, name: sheet_name(entry.lines), active: entry.id === active_shortsave_id,
        total: sheet_total(entry.lines)
    }));
}

function mark_sheet_copy_unsynced(unsynced) {
    if (unsynced === sheet_copy_unsynced) return;
    try {
        if (unsynced) storage_write('setItem', UNSYNCED_STORAGE_KEY, '1');
        else storage_write('removeItem', UNSYNCED_STORAGE_KEY);
        sheet_copy_unsynced = unsynced;
    } catch (error) {
        // Retried with the next edit.
    }
}

// Moves the newer jotsum.sheet text a reload did not show to a backup key,
// so the open content can be written without losing it. False if that failed.
function backup_sheet_copy() {
    try {
        const raw = window.localStorage.getItem(SHEET_STORAGE_KEY);
        if (raw !== null) {
            storage_write('setItem', SHEET_STORAGE_KEY + '.unsynced.' + new Date().toISOString() + '.' + new_sheet_id(), raw);
            console.warn('jotsum.sheet held text the store never received; preserving a backup.');
        }
        sheet_copy_inherited = false;
        return true;
    } catch (error) {
        return false;
    }
}

function render_sheet(lines) {
    messages.filter(message => message.dismiss_on_sheet_change).forEach(message => message.dismiss());
    observed_remote_lines = active_shortsave_id ? [...lines] : null;
    const sheet = document.getElementById('sheet');
    rendering_sheet = true;
    restoring_sheet = true;
    try {
        while (sheet.firstChild) sheet.removeChild(sheet.firstChild);
        if (lines.length) lines.forEach(line => add_calc_line(line));
        else add_example_hint_line();
    } finally {
        restoring_sheet = false;
    }
    try {
        sheet.update_total();
    } finally {
        rendering_sheet = false;
    }
}

function new_sheet() {
    if (shared_preview) leave_shared_preview();
    set_active_shortsave(null);
    reset_sheet();
}

function open_shortsave(id) {
    if (shared_preview) leave_shared_preview();
    const entry = load_store().find(entry => entry.id === id);
    if (!entry) return;
    clear_text_url();
    set_active_shortsave(id);
    render_sheet(entry.lines);
}

const MAX_IMPORT_BYTES = 256 * 1024;
const MAX_IMPORT_LINES = 2000;

function sheet_export(lines) {
    // Collapse whitespace first so a tab run becomes one '_' like a space run.
    const name = sheet_name(lines).replace(/\s+/g, ' ').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_')
        .replace(/[. ]+$/, '') || 'Untitled';
    // Windows device names are reserved even with a .txt extension.
    const safe_name = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? '_' + name : name;
    return { text: lines.join('\n'), filename: safe_name.replace(/\s+/g, '_') + '.txt' };
}

function export_sheet() {
    const lines = Array.from(document.getElementById('sheet').querySelectorAll('jo-line'))
        .map(line => line.textContent);
    const { text, filename } = sheet_export(lines);
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Give the browser time to start the download before releasing its URL.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function import_notice(text) {
    if (file_message) file_message.dismiss();
    if (text) file_message = show_message({ tone: 'error', text });
}

function convert_decimal_commas(text, comma_is_decimal) {
    const changes = [];
    // Match each number in full so malformed groups never convert in part.
    const pattern = /(?<![\d.,])\d+(?:[.,]\d+)+(?![\d,]|\.\d)/g;
    const english = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
    const decimal_comma = /^(?:\d{1,3}(?:\.\d{3})+|\d+),\d+$/;
    const converted = text.replace(pattern, from => {
        // Only a single group without a decimal point fits both formats.
        const as_decimal = comma_is_decimal && decimal_comma.test(from);
        let to;
        if (english.test(from) && !as_decimal) {
            to = from.replace(/,/g, '');
        } else if (as_decimal) {
            to = from.replace(/\./g, '').replace(',', '.');
        } else {
            return from;
        }
        changes.push({ from, to });
        return to;
    });
    return { text: converted, changes };
}

function incoming_lines(text, drop_blanks = false) {
    function split(value) {
        const lines = value.split('\n');
        return drop_blanks ? lines.filter(line => line.trim() !== '') : lines;
    }
    const input = convert_decimal_commas(text, paste_comma_enabled);
    return { lines: split(input.text), changes: input.changes, originals: input.changes.length ? split(text) : [] };
}

let paste_hint_timer;
function show_conversion_notice({ changes, lines, originals }, targets) {
    if (!changes.length) return;
    const hint = ui_element('paste-comma-hint');
    if (hint) {
        clearTimeout(paste_hint_timer);
        hint.classList.add('is-converted');
        paste_hint_timer = setTimeout(() => hint.classList.remove('is-converted'), 2000);
    }
    const sheet = document.getElementById('sheet');
    const written = targets || sheet.querySelectorAll('jo-line');
    const pairs = changes.slice(0, 3).map(({ from, to }) => from + ' → ' + to);
    if (changes.length > 3) pairs.push('…');
    const text = `Converted ${changes.length} number${changes.length === 1 ? '' : 's'}: ${pairs.join(', ')}`;
    function undo() {
        // Keep later edits and any lines inserted between the pasted ones.
        written.forEach((line, i) => {
            if (lines[i] !== originals[i] && line.textContent === lines[i]) line.textContent = originals[i];
        });
        sheet.update_total();
    }
    const notice = show_message({ tone: 'info', text, action: { label: 'Undo', run: undo }, timeout: 8000 });
    notice.dismiss_on_sheet_change = true;
}

function import_sheet_text(text) {
    // Validate everything before touching storage, selection or editor content.
    if (new Blob([text]).size > MAX_IMPORT_BYTES || text.split('\n').length > MAX_IMPORT_LINES) {
        import_notice('Import rejected: files must be at most 256 KiB and 2000 lines.');
        return false;
    }
    const input = incoming_lines(text.replace(/\r\n/g, '\n'));
    const lines = input.lines;
    if (shared_preview) leave_shared_preview();
    const entry = { id: new_sheet_id(), lines };
    const store = load_store();
    store.push(entry);
    save_store(store, entry.id);
    clear_text_url();
    set_active_shortsave(entry.id);
    render_sheet(lines);
    import_notice('');
    show_conversion_notice(input);
    return true;
}

async function import_sheet_file(file) {
    if (!file) return false;
    if (!/\.txt$/i.test(file.name) && file.type !== 'text/plain') {
        import_notice('Import rejected: choose a .txt file.');
        return false;
    }
    if (file.size > MAX_IMPORT_BYTES) {
        import_notice('Import rejected: files must be at most 256 KiB and 2000 lines.');
        return false;
    }
    let text;
    try {
        text = await file.text();
    } catch (error) {
        import_notice('The file could not be read. Please try again.');
        return false;
    }
    return import_sheet_text(text);
}

function init_sheet_files() {
    const picker = document.getElementById('import-file');
    const import_button = document.getElementById('import-sheet');
    const export_button = document.getElementById('export-sheet');
    const sheet = document.getElementById('sheet');
    if (!picker || typeof picker.addEventListener !== 'function') return;
    import_button.addEventListener('click', () => picker.click());
    export_button.addEventListener('click', export_sheet);
    picker.addEventListener('change', () => {
        const file = picker.files[0];
        picker.value = '';
        void import_sheet_file(file);
    });
    sheet.addEventListener('dragover', event => {
        if (Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
    });
    sheet.addEventListener('drop', event => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        if (event.dataTransfer.files.length !== 1) {
            import_notice('Import rejected: drop one .txt file at a time.');
            return;
        }
        void import_sheet_file(event.dataTransfer.files[0]);
    });
}

function delete_shortsave(id, on_close) {
    const entry = load_store().find(entry => entry.id === id);
    const dialog = ui_element('delete-sheet-dialog');
    if (!entry || !dialog || dialog.onclose) return;
    ui_element('delete-sheet-description').textContent = `Delete “${sheet_name(entry.lines)}”?`;
    dialog.returnValue = '';
    dialog.onclose = () => {
        dialog.onclose = null;
        if (dialog.returnValue === 'delete' && load_store().some(entry => entry.id === id)) {
            if (active_shortsave_id === id) new_sheet();
            save_store([], id);
        }
        if (on_close) on_close();
    };
    dialog.showModal();
}

function clear_text_url() {
    const url = new URL(window.location.href);
    url.searchParams.delete('text');
    window.history.replaceState(null, '', url);
}

class JoSheet extends HTMLElement {
    constructor() {
        super();
        this.addEventListener('keyup', this.update_total);
        this.addEventListener('line-deleted', this.update_total);
        this.addEventListener('line-added', this.update_total);
    }

    update_total(display_only = false) {
        if (shared_preview && shared_preview_lines && !rendering_sheet &&
            !same_lines(shared_preview_lines, Array.from(this.querySelectorAll('jo-line'), line => line.textContent))) {
            save_shared_sheet();
        }
        const lines = Array.from(this.querySelectorAll('jo-line'));
        const texts = lines.map(line => line.textContent.trim());
        const { sums, types, total, errors } = evaluate_sheet(texts);

        lines.forEach((line, i) => {
            const type = types[i];
            const error = errors[i];
            // While a line is actively being edited it is routinely broken
            // for a moment (e.g. "5 +"), so no error is shown for it - flicker
            // would be unbearable.
            const is_active = line.classList.contains('is-active');
            // The example hint only stands as long as the line is untouched
            // and empty. It is illustrative, so it never enters any sum.
            const show_hint = !!line.getAttribute('data-placeholder') && texts[i] === '';
            if (show_hint) {
                line.classList.add('is-placeholder');
            } else {
                line.classList.remove('is-placeholder');
            }

            line.classList.remove('is-definition', 'is-separator', 'is-heading');
            if (type === 'definition') {
                line.classList.add('is-definition');
            } else if (type === 'separator') {
                line.classList.add('is-separator');
            } else if (type === 'heading') {
                line.classList.add('is-heading');
            }

            const sumElement = line.nextElementSibling;
            const show_error = !!error && !is_active;

            if (show_error) {
                line.classList.add('is-error');
                line.setAttribute('title', error.message);
            } else {
                line.classList.remove('is-error');
                line.removeAttribute('title');
            }

            if (sumElement && sumElement.tagName === 'JO-SUM') {
                if (show_error) {
                    sumElement.classList.add('is-error');
                    sumElement.textContent = '?';
                    // The "?" is what anyone points at, so it carries the
                    // explanation too - not just the line.
                    sumElement.setAttribute('title', error.message);
                } else if (show_hint) {
                    sumElement.classList.remove('is-error');
                    sumElement.removeAttribute('title');
                    sumElement.textContent = line.getAttribute('data-placeholder-sum');
                } else {
                    sumElement.classList.remove('is-error');
                    sumElement.removeAttribute('title');
                    sumElement.textContent = this.round(sums[i]);
                }

                if (show_hint) {
                    sumElement.classList.add('is-placeholder');
                } else {
                    sumElement.classList.remove('is-placeholder');
                }

                if (type === 'definition') {
                    sumElement.classList.add('is-definition');
                } else {
                    sumElement.classList.remove('is-definition');
                }
                if (type === 'separator') {
                    sumElement.classList.add('is-muted');
                } else {
                    sumElement.classList.remove('is-muted');
                }
            }
        });

        // A lone hint line would otherwise read "7" next to a total of 0,
        // which looks broken. Show the illustrative total, greyed out.
        const hint_only = lines.length === 1 && lines[0].classList.contains('is-placeholder');
        const total_element = document.getElementById('total');
        if (hint_only) {
            const hint = lines[0].getAttribute('data-placeholder-sum');
            total_element.setAttribute('data-placeholder-sum', hint);
            total_element.textContent = total_element.parentElement?.id === 'top-total-copy' ? TOTAL_PLACEHOLDER : hint;
            total_element.classList.add('is-placeholder');
        } else {
            total_element.textContent = this.round(total);
            total_element.classList.remove('is-placeholder');
        }
        const top_sizer = ui_element('top-total-sizer');
        if (top_sizer) top_sizer.textContent = hint_only ? TOTAL_PLACEHOLDER : total_element.textContent;
        const pill_value = ui_element('total-pill-value');
        if (pill_value) {
            pill_value.textContent = hint_only ? TOTAL_PLACEHOLDER : total_element.textContent;
            pill_value.classList.toggle('is-placeholder', hint_only);
        }
        update_header_sheet_name();
        if (display_only === true || shared_preview) return;
        persist_shortsave(lines.map(line => line.textContent));
        // Loading renders the store's content; while jotsum.sheet is ahead of
        // the store, keep that newer copy instead of replacing it.
        if (rendering_sheet && sheet_copy_unsynced) return;
        // Text the migration could not read yet must not be replaced.
        if (legacy_unread) retry_legacy_migration();
        if (legacy_unread) return;
        if (sheet_copy_inherited && !backup_sheet_copy()) return;
        if (!restoring_sheet) mark_sheet_copy_unsynced(store_pending);
        // Store content only, never the placeholder or calculated results.
        try {
            const saved_texts = lines.map(line => line.textContent);
            if (saved_texts.some(text => text !== '')) {
                storage_write('setItem', SHEET_STORAGE_KEY, JSON.stringify(saved_texts));
            } else {
                storage_write('removeItem', SHEET_STORAGE_KEY);
            }
        } catch (error) {
            // Storage can be unavailable or full; calculations still work.
        }
    }

    round(num) {
        return round_for_display(num);
    }
}

class JoLine extends HTMLElement {
	constructor() {
		super();
		this.addEventListener('input', this.recalculate);
		this.addEventListener('beforeinput', this.recalculate);
		this.addEventListener('keyup', this.recalculate);
		this.addEventListener('keydown', this.handle_keys);
		// The hint goes away when you type, and only then. Hanging it on focus
		// or on a click breaks the page in a background tab: there the focus
		// event arrives after the hint was set up and wipes it out, while in a
		// foreground tab it arrives before and does nothing.
		this.addEventListener('beforeinput', () => this._drop_hint());
		this.addEventListener('input', () => this._drop_hint());

		// ✨ Aktiv-Markierung
		this._onFocus = () => {
		  // andere aktive Zeile(n) abräumen
		  document.querySelectorAll('jo-line.is-active').forEach(el => { if (el !== this) el.classList.remove('is-active'); });
		  this.classList.add('is-active');
		  // The error display depends on which line is active, so the sheet
		  // must re-sweep on every focus change too (not just on typing).
		  const sheet = typeof this.closest === 'function' ? this.closest('jo-sheet') : null;
		  if (sheet) {
		    sheet.update_total();
		  }
		};
		this._onBlur = () => {
		  this.classList.remove('is-active');
		  const sheet = typeof this.closest === 'function' ? this.closest('jo-sheet') : null;
		  if (sheet) {
		    sheet.update_total();
		  }
		};
		this.addEventListener('focus', this._onFocus);
		this.addEventListener('blur', this._onBlur);
  }

    // The example hint has done its job the moment the line is touched.
    // Dropping the attributes keeps it from reappearing mid-editing.
    _drop_hint() {
        if (!this.hasAttribute || !this.hasAttribute('data-placeholder')) {
            return;
        }
        this.removeAttribute('data-placeholder');
        this.removeAttribute('data-placeholder-sum');
        this.classList.remove('is-placeholder');
        const sheet = typeof this.closest === 'function' ? this.closest('jo-sheet') : null;
        if (sheet) {
            sheet.update_total();
        }
    }

    connectedCallback() {
        if (!this.hasAttribute('contenteditable')) {
            this.setAttribute('contenteditable', 'true');
        }
        // A sheet full of amounts and part numbers is not prose - the red
        // squiggles would only compete with the error marker.
        if (!this.hasAttribute('spellcheck')) {
            this.setAttribute('spellcheck', 'false');
        }
    }

    recalculate() {
        const sheet = typeof this.closest === 'function' ? this.closest('jo-sheet') : null;
        if (sheet) {
            sheet.update_total();
            return;
        }

        // Fallback for isolated/mocked lines without an enclosing jo-sheet.
        const subtotal = this.calculate(this.textContent.trim());
        const sumElement = this.nextElementSibling;
        if (sumElement && sumElement.tagName === 'JO-SUM') {
            sumElement.textContent = this.round(subtotal);
        }
    }

    calculate(expression, context = null, report = null) {
        if (!expression || typeof expression !== 'string') {
            return 0;
        }

        try {
            const tokens = this.tokenize(expression, context, report);
            const RPN = this.shuntingYard(tokens, report);
            const result = this.calculateRPN(RPN, report);
            return result === undefined ? 0 : result;
        } catch (e) {
            return 0;
        }
    }

    // Records the first structural problem found for a line, if the caller
    // asked for diagnostics via `report`. Never overwrites an earlier error
    // - the first one found wins - and never touches the return value of
    // calculate()/tokenize()/shuntingYard()/calculateRPN().
    _set_error(report, code, message) {
        if (report && !report.error) {
            report.error = { code, message };
        }
    }

    // A dash is part of a word (e-mail, make-love-not-war) when a letter sits
    // next to it. Exception: directly after a variable reference the letter on
    // the left belongs to the variable name, so only the right side counts -
    // that keeps ":total-50" and ":a- 5" working as subtractions.
    is_dash_in_word(expression, i, variable_end) {
        const next_is_letter = expression[i+1] && expression[i+1].match(/[a-zA-Z]/);
        if (i === variable_end) {
            return !!next_is_letter;
        }
        const prev_is_letter = expression[i-1] && expression[i-1].match(/[a-zA-Z]/);
        return !!(prev_is_letter || next_is_letter);
    }

    tokenize(expression, context = null, report = null) {
        const tokens = [];
        let current_number = '';
        // true only once we actually have an operand available (a number was
        // pushed, or a ')' was processed) - used to decide whether a
        // following '-'/'+' is unary or binary.
        let has_operand = false;
        let variable_end = -1;
        let escape_next_number = false;

        for (let i = 0; i < expression.length; i++) {
            const char = expression[i];

            // Any whitespace separates, not just U+0020. contenteditable turns
            // every second space into a non-breaking space, and isNaN('\u00A0')
            // is false - so an untreated nbsp would be collected into the
            // number and parseFloat would turn the whole line into NaN.
            if (/\s/.test(char)) {
                if (current_number !== '') {
                    if (escape_next_number) {
                        escape_next_number = false;
                    } else if (/[0-9]/.test(current_number)) {
                        // A lone '.' is no number ("12 + ."), so it must not
                        // become a NaN operand that hides the gap.
                        tokens.push(parseFloat(current_number));
                        has_operand = true;
                    }
                    current_number = '';
                }
                continue;
            }

            if (!isNaN(char) || (char === '.' && !((expression[i-1] && expression[i-1].match(/[a-zA-Z]/)) || (expression[i+1] && expression[i+1].match(/[a-zA-Z]/))))) {
                if (char === '.' && current_number.includes('.')) {
                    if (escape_next_number) {
                        escape_next_number = false;
                    } else if (/[0-9]/.test(current_number)) {
                        tokens.push(parseFloat(current_number));
                        has_operand = false;
                    }
                    current_number = '';
                    tokens.push(char);
                } else {
                    current_number += char;
                }
            } else {
                if (char === ':' && /[0-9]/.test(expression[i-1] || '') && /[0-9]/.test(expression[i+1] || '')) {
                    // A time like "10:30" is text: neither part is a number.
                    current_number = '';
                    escape_next_number = false;
                    while (/[0-9]/.test(expression[i+1] || '')) {
                        i++;
                    }
                    continue;
                }

                if (current_number !== '') {
                    if (escape_next_number) {
                        escape_next_number = false;
                    } else if (!isNaN(current_number)) {
                        tokens.push(parseFloat(current_number));
                        has_operand = true;
                    }
                    current_number = '';
                }

                if (char === "'" && expression[i+1] && /[0-9]/.test(expression[i+1])) {
                    // apostrophe directly before a digit escapes the following number
                    escape_next_number = true;
                } else if (char === ':' && !/[0-9]/.test(expression[i+1] || '')) {
                    // Variable reference. Names are letters, digits and
                    // underscores - deliberately no dash, because a dash is an
                    // operator and ":total-50" has to be a subtraction
                    // with nothing left to guess. A name never starts with a
                    // digit, so in "Price:100" the ':' is just punctuation.
                    let j = i + 1;
                    let name = '';
                    while (j < expression.length && /[A-Za-z0-9_]/.test(expression[j])) {
                        name += expression[j];
                        j++;
                    }

                    const vars = context && context.vars;
                    const taken = name.length;

                    if (name.toUpperCase() === 'PREV') {
                        const previous = context && context.previous;
                        if (!previous) {
                            this._set_error(report, 'no-previous-result', 'No line above with a result');
                        } else if (previous.error) {
                            this._set_error(report, 'previous-line-error', 'The line above has an error');
                        } else {
                            tokens.push(previous.value);
                            has_operand = true;
                        }
                    } else if (vars && vars.has(name)) {
                        tokens.push(vars.get(name));
                        has_operand = true;
                    } else {
                        // Unknown name: ignored like an unknown word, never NaN.
                        if (name.length > 0) {
                            if (vars) {
                                // A context WITH vars was given, but nothing
                                // matched - that is a genuine unknown variable.
                                this._set_error(report, 'unknown-variable', `Unknown variable :${name}`);
                            } else if (report) {
                                // No context at all: we cannot tell whether the
                                // name would resolve, so - same as the existing
                                // unit tests - it is silently ignored like any
                                // other word. Remember that though, so the
                                // operator this leaves dangling (e.g. "12 * :auto")
                                // is not mistaken for a genuine missing-value gap
                                // (e.g. "5 +") further down in calculateRPN.
                                report._softIgnoredVariable = true;
                            }
                        }
                    }
                    i = i + taken; // ':' plus the consumed name characters
                    variable_end = i + 1; // a dash right here is an operator, not a word dash
                } else if (char === '-' && this.is_dash_in_word(expression, i, variable_end)) {
                    // ignore dash in word
                } else if (['+', '-', '*', '/', '(', ')'].includes(char)) {
                    if (char === '-' && !has_operand) {
                        tokens.push('u');
                    } else if (char === '+' && !has_operand) {
                        // ignore unary plus
                    } else {
                        tokens.push(char);
                    }
                    has_operand = (char === ')');
                } else {
                    // It's a letter or some other character, ignore it.
                }
            }
        }

        if (current_number !== '') {
            if (escape_next_number) {
                escape_next_number = false;
            } else if (/[0-9]/.test(current_number)) {
                tokens.push(parseFloat(current_number));
            }
        }

        // Two numbers next to each other are NOT joined with an implicit plus.
        // "18 + 12 mirakel 20 + 10" are two finished sums glued together by a
        // word - what the line is supposed to mean is anyone's guess, so it is
        // reported as missing-operator instead of silently adding up to 60.
        return tokens;
    }

    shuntingYard(tokens, report = null) {
        const output = [];
        const operators = [];
        const precedence = {
            '+': 1,
            '-': 1,
            '*': 2,
            '/': 2,
            'u': 3, // Unary minus
        };

        for (const token of tokens) {
            if (typeof token === 'number') {
                output.push(token);
            } else if (token === 'u') {
                // A sign belongs to the operand that follows, so it pops
                // nothing - otherwise "--5" would apply the first sign to
                // an empty stack.
                operators.push(token);
            } else if (token in precedence) {
                while (
                    operators.length > 0 &&
                    operators[operators.length - 1] in precedence &&
                    precedence[operators[operators.length - 1]] >= precedence[token]
                ) {
                    output.push(operators.pop());
                }
                operators.push(token);
            } else if (token === '(') {
                operators.push(token);
            } else if (token === ')') {
                while (operators.length > 0 && operators[operators.length - 1] !== '(') {
                    output.push(operators.pop());
                }
                if (operators[operators.length - 1] === '(') {
                    operators.pop();
                } else {
                    // Closing paren with nothing open to match it.
                    this._set_error(report, 'unbalanced-parens', 'Unbalanced parentheses');
                }
            }
        }

        while (operators.length > 0) {
            output.push(operators.pop());
        }

        if (output.includes('(')) {
            // An open paren that never got closed ends up stranded in the
            // output (see the loop above) instead of being consumed by a ')'.
            this._set_error(report, 'unbalanced-parens', 'Unbalanced parentheses');
        }

        return output;
    }

    calculateRPN(rpn, report = null) {
        const stack = [];
        // A ':variable' that was silently ignored because no context was
        // given (see tokenize) can leave an operator without a real second
        // operand. That is not a genuine structural error, so it must not
        // surface as missing-value.
        const suppress_missing_value = !!(report && report._softIgnoredVariable);

        for (const token of rpn) {
            if (typeof token === 'number') {
                stack.push(token);
            } else if (token === 'u') {
                if (stack.length === 0 && !suppress_missing_value) {
                    // A sign with nothing to apply it to ("-", ":rate = -").
                    this._set_error(report, 'missing-value', 'Missing a value for the operator');
                }
                stack.push(-stack.pop());
            } else {
                const b = stack.pop();
                const a = stack.pop();
                if ((a === undefined || b === undefined) && !suppress_missing_value) {
                    this._set_error(report, 'missing-value', 'Missing a value for the operator');
                }
                switch (token) {
                    case '+':
                        stack.push(a + b);
                        break;
                    case '-':
                        stack.push(a - b);
                        break;
                    case '*':
                        stack.push(a * b);
                        break;
                    case '/':
                        if (b === 0) {
                            this._set_error(report, 'division-by-zero', 'Division by zero');
                        }
                        stack.push(a / b);
                        break;
                }
            }
        }

        if (stack.length > 1) {
            // More than one value left over: parts of the line were never
            // joined by an operator.
            this._set_error(report, 'missing-operator', 'Missing operator between the parts of this line');
        }

        return stack[0];
    }

    round(num) {
        return round_for_display(num);
    }

    handle_keys(e) {
        if (e.altKey) return;
        if (e.which === 13) { // Enter
            e.preventDefault();
            if (e.ctrlKey) {
                if (e.shiftKey) {
                    this.add_new_line_before();
                } else {
                    this.add_new_line_after();
                }
            } else {
                const next_line = this.nextElementSibling.nextElementSibling;
                if (next_line) {
                    next_line.focus();
                } else {
                    this.add_new_line_after();
                }
            }
        } else if (e.which === 38) { // ArrowUp
            const prev_line = this.previousElementSibling.previousElementSibling;
            if (prev_line) {
                prev_line.focus();
            }
        } else if (e.which === 40) { // ArrowDown
            const next_line = this.nextElementSibling.nextElementSibling;
            if (next_line) {
                next_line.focus();
            }
        } else if (e.which === 46 && e.ctrlKey) { // Ctrl+Delete
            e.preventDefault();
            this.delete_line();
        }
    }

    add_new_line_before(content = '') {
        const new_line = document.createElement('jo-line');
        new_line.textContent = content;
        const new_sum = document.createElement('jo-sum');
        this.parentNode.insertBefore(new_line, this);
        this.parentNode.insertBefore(new_sum, this);
        new_line.focus();
        this.dispatchEvent(new Event('line-added', { bubbles: true }));
        new_line.recalculate();
        return new_line;
    }

    add_new_line_after(content = '') {
        const new_line = document.createElement('jo-line');
        new_line.textContent = content;
        const new_sum = document.createElement('jo-sum');
        this.parentNode.insertBefore(new_line, this.nextElementSibling.nextElementSibling);
        this.parentNode.insertBefore(new_sum, new_line.nextElementSibling);
        new_line.focus();
        this.dispatchEvent(new Event('line-added', { bubbles: true }));
        new_line.recalculate();
        return new_line;
    }

    delete_line() {
        const parent = this.parentNode;
        const sumElement = this.nextElementSibling;
        const nextLine = this.nextElementSibling ? this.nextElementSibling.nextElementSibling : null;
        const prevLine = this.previousElementSibling ? this.previousElementSibling.previousElementSibling : null;

        if (!nextLine && !prevLine) {
            this.textContent = '';
            this.focus();
        } else {
            parent.removeChild(this);
            if (sumElement) {
                parent.removeChild(sumElement);
            }

            if (nextLine) {
                nextLine.focus();
            } else {
                prevLine.focus();
            }
        }

        parent.dispatchEvent(new Event('line-deleted', { bubbles: true }));
    }
}

class JoSum extends HTMLElement {
    constructor() {
        super();
    }
}

customElements.define('jo-sheet', JoSheet);
customElements.define('jo-line', JoLine);
customElements.define('jo-sum', JoSum);

function classify_line(text) {
    if (/^#{1,6}(?:\s|$)/.test(text)) {
        return { type: 'heading' };
    }

    // Whatever follows the dashes is a label only ("--- Rent", "--- 5").
    // "---5" has no space, so it stays a value line.
    if (/^-{3,}(\s|$)/.test(text)) {
        return { type: 'separator' };
    }

    const definition_match = text.match(/^:([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (definition_match) {
        return { type: 'definition', name: definition_match[1], expr: definition_match[2] };
    }

    return { type: 'value' };
}

function evaluate_sheet(lines) {
    const context = { vars: new Map(), block_sum: 0, previous: null };
    const sums = new Array(lines.length);
    const types = new Array(lines.length);
    const errors = new Array(lines.length);
    // Whether a value line added a number to the total. Decided here, with
    // the variables as they are at this line: a later broken definition
    // deletes the name, so looking it up after the loop would miss it.
    const counted = new Array(lines.length).fill(false);
    let total = 0;

    for (let i = 0; i < lines.length; i++) {
        const text = (lines[i] || '').trim();
        const classified = classify_line(text);
        types[i] = classified.type;

        if (classified.type === 'heading') {
            // Headings are text only and leave the current subtotal block intact.
            sums[i] = 0;
            errors[i] = null;
        } else if (classified.type === 'separator') {
            // Nothing gets parsed for a separator, so it can never be errorous.
            errors[i] = null;
            sums[i] = context.block_sum;
            context.block_sum = 0;
        } else if (classified.type === 'definition' && classified.name.toUpperCase() === 'PREV') {
            sums[i] = 0;
            errors[i] = { code: 'reserved-variable', message: ':PREV is reserved' };
        } else if (classified.type === 'definition') {
            const report = {};
            const wert = JoLine.prototype.calculate.call(JoLine.prototype, classified.expr, context, report);
            errors[i] = report.error || null;
            // Same NaN guard as for value lines: a broken definition must not
            // show NaN, and must not poison every line that uses the variable.
            const safe = isFinite(wert) ? wert : 0;
            sums[i] = safe;
            // A broken definition must not propagate its (possibly bogus)
            // value to lines that reference it.
            // An earlier value is dropped too, so every later use of the
            // name is an error instead of silently using the old value.
            if (!report.error) {
                context.vars.set(classified.name, safe);
            } else {
                context.vars.delete(classified.name);
            }
        } else {
            const report = {};
            const wert = JoLine.prototype.calculate.call(JoLine.prototype, text, context, report);
            errors[i] = report.error || null;
            // Display never shows NaN, even though a dangling operator (e.g.
            // an unresolved :var used before its definition) can produce one.
            sums[i] = isFinite(wert) ? wert : 0;
            if (isFinite(wert) && !report.error) {
                total += wert;
                context.block_sum += wert;
                counted[i] = JoLine.prototype.tokenize.call(JoLine.prototype, text, context)
                    .some(token => typeof token === 'number');
            }
        }

        if (errors[i] || counted[i] || classified.type === 'definition' || classified.type === 'separator') {
            // An overflowing subtotal (Infinity) must not pass on as a silent 0.
            context.previous = { value: sums[i], error: errors[i] || !isFinite(sums[i]) };
        }
    }

    return { sums, total, types, vars: context.vars, errors, counted };
}

function add_calc_line(starter = '') {
    const jo_sheet = document.getElementById('sheet');
    const jo_line = document.createElement('jo-line');
    if (starter) {
        jo_line.textContent = starter;
    }
    const jo_sum = document.createElement('jo-sum');
    jo_sheet.appendChild(jo_line);
    jo_sheet.appendChild(jo_sum);
    jo_line.focus();
    jo_line.recalculate();
    jo_sheet.update_total();
    return jo_line;
}

// The empty sheet shows a greyed out example instead of real text. It is a
// hint, not content: one click and it is gone, so nobody has to delete it
// first. The numbers next to it are illustrative, never calculated.
const EXAMPLE_HINT = 'Start typing, e.g. 3 apples + 4 pears';
const EXAMPLE_HINT_SUM = '7';

function add_example_hint_line() {
    const jo_line = add_calc_line('');
    if (jo_line && jo_line.setAttribute) {
        jo_line.setAttribute('data-placeholder', EXAMPLE_HINT);
        jo_line.setAttribute('data-placeholder-sum', EXAMPLE_HINT_SUM);
        const sheet = document.getElementById('sheet');
        if (sheet && sheet.update_total) {
            sheet.update_total();
        }
    }
    return jo_line;
}

function handle_url_params() {
    const url_params = new URLSearchParams(window.location.search);
    const text_param = url_params.get('text');

    store_memory = [];
    store_pending = false;
    pending_mutations = new Map();
    store_initialized = false;
    store_invalid = [];
    store_backups = new Map();
    migration_pending = false;
    legacy_unread = false;
    try {
        sheet_copy_unsynced = window.localStorage.getItem(UNSYNCED_STORAGE_KEY) !== null;
    } catch (error) {
        sheet_copy_unsynced = false;
    }
    sheet_copy_inherited = sheet_copy_unsynced;
    // The store decides what a selected sheet contains; without a selection
    // of its own, the tab starts with a new, empty sheet.
    const store = load_store();
    const selected = store.find(entry => entry.id === read_tab_selection());
    let lines = [];
    let input;
    if (url_params.has('text')) {
        set_active_shortsave(null);
        // URLSearchParams already decodes the value, including literal % signs.
        input = incoming_lines(text_param);
        lines = input.lines;
    } else if (selected) {
        set_active_shortsave(selected.id);
        lines = selected.lines;
    } else {
        set_active_shortsave(null);
    }
    render_sheet(lines);
    // Once imported, reload the saved association rather than importing again.
    if (input) {
        clear_text_url();
        show_conversion_notice(input);
    }
}

function reset_sheet() {
    clear_text_url();
    set_active_shortsave(null);
    render_sheet([]);
}

// Saved sheets drawer with an optional pinned wide layout.
// Everything here tolerates a missing or mocked DOM: without the sidebar
// markup the sheet keeps working and nothing is drawn.
const SIDEBAR_STORAGE_KEY = storage_namespace + 'sidebar-pinned';
let sidebar_pinned = false;
const TOTAL_POSITION_STORAGE_KEY = storage_namespace + 'total-position';
// The fixed top row sits outside the sheet grid, so it mirrors the result
// track width measured on a hidden sizer. The sizer is display:none while the
// total is at the bottom; a width of 0 would make the value jump for a frame.
function sync_top_total_width() {
    const top_sizer = ui_element('top-total-sizer');
    const content = ui_element('content');
    if (!top_sizer || !content) return;
    const width = top_sizer.getBoundingClientRect().width;
    const value = `${width}px`;
    if (width > 0 && content.style.getPropertyValue('--total-result-width') !== value) {
        content.style.setProperty('--total-result-width', value);
    }
}

function set_total_position(top) {
    const button = ui_element('total-position');
    const had_focus = document.activeElement === button;
    document.body.classList.toggle('total-top', top);
    const total = ui_element('total');
    const total_container = ui_element(top ? 'top-total-copy' : 'bottom-total-copy');
    if (total && total_container) {
        if (total.parentElement !== total_container) total_container.appendChild(total);
        if (total.classList.contains('is-placeholder')) {
            total.textContent = top ? TOTAL_PLACEHOLDER : total.getAttribute('data-placeholder-sum');
        }
    }
    const container = ui_element(top ? 'top-total-inner' : 'total-row');
    if (button) {
        if (container && button.parentElement !== container) {
            if (top) container.prepend(button);
            else container.appendChild(button);
            if (had_focus) button.focus({ preventScroll: true });
        }
        button.setAttribute('aria-label', top ? 'Move total to bottom' : 'Move total to top');
        button.title = button.getAttribute('aria-label');
    }
    const hint = ui_element('settings-hint');
    if (hint && container && hint.parentElement !== container) container.appendChild(hint);
    if (top) sync_top_total_width();
}
function toggle_total_position() {
    const top = !document.body.classList.contains('total-top');
    set_total_position(top);
    try { storage_write('setItem', TOTAL_POSITION_STORAGE_KEY, top ? 'top' : 'bottom'); } catch (error) { /* Optional preference. */ }
}
function load_total_position() {
    let top = false;
    try { top = window.localStorage.getItem(TOTAL_POSITION_STORAGE_KEY) === 'top'; } catch (error) { /* Optional preference. */ }
    set_total_position(top);
}
let roving_sheet_id = null;
function set_roving_entry(target) {
    if (!target) return;
    roving_sheet_id = target.getAttribute('data-id');
    ui_element('shortsave-list').querySelectorAll('.shortsave-open').forEach(entry => {
        entry.setAttribute('tabindex', entry === target ? '0' : '-1');
    });
}
function navigate_saved_sheet(direction) {
    const entries = list_shortsaves();
    const index = entries.findIndex(entry => entry.active);
    const next = entries[index + direction];
    if (index < 0 || !next) return;
    const list = ui_element('shortsave-list');
    const in_list = list && list.contains(document.activeElement);
    const previous = document.activeElement;
    const in_sheet = previous && previous.tagName === 'JO-LINE';
    open_shortsave(next.id);
    roving_sheet_id = next.id;
    render_shortsave_list();
    if (in_list) {
        const target = Array.from(list.querySelectorAll('.shortsave-open')).find(entry => entry.getAttribute('data-id') === next.id);
        set_roving_entry(target);
        if (target) target.focus();
    } else if (in_sheet) focus_sheet();
    else if (previous && previous.focus) previous.focus();
}
const WIDE_LAYOUT_QUERY = '(min-width: 700px)';
const DELETE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';

function ui_element(id) {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return null;
    const element = document.getElementById(id);
    return element && typeof element.appendChild === 'function' && typeof element.contains === 'function' ? element : null;
}

function is_wide_layout() {
    return sidebar_pinned && typeof window.matchMedia === 'function' && window.matchMedia(WIDE_LAYOUT_QUERY).matches;
}

function is_drawer_open() {
    return !!(document.body && document.body.classList && document.body.classList.contains('drawer-open'));
}

let rendered_shortsaves = null;

function render_shortsave_list() {
    update_header_sheet_name();
    const list = ui_element('shortsave-list');
    if (!list) return;
    const entries = list_shortsaves();
    const badge = ui_element('sheet-count');
    if (badge) badge.textContent = entries.length > 99 ? '99+' : String(entries.length);
    const toggle = ui_element('drawer-toggle');
    if (toggle) toggle.setAttribute('aria-label', `Saved sheets (${entries.length})`);
    if (shared_preview) return;
    // Every keystroke writes the store; only redraw when the list really
    // changed, otherwise a focus move into the list (which blurs and saves
    // the edited line) would remove the button it just focused. The total is
    // part of it so the open sheet's total follows the typing.
    const signature = JSON.stringify(entries.map(entry => [entry.id, entry.name, entry.active, entry.total]));
    if (signature === rendered_shortsaves) return;
    rendered_shortsaves = signature;
    // Redrawing replaces the buttons, so keep the focus on the same entry.
    const focused = document.activeElement;
    const focus_id = focused && list.contains(focused) ? focused.getAttribute('data-id') : null;
    const focus_action = focus_id ? focused.getAttribute('data-action') : null;

    while (list.firstChild) list.removeChild(list.firstChild);
    const tab_id = entries.some(entry => entry.id === roving_sheet_id) ? roving_sheet_id : (entries.find(entry => entry.active) || entries[0] || {}).id;
    entries.forEach(entry => {
        const item = document.createElement('li');
        item.className = entry.active ? 'shortsave is-active' : 'shortsave';

        const open = document.createElement('button');
        open.type = 'button';
        open.setAttribute('tabindex', entry.id === tab_id ? '0' : '-1');
        open.addEventListener('focus', () => set_roving_entry(open));
        open.className = 'shortsave-open';
        open.setAttribute('data-action', 'open');
        open.setAttribute('data-id', entry.id);
        const name = document.createElement('span');
        name.className = 'shortsave-name';
        name.textContent = entry.name;
        open.appendChild(name);
        if (entry.total !== null) {
            const total = document.createElement('span');
            total.className = 'shortsave-total';
            total.textContent = entry.total;
            open.appendChild(total);
            // Two adjacent spans would be read as one word, e.g. "Rent1545".
            open.setAttribute('aria-label', `${entry.name}, total ${entry.total}`);
        }
        open.title = entry.name;
        if (entry.active) open.setAttribute('aria-current', 'true');

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.setAttribute('tabindex', '-1');
        remove.className = 'shortsave-delete';
        remove.setAttribute('data-action', 'delete');
        remove.setAttribute('data-id', entry.id);
        remove.setAttribute('aria-label', `Delete “${entry.name}”`);
        remove.title = `Delete “${entry.name}”`;
        remove.innerHTML = DELETE_ICON;

        item.appendChild(open);
        item.appendChild(remove);
        list.appendChild(item);
    });

    const empty = ui_element('shortsave-empty');
    if (empty) empty.hidden = entries.length > 0;

    if (focus_id) {
        const target = list.querySelector(`button[data-action="${focus_action}"][data-id="${CSS.escape(focus_id)}"]`);
        if (target) target.focus();
    }
}

function update_header_sheet_name() {
    const label = ui_element('current-sheet-name');
    if (!label) return;
    const sheet = document.querySelector('jo-sheet');
    const lines = sheet && typeof sheet.querySelectorAll === 'function'
        ? Array.from(sheet.querySelectorAll('jo-line'), line => line.textContent) : [];
    label.textContent = sheet_name(lines);
    label.title = label.textContent;
}

function focus_sidebar_entry() {
    const sidebar = ui_element('sidebar');
    const target = sidebar && (sidebar.querySelector('.shortsave-open[aria-current]') || sidebar.querySelector('.shortsave-open')) || ui_element('sidebar-title');
    if (target) target.focus();
}

function toggle_sidebar() {
    if (is_wide_layout()) {
        if (ui_element('sidebar').contains(document.activeElement)) focus_sheet();
        else focus_sidebar_entry();
    } else set_drawer_open(!is_drawer_open());
}

function focus_sheet() {
    const sheet = document.querySelector('jo-sheet');
    const line = sheet && typeof sheet.querySelectorAll === 'function' ? sheet.querySelectorAll('jo-line')[0] : null;
    if (line) line.focus();
}

function sync_sidebar_layout() {
    const sidebar = ui_element('sidebar');
    const had_focus = !!(sidebar && sidebar.contains(document.activeElement));
    document.body.classList.toggle('sidebar-pinned', is_wide_layout());
    set_drawer_open(false);
    // A pinned sidebar that turns into a closed drawer must not keep the focus.
    if (had_focus && !is_wide_layout() && !is_drawer_open()) focus_sheet();
    const pin = ui_element('pin-sidebar');
    if (pin) pin.setAttribute('aria-pressed', String(sidebar_pinned));
}

function handle_sheet_list_keys(event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const entries = Array.from(ui_element('shortsave-list').querySelectorAll('.shortsave-open'));
    const index = entries.indexOf(event.target);
    if (index < 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        entries[Math.max(0, Math.min(entries.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))].focus();
    } else if (event.key === 'Delete') {
        event.preventDefault();
        delete_from_sidebar(event.target.getAttribute('data-id'));
    } else if (event.key === 'Enter') {
        event.preventDefault();
        open_from_sidebar(event.target.getAttribute('data-id'));
    }
}

const HELP_EXAMPLES = ['(18 + 4) * 2 / 4 - 1', '# Shopping\n12\n8', '12\n8\n---\nVAT :PREV * 0.19', ':foo = 18 + 4\n:foo * 2', "Order '123\n12", '12 / 0'].map((text, index) => '# quickhelp ' + ['operators', 'headings', 'subtotals', 'variables', 'escaping', 'errors'][index] + '\n' + text);
function open_help_dialog(id) {
    const dialog = ui_element(id);
    if (!dialog) return;
    if (dialog.open) { dialog.close(); return; }
    // Only one help dialog at a time.
    ['quick-help-dialog', 'shortcuts-dialog'].forEach(other => {
        const element = ui_element(other);
        if (element && element !== dialog && element.open) {
            element.skip_focus_restore = true;
            element.close();
        }
    });
    const menu = ui_element('more-actions');
    const sidebar = ui_element('sidebar');
    let previous = document.activeElement;
    if (menu && menu.contains(previous)) previous = ui_element('more-toggle');
    // The drawer closes below; its entries cannot take the focus back.
    else if (sidebar && sidebar.contains(previous) && !is_wide_layout()) previous = null;
    else if (previous && previous.closest && previous.closest('dialog')) previous = null;
    set_more_open(false);
    set_drawer_open(false);
    dialog.skip_focus_restore = false;
    dialog.addEventListener('close', () => {
        if (dialog.skip_focus_restore) return;
        if (previous && previous.isConnected !== false && previous.focus) previous.focus();
        else focus_sheet();
    }, { once: true });
    dialog.showModal();
}
function try_help_example(index) {
    const dialog = ui_element('quick-help-dialog');
    // The close event fires later and would move the focus away from the new sheet.
    dialog.skip_focus_restore = true;
    dialog.close();
    import_sheet_text(HELP_EXAMPLES[index]);
    render_shortsave_list();
    focus_sheet();
}

function set_more_open(open, restore_focus = false) {
    const menu = ui_element('more-actions');
    const toggle = ui_element('more-toggle');
    if (!menu || !toggle) return;
    const was_open = !menu.hidden;
    menu.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (!open && was_open && restore_focus) toggle.focus();
}

function init_header_menu() {
    const menu = ui_element('more-actions');
    const toggle = ui_element('more-toggle');
    if (!menu || !toggle) return;
    toggle.addEventListener('click', () => set_more_open(menu.hidden, true));
    menu.addEventListener('click', event => {
        const button = event.target.closest('button, a');
        if (button) set_more_open(false);
    });
    const decimals = ui_element('decimals-toggle');
    if (decimals) decimals.addEventListener('click', toggle_decimals);
    update_decimals_button();
    const paste_comma = ui_element('paste-comma-toggle');
    if (paste_comma) paste_comma.addEventListener('click', toggle_paste_comma);
    update_paste_comma_button();
    ui_element('quick-help').addEventListener('click', () => open_help_dialog('quick-help-dialog'));
    ui_element('keyboard-shortcuts').addEventListener('click', () => open_help_dialog('shortcuts-dialog'));
    ui_element('quick-help-dialog').addEventListener('click', event => {
        const index = event.target.getAttribute('data-example');
        if (index !== null) try_help_example(Number(index));
    });
    document.addEventListener('click', event => {
        if (!menu.contains(event.target) && !toggle.contains(event.target)) set_more_open(false);
    });
}

let copy_message;
async function copy_total() {
    const total = ui_element('total');
    if (total.classList.contains('is-placeholder')) {
        show_message({ text: 'No total to copy.' });
        return;
    }
    const value = total.textContent;
    try {
        await window.navigator.clipboard.writeText(value);
    } catch (error) {
        show_message({ tone: 'error', text: 'Could not copy the total.' });
        return;
    }
    const text = `Total copied: ${value}`;
    if (copy_message && copy_message.text !== text) copy_message.dismiss();
    copy_message = show_message({ tone: 'success', text, timeout: 1500 });
}

function init_total_display() {
    const row = ui_element('total-row');
    const pill = ui_element('total-pill');
    const messages = ui_element('messages');
    if (!row || !pill || !messages) return;

    for (const id of ['total-pill', 'top-total-copy', 'bottom-total-copy']) {
        ui_element(id)?.addEventListener('click', copy_total);
    }
    // The fixed row sits outside the sheet grid. Mirror its result track width.
    const top_sizer = ui_element('top-total-sizer');
    const content = ui_element('content');
    if (top_sizer) {
        new window.ResizeObserver(sync_top_total_width).observe(top_sizer, { box: 'border-box' });
    }
    new window.IntersectionObserver(([entry]) => {
        pill.classList.toggle('is-visible', !entry.isIntersecting);
    }).observe(row);

    // Measure the message stack at its usual offset before deciding if it
    // needs to sit above the inline total at the current scroll position.
    let lift = 0;
    const position_messages = () => {
        // Nothing to lift without messages; skip the layout reads on scroll.
        if (!messages.firstElementChild) {
            if (lift) { lift = 0; messages.style.setProperty('--message-lift', '0px'); }
            return;
        }
        const stack = messages.getBoundingClientRect();
        const total = row.getBoundingClientRect();
        const bottom = stack.bottom + lift;
        const top = stack.top + lift;
        const overlaps = total.height && stack.height && top < total.bottom + 8 && bottom > total.top - 8;
        const next_lift = overlaps ? bottom - total.top + 8 : 0;
        if (lift !== next_lift) {
            lift = next_lift;
            messages.style.setProperty('--message-lift', `${lift}px`);
        }
    };
    const resize = new window.ResizeObserver(position_messages);
    resize.observe(messages);
    resize.observe(content);
    window.addEventListener('resize', position_messages);
    window.addEventListener('scroll', position_messages, { passive: true });
}

function handle_header_keys(event) {
    if (event.isComposing || ui_element('delete-sheet-dialog')?.open) return;
    if (event.key === 'F1' || event.key === 'F2' || (event.ctrlKey && !event.altKey && !event.metaKey && (event.key === '/' || event.key === '?'))) {
        event.preventDefault();
        open_help_dialog(event.key === 'F1' ? 'quick-help-dialog' : 'shortcuts-dialog');
        return;
    }
    if (['quick-help-dialog', 'shortcuts-dialog'].some(id => { const dialog = ui_element(id); return dialog && dialog.open; })) return;
    if (event.key === 'Escape') {
        const menu = ui_element('more-actions');
        const occupied = (menu && !menu.hidden) || is_drawer_open();
        if (!occupied && messages.length) messages[messages.length - 1].dismiss();
        set_more_open(false, true);
        if (is_drawer_open()) {
            set_drawer_open(false);
            focus_sheet();
        }
        return;
    }
    if (event.metaKey || event.shiftKey || event.isComposing) return;
    const key = event.key.toLowerCase();
    if (((event.ctrlKey && !event.altKey) || (event.altKey && !event.ctrlKey)) && key === 'b') {
        event.preventDefault();
        toggle_sidebar();
    } else if (event.altKey && !event.ctrlKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
        navigate_saved_sheet(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.altKey && !event.ctrlKey && key === 'n') {
        event.preventDefault();
        new_sheet_from_header();
    } else if (event.altKey && !event.ctrlKey && (key === 'c' || event.code === 'KeyC')) {
        event.preventDefault();
        copy_total();
    }
}

function set_drawer_open(open) {
    const sidebar = ui_element('sidebar');
    const toggle = ui_element('drawer-toggle');
    if (!sidebar || !toggle || !document.body) return;
    // Drawer state is never restored from the wide-window preference.
    const drawer = open && !is_wide_layout();
    const was_open = is_drawer_open();
    const had_focus = sidebar.contains(document.activeElement);
    document.body.classList.toggle('drawer-open', drawer);
    toggle.setAttribute('aria-expanded', String(is_wide_layout() || drawer));
    sidebar.inert = !is_wide_layout() && !drawer;
    // Behind the open drawer the page must not be reachable by keyboard.
    ['content', 'header-actions'].forEach(id => {
        const element = ui_element(id);
        if (element) element.inert = drawer;
    });
    if (drawer && !was_open) {
        const target = sidebar.querySelector('.shortsave-open[aria-current]') ||
            sidebar.querySelector('.shortsave-open') || ui_element('sidebar-title');
        if (target) target.focus();
    } else if (!drawer && was_open && had_focus) {
        toggle.focus();
    }
}

function open_from_sidebar(id) {
    // Close first: focus cannot move into the sheet while it is inert.
    set_drawer_open(false);
    open_shortsave(id);
    render_shortsave_list();
}

function delete_from_sidebar(id) {
    const list = ui_element('shortsave-list');
    const ids = list_shortsaves().map(entry => entry.id);
    const index = ids.indexOf(id);
    delete_shortsave(id, () => {
        render_shortsave_list();
        if (!list) return;
        const remaining = Array.from(list.querySelectorAll('.shortsave-open'));
        const target = remaining.find(entry => entry.getAttribute('data-id') === id) ||
            remaining[Math.min(index, remaining.length - 1)];
        if (target) set_roving_entry(target);
        const focus_target = is_wide_layout() || is_drawer_open()
            ? target || ui_element('sidebar-title')
            : ui_element('drawer-toggle');
        if (focus_target) focus_target.focus();
    });
}

function new_sheet_from_header() {
    set_drawer_open(false);
    new_sheet();
    // new_sheet() writes nothing to the store, so no change event follows.
    render_shortsave_list();
}

function init_sidebar() {
    const list = ui_element('shortsave-list');
    if (!list) return;
    list.addEventListener('keydown', handle_sheet_list_keys);
    list.addEventListener('click', event => {
        const button = event.target.closest('button[data-action]');
        if (!button) return;
        const id = button.getAttribute('data-id');
        if (button.getAttribute('data-action') === 'open') open_from_sidebar(id);
        else delete_from_sidebar(id);
    });

    const toggle = ui_element('drawer-toggle');
    if (toggle) toggle.addEventListener('click', toggle_sidebar);
    const pin = ui_element('pin-sidebar');
    if (pin) pin.addEventListener('click', () => {
        sidebar_pinned = !sidebar_pinned;
        try { storage_write('setItem', SIDEBAR_STORAGE_KEY, String(sidebar_pinned)); } catch (error) { /* Optional preference. */ }
        sync_sidebar_layout();
        if (!is_wide_layout()) set_drawer_open(true);
        // Keep the focus on the pin button so it can be toggled back.
        pin.focus();
    });
    try { sidebar_pinned = window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true'; } catch (error) { /* Optional preference. */ }
    sync_sidebar_layout();
    load_total_position();
    const total_position = ui_element('total-position');
    if (total_position) total_position.addEventListener('click', toggle_total_position);
    init_total_display();
    const sidebar_new = ui_element('sidebar-new-sheet');
    if (sidebar_new) sidebar_new.addEventListener('click', new_sheet_from_header);
    init_header_menu();
    const new_button = ui_element('new-sheet');
    if (new_button) new_button.addEventListener('click', new_sheet_from_header);
    const backdrop = ui_element('drawer-backdrop');
    if (backdrop) backdrop.addEventListener('click', () => set_drawer_open(false));

    document.addEventListener('keydown', handle_header_keys);
    if (typeof window.matchMedia === 'function') {
        const wide = window.matchMedia(WIDE_LAYOUT_QUERY);
        const on_change = sync_sidebar_layout;
        if (typeof wide.addEventListener === 'function') wide.addEventListener('change', on_change);
    }
    if (typeof window.addEventListener === 'function') {
        window.addEventListener('shortsaves-changed', render_shortsave_list);
    }
    render_shortsave_list();
}

if (typeof window !== 'undefined') {
    if (typeof window.addEventListener === 'function') {
        window.addEventListener('storage', handle_store_change);
    }
    window.onload = function () {
        load_decimals();
        load_paste_comma();
        const fragment = window.location && window.location.hash.startsWith('#s=');
        const opening = fragment ? open_shared_fragment() : handle_url_params();
        for (const [id, action] of [['share-sheet', share_sheet]]) {
            const button = document.getElementById(id);
            if (button && typeof button.addEventListener === 'function') button.addEventListener('click', action);
        }
        init_sheet_files();
        try {
            init_sidebar();
        } catch (error) {
            // The sidebar is optional; the sheet must keep calculating.
        }
		/** Not used anymore ? removed buttons from the bottom, the upper once do the stuff now
        document.getElementById("add_line").addEventListener('click', () => {
            add_calc_line();
        });

        document.getElementById("reset_sheet").addEventListener('click', () => {
            reset_sheet();
        });
		**/

        document.addEventListener('paste', (event) => {
            const active_element = document.activeElement;

            // Only act if we are pasting into the sheet or a line
            if (active_element && active_element.closest('jo-sheet, jo-line')) {
                event.preventDefault();
                const paste_data = event.clipboardData.getData('text/plain');
                const input = incoming_lines(paste_data, true);
                const lines = input.lines;

                if (lines.length === 0) return;

                const written = [];
                if (active_element.tagName === 'JO-LINE') {
                    // Paste into an existing line
                    active_element.textContent = lines[0];
                    active_element.recalculate();
                    written.push(active_element);

                    let current_line = active_element;
                    for (let i = 1; i < lines.length; i++) {
                        current_line = current_line.add_new_line_after(lines[i]);
                        written.push(current_line);
                    }
                    if (lines.length > 1) {
                        current_line.focus();
                    }
                } else {
                    // Paste into the sheet but not a specific line, append to end
                    lines.forEach(line_content => {
                        written.push(add_calc_line(line_content));
                    });
                }
                
                document.getElementById('sheet').update_total();
                show_conversion_notice(input, written);
            }
        });
        return opening;
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { convert_decimal_commas, locale_uses_decimal_comma, load_paste_comma, toggle_paste_comma, PASTE_COMMA_STORAGE_KEY,
        TOTAL_POSITION_STORAGE_KEY, toggle_total_position, load_total_position, HELP_EXAMPLES, handle_sheet_list_keys, open_help_dialog, try_help_example, round_for_display, load_decimals, toggle_decimals, DECIMALS_STORAGE_KEY, show_message, init_sidebar, handle_header_keys, toggle_sidebar, sync_sidebar_layout, set_more_open, SIDEBAR_STORAGE_KEY, sheet_export, export_sheet, import_sheet_text, import_sheet_file, init_sheet_files, encode_shared_sheet, decode_shared_sheet, share_sheet, save_shared_sheet, render_shortsave_list, new_sheet, open_shortsave, delete_shortsave, list_shortsaves, sheet_total, ACTIVE_STORAGE_KEY, STORE_STORAGE_KEY, JoLine, JoSheet, classify_line, evaluate_sheet, handle_url_params, reset_sheet, SHEET_STORAGE_KEY, sheet_name, new_sheet_id, load_store, save_store };
}

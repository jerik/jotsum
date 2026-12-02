// @ts-check
const { test, expect } = require('@playwright/test');

// @todo setup web server with correct ssl, perhaps via docker?
// disable HTTPS errors
// https://stackoverflow.com/a/75547151/1933185


// https://playwright.dev/docs/writing-tests
// test jotsum
test.beforeEach(async ({ page }) => {
  await page.goto('/jotsum.html');
});

test('F2 shows keyboard shortcuts in three sections', async ({ page }) => {
  await page.keyboard.press('F2');

  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(['Help', 'Saved sheets', 'Sheet']);
});

test('Alt+C copies the displayed total', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/jotsum.html?text=' + encodeURIComponent('12\n8'));
  await expect(page.locator('#total')).toHaveText('20');

  await page.keyboard.press('Alt+c');

  await expect(page.getByText('Total copied: 20', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('20');
});

test('the bottom total value copies by click, Enter and Space', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/jotsum.html?text=' + encodeURIComponent('12\n8'));
  const row = page.locator('#total-row');
  const copy = row.getByRole('button', { name: 'Copy total' });
  await expect(row.getByRole('button')).toHaveCount(2);
  await expect(copy).toHaveCSS('cursor', 'pointer');
  await row.locator('#total').click();
  await expect(page.getByText('Total copied: 20', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('20');

  await row.locator('#total-position').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(copy).toBeFocused();
  await expect(copy).toHaveCSS('outline-style', 'solid');
  for (const key of ['Enter', 'Space']) {
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await page.keyboard.press(key);
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('20');
  }
});

test('the delete sheet dialog keeps a sheet on Cancel or Escape and deletes on confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 900 });
  await page.goto('/jotsum.html?text=' + encodeURIComponent('# Groceries\n20'));
  await page.getByRole('button', { name: 'Saved sheets (1)' }).click();
  const entry = page.getByRole('button', { name: 'Groceries, total 20', exact: true });
  const remove = page.getByRole('button', { name: 'Delete “Groceries”', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Delete sheet?' });
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  for (const dismiss of [() => cancel.click(), () => page.keyboard.press('Escape')]) {
    await remove.click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Groceries');
    await expect(cancel).toBeFocused();
    await dismiss();
    await expect(dialog).toBeHidden();
    await expect(entry).toBeFocused();
  }
  await entry.press('Delete');
  await expect(cancel).toBeFocused();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(entry).toHaveCount(0);
  await expect(page.locator('#sidebar-title')).toBeFocused();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Saved sheets (0)' })).toBeVisible();
});

test('Alt+C reports that an empty sheet has no total to copy', async ({ page }) => {
  await expect(page.locator('#total')).toHaveClass(/is-placeholder/);

  await page.keyboard.press('Alt+c');

  await expect(page.getByText('No total to copy.', { exact: true })).toBeVisible();
});

test('initial start of page with line and sum', async ({ page }) => {
  await expect(page).toHaveTitle('jotsum · R4');

  const jol = await page.locator('//jo-line').count(); 
  const jos = await page.locator('//jo-sum').count(); 
  await expect(jol).toBe(1); 
  await expect(jos).toBe(1); 

  // first jo-line setup: add_calc_line('Start typing, e.g. 3 apples + 4 pears');
  // @todo does not work
  // await expect(jos).toHaveText('7');
  
});

// https://playwright.dev/docs/running-tests
test('Enter on the last line creates a new empty input field', async ({ page }) => {
  const jol_before = await page.locator('//jo-line').count(); 
  const jos_before = await page.locator('//jo-sum').count(); 
  // console.log(before); 

  // Expect a title "to contain" a substring.
  await page.locator('jo-line').last().press('End');
  await page.locator('jo-line').last().press('Enter');
  // https://www.marketingscoop.com/tech/web-scraping/playwright-how-to-find-elements-by-xpath-in-playwright/
  const jol_after = await page.locator('//jo-line').count(); 
  const jos_after = await page.locator('//jo-sum').count(); 

  // https://playwright.dev/docs/test-assertions
  await expect(jol_after).toBe(jol_before + 1); 
  await expect(jos_after).toBe(jos_before + 1); 
});

test('add a new calculation', async ({page}) => {
  await expect(page).toHaveTitle(/jotsum/);
  await page.locator('jo-line').last().press('End');
  await page.locator('jo-line').last().press('Enter');

  await expect(page.locator('jo-line')).toHaveCount(2);
  await expect(page.locator('//jo-line')).toHaveCount(2);

  const secondLine = page.locator('//jo-line [2]');
  await secondLine.click(); 
  await secondLine.fill('2 eyes + 1 nose');

  const secondSum = secondLine.locator('xpath=following-sibling::jo-sum[1]');
  await expect(secondSum).toHaveText('3'); // 2+1 -> 3

});

test('negative amount keeps its sign in the sum and total', async ({ page }) => {
  const text = 'Tanken -45.50 EUR';
  await page.goto('/jotsum.html?text=' + encodeURIComponent(text));

  const line = page.locator('jo-line').first();
  const sum = line.locator('xpath=following-sibling::jo-sum[1]');
  await expect(sum).toHaveText('-45.50');
  await expect(page.locator('#total')).toHaveText('-45.50');
});

test('apostrophe escapes a number so it is not counted', async ({ page }) => {
  const text = "Rechnung '2024 Material 500";
  await page.goto('/jotsum.html?text=' + encodeURIComponent(text));

  const line = page.locator('jo-line').first();
  const sum = line.locator('xpath=following-sibling::jo-sum[1]');
  await expect(sum).toHaveText('500');
});

test('a variable defined on one line is usable on a later line', async ({ page }) => {
  const text = ':rate = 85\nConsulting 12 * :rate\n:a = 1 1';
  await page.goto('/jotsum.html?text=' + encodeURIComponent(text));

  const lines = page.locator('jo-line');
  await expect(lines).toHaveCount(3);

  const defLine = lines.nth(0);
  const defSum = defLine.locator('xpath=following-sibling::jo-sum[1]');
  await expect(defLine).toHaveClass(/is-definition/);
  await expect(defSum).toHaveClass(/is-definition/);

  const secondLine = lines.nth(1);
  const secondSum = secondLine.locator('xpath=following-sibling::jo-sum[1]');
  await expect(secondSum).toHaveText('1020');
  await expect(defSum).toHaveCSS('font-style', 'italic');
  const resolveColours = () => page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('span'));
    const colours = ['--definition', '--error'].map(token => {
      probe.style.color = `var(${token})`;
      return getComputedStyle(probe).color;
    });
    probe.remove();
    return colours;
  });
  const [definitionColour, errorColour] = await resolveColours();
  await expect(defLine).toHaveCSS('color', definitionColour);
  await expect(defSum).toHaveCSS('color', definitionColour);
  await expect(secondSum).not.toHaveCSS('color', definitionColour);
  await defLine.focus();
  await expect(defLine).toHaveClass(/is-active/);
  await expect(defLine).toHaveCSS('color', definitionColour);
  const brokenSum = lines.nth(2).locator('xpath=following-sibling::jo-sum[1]');
  await expect(brokenSum).toHaveClass(/is-definition/);
  await expect(brokenSum).toHaveText('?');
  await expect(brokenSum).toHaveCSS('font-style', 'normal');
  await expect(brokenSum).toHaveCSS('color', errorColour);
  await page.emulateMedia({ colorScheme: 'dark' });
  const [darkDefinitionColour, darkErrorColour] = await resolveColours();
  expect(darkDefinitionColour).not.toBe(definitionColour);
  await expect(defLine).toHaveCSS('color', darkDefinitionColour);
  await expect(defSum).toHaveCSS('color', darkDefinitionColour);
  await expect(brokenSum).toHaveCSS('color', darkErrorColour);
  await expect(page.locator('#total')).toHaveText('1020');
});

test('a separator line shows a subtotal that is not double counted', async ({ page }) => {
  const text = 'A 100\nB 200\n---\nC 50';
  await page.goto('/jotsum.html?text=' + encodeURIComponent(text));

  const lines = page.locator('jo-line');
  await expect(lines).toHaveCount(4);

  const sepLine = lines.nth(2);
  await expect(sepLine).toHaveClass(/is-separator/);
  const sepSum = sepLine.locator('xpath=following-sibling::jo-sum[1]');
  await expect(sepSum).toHaveText('300');

  await expect(page.locator('#total')).toHaveText('350'); // not 650
});

test(':PREV references the preceding subtotal block', async ({ page }) => {
  const text = '12\n8\n---\nVAT :PREV * 0.19';
  await page.goto('/jotsum.html?text=' + encodeURIComponent(text));

  const lines = page.locator('jo-line');
  await expect(lines).toHaveCount(4);

  const lastLine = lines.nth(3);
  const lastSum = lastLine.locator('xpath=following-sibling::jo-sum[1]');
  await expect(lastSum).toHaveText('3.80');

  await expect(page.locator('#total')).toHaveText('23.80');
});

test('editing an earlier line live-recalculates a later line through a variable', async ({ page }) => {
  const text = ':rate = 10\nx 2 * :rate';
  await page.goto('/jotsum.html?text=' + encodeURIComponent(text));

  const lines = page.locator('jo-line');
  await expect(lines).toHaveCount(2);

  const firstLine = lines.nth(0);
  const secondSum = lines.nth(1).locator('xpath=following-sibling::jo-sum[1]');
  await expect(secondSum).toHaveText('20');

  await firstLine.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await page.keyboard.type(':rate = 20');

  await expect(secondSum).toHaveText('40');
});

test('a structurally broken line is marked as an error and excluded from the total', async ({ page }) => {
  const text = 'A 100\n(2+3) (4+5)\nB 50';
  await page.goto('/jotsum.html?text=' + encodeURIComponent(text));

  const lines = page.locator('jo-line');
  await expect(lines).toHaveCount(3);

  const brokenLine = lines.nth(1);
  const brokenSum = brokenLine.locator('xpath=following-sibling::jo-sum[1]');

  await expect(brokenLine).toHaveClass(/is-error/);
  await expect(brokenSum).toHaveClass(/is-error/);
  await expect(brokenSum).toHaveText('?');

  await expect(page.locator('#total')).toHaveText('150'); // not 155, the broken line is excluded
});

test('the example on an empty sheet is a hint, not text you have to delete', async ({ page }) => {
  const firstLine = page.locator('jo-line').first();
  const firstSum = page.locator('jo-sum').first();

  // The hint is shown, but the line itself is empty - nothing to delete.
  await expect(firstLine).toHaveClass(/is-placeholder/);
  await expect(firstLine).toHaveAttribute('data-placeholder', 'Start typing, e.g. 3 apples + 4 pears');
  await expect(firstLine).toHaveText('');
  await expect(firstSum).toHaveText('7');
  await expect(firstSum).toHaveClass(/is-placeholder/);

  // The hint stays while the line merely has focus - you are meant to read it.
  await firstLine.click();
  await expect(firstLine).toHaveClass(/is-placeholder/);

  // It goes away as soon as you type, and the line is clean underneath.
  await page.keyboard.type('Tanken -45.50 EUR');
  await expect(firstLine).not.toHaveClass(/is-placeholder/);

  await expect(firstLine).toHaveText('Tanken -45.50 EUR');
  await expect(firstSum).toHaveText('-45.50');
  await expect(page.locator('#total')).toHaveText('-45.50');
});

test('the hint does not come back after typing and clearing the line', async ({ page }) => {
  const firstLine = page.locator('jo-line').first();

  // Typing straight away, without clicking first - the line already has focus.
  await page.keyboard.type('abc 12');
  await expect(firstLine).not.toHaveClass(/is-placeholder/);

  // Clearing it again must leave an empty line, not the hint.
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Backspace');
  }
  await expect(firstLine).toHaveText('');
  await expect(firstLine).not.toHaveClass(/is-placeholder/);
  await expect(firstLine).not.toHaveAttribute('data-placeholder', /.*/);
  await expect(page.locator('jo-sum').first()).toHaveText('0');

  // And the line stays a single row - a leftover <br> must not stack the hint.
  const box = await firstLine.boundingBox();
  expect(box.height).toBeLessThan(45);
});

test('several spaces in a row still calculate', async ({ page }) => {
  // contenteditable stores every second space as a non-breaking space, which
  // used to be swallowed into the number and made the line collapse to 0.
  const line = page.locator('jo-line').first();
  await line.click();
  await page.keyboard.type('18 +    23');

  const raw = await line.evaluate(el => el.textContent);
  expect(raw).toContain('\u00A0'); // the browser really did insert one

  await expect(page.locator('jo-sum').first()).toHaveText('41');
  await expect(page.locator('#total')).toHaveText('41');
});

test('two numbers without an operator between them are an error', async ({ page }) => {
  const text = '18 + 12 mirakel 20 + 10\n18 + 12 mirakel + 20 + 10';
  await page.goto('/jotsum.html?text=' + encodeURIComponent(text));

  const lines = page.locator('jo-line');
  const sums = page.locator('jo-sum');

  // Glued together by a word: ambiguous, so it is reported instead of summing to 60.
  await expect(lines.nth(0)).toHaveClass(/is-error/);
  await expect(sums.nth(0)).toHaveText('?');

  // The same line with an operator in place calculates normally.
  await expect(sums.nth(1)).toHaveText('60');
  await expect(page.locator('#total')).toHaveText('60');
});

test('the error explanation sits on the ? as well as on the line', async ({ page }) => {
  // The "?" is what you point at, so the tooltip has to be there too.
  await page.goto('/jotsum.html?text=' + encodeURIComponent('Split 10 / 0\nB 50'));
  await page.locator('jo-line').first().blur();

  const line = page.locator('jo-line').first();
  const sum = page.locator('jo-sum').first();

  await expect(sum).toHaveText('?');
  await expect(sum).toHaveAttribute('title', 'Division by zero');
  await expect(line).toHaveAttribute('title', 'Division by zero');

  // A healthy line carries no leftover tooltip.
  await expect(page.locator('jo-sum').nth(1)).not.toHaveAttribute('title', /.*/);
});

test('the hint survives a focus that arrives after the page was built', async ({ page }) => {
  // Opening the link in a background tab delivers the focus event only when
  // the tab is activated, which is after the hint was set up. Hanging the
  // hint on focus used to wipe it out in exactly that case, leaving an empty
  // sheet with no clue how to use it.
  const firstLine = page.locator('jo-line').first();

  await firstLine.blur();
  await firstLine.focus();

  await expect(firstLine).toHaveClass(/is-placeholder/);
  await expect(firstLine).toHaveAttribute('data-placeholder', 'Start typing, e.g. 3 apples + 4 pears');
  await expect(page.locator('jo-sum').first()).toHaveText('7');
});

test('the edited sheet survives a reload with blank lines and recalculated totals', async ({ page }) => {
  const lines = page.locator('jo-line');
  await lines.first().fill(':rate = 10');
  await lines.last().press('End');
  await lines.last().press('Enter');
  await lines.last().press('End');
  await lines.last().press('Enter');
  await lines.nth(2).fill('Work 2 * :rate');
  await lines.first().fill(':rate = 25');

  await page.reload();

  await expect(lines).toHaveText([':rate = 25', '', 'Work 2 * :rate']);
  await expect(page.locator('#total')).toHaveText('50');
});

test('URL text overrides the saved sheet and new sheet clears both', async ({ page }) => {
  await page.locator('jo-line').first().fill('Saved 100');
  await page.goto('/jotsum.html?text=' + encodeURIComponent('Discount 10%\nCost 20'));
  await expect(page.locator('jo-line')).toHaveText(['Discount 10%', 'Cost 20']);
  await page.goto('/jotsum.html');
  await expect(page.locator('jo-line')).toHaveText(['Discount 10%', 'Cost 20']);

  await page.goto('/jotsum.html?text=Shared%2050');
  await page.getByRole('button', { name: 'New sheet' }).click();
  await expect(page.locator('jo-line')).toHaveText(['']);
  expect(await page.evaluate(() => localStorage.getItem('jotsum.sheet'))).toBeNull();
  expect(new URL(page.url()).searchParams.has('text')).toBe(false);
  await page.reload();
  await expect(page.locator('jo-line')).toHaveText(['']);
  expect(await page.evaluate(() => localStorage.getItem('jotsum.sheet'))).toBeNull();
});

test('an empty URL text overrides a saved sheet', async ({ page }) => {
  await page.locator('jo-line').first().fill('Saved 100');
  await page.goto('/jotsum.html?text=');
  await expect(page.locator('jo-line')).toHaveText(['']);
  await expect(page.locator('#total')).toHaveText('0');
});

test('malformed or unavailable storage leaves the sheet usable', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('jotsum.sheet', '{broken'));
  await page.reload();
  await expect(page.locator('jo-line')).toHaveText(['']);

  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new Error('Storage unavailable'); }
    });
  });
  await page.reload();
  await page.locator('jo-line').first().fill('Cost 42');
  await expect(page.locator('#total')).toHaveText('42');
  await page.getByRole('button', { name: 'New sheet' }).click();
  await expect(page.locator('jo-line')).toHaveText(['']);
});

test('messages overlay the sheet and Esc dismisses the newest', async ({ page }) => {
  const sheet = page.locator('#sheet');
  const before = await sheet.boundingBox();
  await page.evaluate(() => show_message({ tone: 'error', text: 'Could not open test file. Try again.' }));
  await expect(page.locator('#messages [role="alert"]')).toContainText('Try again.');
  expect(await sheet.boundingBox()).toEqual(before);
  await expect(page.locator('#messages button[aria-label="Dismiss"]')).toHaveAttribute('title', 'Dismiss (Esc)');
  await page.keyboard.press('Escape');
  await expect(page.locator('#messages .message')).toHaveCount(0);
  expect(await sheet.boundingBox()).toEqual(before);
});


test('Ctrl+Delete clears the only line and keeps it ready for typing', async ({ page }) => {
  await page.goto('/jotsum.html?text=5');
  const line = page.locator('jo-line');
  await line.focus();
  await page.keyboard.press('Control+Delete');

  await expect(line).toHaveCount(1);
  await expect(page.locator('jo-sum')).toHaveCount(1);
  await expect(line).toHaveText('');
  await expect(line).toBeFocused();
  await expect(page.locator('#total')).toHaveText('0');
  await page.keyboard.type('7');
  await expect(line).toHaveText('7');
});

test('Ctrl+Delete removes the middle line and updates the total', async ({ page }) => {
  await page.goto('/jotsum.html?text=' + encodeURIComponent('1\n2\n3'));
  const lines = page.locator('jo-line');
  await lines.nth(1).focus();
  await page.keyboard.press('Control+Delete');

  await expect(lines).toHaveCount(2);
  await expect(lines).toHaveText(['1', '3']);
  await expect(page.locator('jo-sum')).toHaveCount(2);
  await expect(lines.nth(1)).toBeFocused();
  await expect(page.locator('#total')).toHaveText('4');
});

test('Ctrl+Delete on the only line saves the cleared sheet', async ({ page }) => {
  const line = page.locator('jo-line');
  await line.first().fill('Saved 5');
  await page.reload();
  await expect(line).toHaveText(['Saved 5']);

  await line.first().focus();
  await page.keyboard.press('Control+Delete');
  await page.reload();

  await expect(line).toHaveText(['']);
  await expect(page.locator('#total')).toHaveText('0');
});

test('total aligns with the sheet at every layout width and position', async ({ page }) => {
  await page.goto('/jotsum.html?text=' + encodeURIComponent('12\n8'));
  for (const width of [320, 400, 875, 1400, 2560]) {
    await page.setViewportSize({ width, height: width === 875 ? 600 : 900 });
    for (const pinned of [false, true]) {
      await page.evaluate(pinned => document.body.classList.toggle('sidebar-pinned', pinned), pinned);
      for (const top of [false, true]) {
        if (top) await page.locator('#total-row #total-position').click();
        await expect(page.locator('#total')).toBeVisible();
        const total = page.locator('#total');
        const resultStyle = await page.locator('jo-sum').first().evaluate(sum => {
          const style = getComputedStyle(sum);
          return {
            'font-family': style.fontFamily, 'font-size': style.fontSize,
            'background-color': style.backgroundColor, color: style.color,
            padding: style.padding, height: style.height
          };
        });
        for (const [property, value] of Object.entries(resultStyle)) {
          await expect(total).toHaveCSS(property, value);
        }
        await expect(total).toHaveCSS('font-weight', '700');
        const edges = await page.evaluate(top => {
          const rect = selector => document.querySelector(selector).getBoundingClientRect();
          const textRect = element => {
            const range = document.createRange();
            range.selectNodeContents(element);
            return range.getBoundingClientRect();
          };
          return {
            sheet: rect('.content').toJSON(),
            label: textRect(document.querySelector(top ? '#top-total-inner .total-label' : '#total-row .total-label')).left,
            line: textRect(document.querySelector('jo-line')).left,
            total: rect('#total').right,
            totalText: textRect(document.querySelector('#total')).right,
            results: Array.from(document.querySelectorAll('jo-sum'), sum => sum.getBoundingClientRect().right),
            resultText: Array.from(document.querySelectorAll('jo-sum'), sum => textRect(sum).right),
            header: rect('.wrap').toJSON(),
            drawer: rect('#drawer-toggle').left,
            more: rect('#more-toggle').right,
            topTotal: rect('.top-total').toJSON(),
            width: document.documentElement.clientWidth
          };
        }, top);
        expect(Math.abs(edges.label - edges.line)).toBeLessThanOrEqual(1);
        for (const result of edges.results) expect(Math.abs(edges.total - result)).toBeLessThanOrEqual(1);
        for (const result of edges.resultText) expect(Math.abs(edges.totalText - result)).toBeLessThanOrEqual(1);
        if (width >= 1400) expect(edges.sheet.width).toBeLessThanOrEqual(760);
        expect(Math.abs(edges.header.left - edges.sheet.left)).toBeLessThanOrEqual(1);
        expect(Math.abs(edges.header.right - edges.sheet.right)).toBeLessThanOrEqual(1);
        expect(Math.abs(edges.drawer - edges.sheet.left)).toBeLessThanOrEqual(1);
        expect(Math.abs(edges.more - edges.sheet.right)).toBeLessThanOrEqual(1);
        if (top) {
          const pageBackground = await page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor);
          const topRow = page.locator('.top-total');
          await expect(topRow).toHaveCSS('position', 'fixed');
          await expect(topRow).toHaveCSS('background-color', pageBackground);
          await expect(topRow).toHaveCSS('border-bottom-width', '1px');
          await expect(topRow).toHaveCSS('box-shadow', 'none');
          expect(Math.abs(edges.topTotal.left - edges.sheet.left)).toBeLessThanOrEqual(1);
          expect(Math.abs(edges.topTotal.right - edges.sheet.right)).toBeLessThanOrEqual(1);
          await page.locator('#top-total-inner #total-position').click();
        }
        const sidebarWidth = pinned && width >= 700 ? 260 : 0;
        expect(Math.abs(edges.sheet.left - sidebarWidth - (edges.width - edges.sheet.right))).toBeLessThanOrEqual(1);
      }
    }
  }
});

test('the total rows mirror separator spacing and use sheet typography', async ({ page }) => {
  await page.goto('/jotsum.html?text=' + encodeURIComponent('12\n8'));
  const measure = top => page.evaluate(top => {
    const row = document.querySelector(top ? '.top-total' : '#total-row');
    const rect = row.getBoundingClientRect();
    const style = getComputedStyle(row);
    const separator = top
      ? rect.bottom - parseFloat(style.borderBottomWidth)
      : rect.top + parseFloat(style.borderTopWidth);
    const gap = selector => {
      const box = row.querySelector(selector).getBoundingClientRect();
      return top ? separator - box.bottom : box.top - separator;
    };
    const label = getComputedStyle(row.querySelector('.total-label'));
    const line = getComputedStyle(document.querySelector('jo-line'));
    return {
      gaps: [gap('#total'), gap('#total-position')],
      inset: parseFloat(style.getPropertyValue('--top-total-inset')),
      labelFamily: label.fontFamily,
      labelSize: label.fontSize,
      labelWeight: label.fontWeight,
      lineFamily: line.fontFamily,
      lineSize: line.fontSize
    };
  }, top);

  const bottom = await measure(false);
  await page.getByRole('button', { name: 'Move total to top' }).click();
  const top = await measure(true);
  for (const [index, topGap] of top.gaps.entries()) {
    expect(Math.abs(topGap - top.inset)).toBeLessThanOrEqual(1);
    expect(Math.abs(bottom.gaps[index] - topGap)).toBeLessThanOrEqual(1);
  }
  for (const row of [bottom, top]) {
    expect(row.labelFamily).toBe(row.lineFamily);
    expect(row.labelSize).toBe(row.lineSize);
    expect(row.labelWeight).toBe('400');
  }
});

test('the total arrow stays clear of the scrollbar on a long sheet', async ({ page }) => {
  const text = Array(80).fill('123456').join('\n');
  const url = '/jotsum.html?text=' + encodeURIComponent(text);
  const arrow = page.locator('#total-position');
  for (const width of [320, 400, 700, 875, 1400]) {
    await page.setViewportSize({ width, height: 600 });
    for (const pinned of width >= 700 ? [false, true] : [false]) {
      await page.evaluate(pinned => localStorage.setItem('jotsum.sidebar-pinned', String(pinned)), pinned);
      await page.goto(url);
      if (pinned) await expect(page.locator('body')).toHaveClass(/\bsidebar-pinned\b/);
      else await expect(page.locator('body')).not.toHaveClass(/\bsidebar-pinned\b/);
      for (const top of [false, true]) {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        const activeArrow = page.locator(top ? '.top-total #total-position' : '#total-row #total-position');
        await expect(activeArrow).toBeInViewport({ ratio: 1 });
        const box = await activeArrow.boundingBox();
        const value = await page.locator('#total').boundingBox();
        const clientWidth = await page.evaluate(() => document.documentElement.clientWidth);
        expect(box.x + box.width).toBeLessThanOrEqual(clientWidth - 16);
        expect(box.x).toBeGreaterThanOrEqual(value.x + value.width);
        await arrow.click();
      }
    }
  }
});

test('moving the total to the top and tabbing to copy preserve the scroll position', async ({ page }) => {
  await page.setViewportSize({ width: 875, height: 600 });
  const text = Array(40).fill('123456').join('\n');
  await page.goto('/jotsum.html?text=' + encodeURIComponent(text));
  const bottom = await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    return window.scrollY;
  });
  expect(bottom).toBeGreaterThan(500);
  await expect(page.locator('#total-row #total-position')).toBeInViewport({ ratio: 1 });
  const arrow = page.locator('#total-position');
  await arrow.click();
  await expect(page.locator('.top-total #total-position')).toBeFocused();
  const afterClick = await page.evaluate(() => window.scrollY);
  expect(afterClick).toBeGreaterThanOrEqual(bottom - 3);

  await page.keyboard.press('Tab');
  await expect(page.locator('#top-total-copy')).toBeFocused();
  const afterTab = await page.evaluate(() => window.scrollY);
  expect(afterTab).toBeGreaterThanOrEqual(bottom - 3);
  expect(afterTab).toBeGreaterThanOrEqual(afterClick - 3);

  const checkOutline = async control => {
    const edges = await control.evaluate(button => {
      const style = getComputedStyle(button);
      return {
        outlineStyle: style.outlineStyle,
        outlineTop: button.getBoundingClientRect().top -
          parseFloat(style.outlineWidth) - parseFloat(style.outlineOffset),
        headerBottom: document.querySelector('.site-header').getBoundingClientRect().bottom
      };
    });
    expect(edges.outlineStyle).toBe('solid');
    expect(edges.outlineTop).toBeGreaterThanOrEqual(edges.headerBottom);
  };
  await checkOutline(page.locator('#top-total-copy'));
  await page.keyboard.press('Shift+Tab');
  await expect(arrow).toBeFocused();
  await checkOutline(arrow);
  const rowTop = await page.locator('.top-total').evaluate(row => row.getBoundingClientRect().top);
  const headerBottom = await page.locator('.site-header').evaluate(header => header.getBoundingClientRect().bottom);
  expect(rowTop).toBeLessThan(headerBottom);
});

test('a short sheet shows its total directly below the last line', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('/jotsum.html?text=' + encodeURIComponent('12\n8'));
  await expect(page.locator('.top-total')).toBeHidden();
  await expect(page.locator('#total-row')).toBeInViewport();
  await expect(page.locator('#total')).toHaveText('20');
  const gap = await page.locator('#total-row').evaluate(row =>
    row.getBoundingClientRect().top - document.querySelector('jo-line:last-of-type').getBoundingClientRect().bottom);
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(60);
  await expect(page.locator('#total-pill')).toBeHidden();
});

test('the floating pill mirrors and copies an offscreen total until the row scrolls into view', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 875, height: 600 });
  await page.goto('/jotsum.html?text=' + encodeURIComponent(Array(60).fill('2').join('\n')));
  await page.locator('jo-line').first().focus();
  const pill = page.locator('#total-pill');
  await expect(pill).toBeVisible();
  await expect(pill).toHaveText('Σ 120');
  const position = await pill.evaluate(element => ({
    right: document.querySelector('.content').getBoundingClientRect().right - element.getBoundingClientRect().right,
    bottom: window.innerHeight - element.getBoundingClientRect().bottom
  }));
  expect(Math.abs(position.right)).toBeLessThanOrEqual(1);
  expect(position.bottom).toBe(16);
  await pill.click();
  await expect(page.getByText('Total copied: 120', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('120');
  const messageBottom = await page.locator('#messages').evaluate(element => element.getBoundingClientRect().bottom);
  const pillTop = await pill.evaluate(element => element.getBoundingClientRect().top);
  expect(messageBottom).toBeLessThanOrEqual(pillTop);

  await page.locator('#total-row').scrollIntoViewIfNeeded();
  await expect(page.locator('#total-row')).toBeInViewport();
  await expect(pill).toBeHidden();
});

test('the total switches between rows and remembers its position on reload', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 875, height: 600 });
  await page.goto('/jotsum.html?text=' + encodeURIComponent(Array(60).fill('2').join('\n')));
  const bottom = page.locator('#total-row');
  const top = page.locator('.top-total');
  const total = page.locator('#total');
  const header = page.locator('.site-header');
  await expect(top).toBeHidden();
  await expect(bottom.locator('#total')).toBeVisible();
  await expect(header).not.toContainText('120');
  await bottom.getByRole('button', { name: 'Move total to top' }).click();
  await expect(top).toBeInViewport();
  await expect(top.locator('#total-position')).toHaveAccessibleName('Move total to bottom');
  await expect(top.locator('#total')).toBeVisible();
  await expect(total).toHaveCount(1);
  await expect(total).toHaveText('120');
  await expect(bottom).toBeHidden();
  await expect(header).not.toContainText('120');
  await expect(page.locator('#total-pill')).toBeHidden();

  await page.reload();
  await page.locator('jo-line').first().focus();
  await expect(top.locator('#total')).toHaveText('120');
  await expect(top).toBeInViewport();
  await expect(bottom).toBeHidden();
  await expect(page.locator('#total-pill')).toBeHidden();
  await top.locator('#top-total-copy').click();
  await expect(page.getByText('Total copied: 120', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('120');
  await top.locator('#total-position').click();
  await expect(top).toBeHidden();
  await expect(bottom.locator('#total')).toBeVisible();
  await expect(bottom.locator('#total-position')).toHaveAccessibleName('Move total to top');
  await page.locator('jo-line').first().focus();
  await expect(page.locator('#total-pill')).toBeVisible();
  await page.reload();
  await expect(top).toBeHidden();
  await expect(bottom.locator('#total')).toHaveText('120');
});

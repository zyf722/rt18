// Run node tests/prepare-compat.mjs first. Load both versions of the original
// userscript and its Vue dependency. No selected text leaves the test browser.
async function testCompatibility(original) {
  const failures = [];
  const checks = [];
  for (const version of ['github', 'greasyfork']) {
    const base = `output/playwright/compat/${version}`;
    for (const rtFirst of [true, false]) {
      const page = await original.context().newPage();
      const order = version + (rtFirst ? ' rt18 first' : ' nbnhhsh first');
      const nb = '.nbnhhsh-box.nbnhhsh-box-pop';
      const replies = [];
      const pageUrl = 'https://weibo.com/__rt18_fixture';
      page.on('pageerror', (error) => failures.push(order + ': ' + error.message));
      await page.route('**/*', async (route) => {
        const request = route.request();
        if (request.url() === pageUrl) {
          return route.fulfill({
            contentType: 'text/html; charset=utf-8',
            body: '<!doctype html><style>body{margin:0;height:1800px;font:18px sans-serif}p{margin:0;position:absolute;top:36px;left:24px}</style><p>yyds 123456</p>',
          });
        }
        if (request.url() !== 'https://lab.magiconch.com/api/nbnhhsh/guess') return route.abort();
        const headers = {
          'access-control-allow-origin': 'https://weibo.com',
          'access-control-allow-credentials': 'true',
          'access-control-allow-headers': 'content-type',
          'access-control-allow-methods': 'POST',
        };
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        replies.push((data) => route.fulfill({ headers, json: data }));
      });
      try {
        await page.setViewportSize({ width: 1024, height: 760 });
        await page.goto(pageUrl);
        await page.evaluate(() => {
          const attach = Element.prototype.attachShadow;
          Element.prototype.attachShadow = function (options) {
            return (window.ui = attach.call(this, options));
          };
          window.GM_getValue = (_, fallback) => fallback;
          window.GM_setValue = () => {};
          window.GM_registerMenuCommand = () => {};
          window.GM_setClipboard = (value) => (window.copied = value);
          window.albums = [];
          window.GM_xmlhttpRequest = (req) => {
            if (req.url.includes('/album?')) albums.push(req);
            else queueMicrotask(req.onerror);
            return { abort: req.onabort };
          };
        });
        const rt = () => page.addScriptTag({ path: 'dist/rt18.user.js' });
        if (rtFirst) await rt();
        await page.addScriptTag({ path: base + '-vue.js' });
        await page.addScriptTag({ path: base + '.user.js' });
        if (!rtFirst) await rt();
        const translate = async (data) => {
          for (let i = 0; i < 100 && !replies.length; i++) await page.waitForTimeout(20);
          if (!replies.length) throw Error('missing guess request');
          await replies.shift()(data);
          await page.waitForSelector('.nbnhhsh-loading', { state: 'detached', timeout: 2000 });
        };
        const album = async () => {
          await page.waitForFunction(() => albums.length > 0, null, { timeout: 2000 });
          await page.evaluate(() => {
            const req = albums.shift();
            const id = Number(new URL(req.url).searchParams.get('id'));
            const data = {
              id,
              name: '测试作品 ' + id,
              author: ['示例作者'],
              tags: ['标签一', '标签二'],
              actors: ['示例角色'],
              works: ['示例系列'],
            };
            req.onload({ status: 200, responseText: JSON.stringify({ code: 200, data }) });
          });
          await page.waitForFunction(
            () => ui.querySelector('#jm-popup').dataset.state === 'done',
            null,
            { timeout: 2000 },
          );
        };
        const select = async (text, top, trigger = 'mouse') => {
          await page.evaluate(
            ({ text, top }) => {
              const p = document.querySelector('p');
              p.style.top = top + 'px';
              const next = p.cloneNode(false);
              next.textContent = text;
              p.replaceWith(next);
              getSelection().selectAllChildren(next);
            },
            { text, top },
          );
          if (trigger === 'keyboard') {
            await page.keyboard.press('Shift');
            // Reposition for the removed range while the new selection is pending.
            await page.evaluate(() => window.dispatchEvent(new Event('resize')));
          } else if (trigger === 'delayed') {
            // Let rt18's document listener finish before nbnhhsh's body listener runs.
            await page.evaluate(() => document.dispatchEvent(new MouseEvent('mouseup')));
            await album();
            await page.locator('body').dispatchEvent('keyup', { key: 'Control' });
          } else await page.locator('p').dispatchEvent('mouseup', { button: 0 });
          await page.waitForSelector('.nbnhhsh-loading', { timeout: 2000 });
        };
        const geometry = async (label, visibility = 'inside') => {
          await page.evaluate(
            () =>
              new Promise((done) =>
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => requestAnimationFrame(() => done())),
                ),
              ),
          );
          const { rt, other, overlap, inside } = await page.evaluate((selector) => {
            const a = ui.getElementById('jm-popup').getBoundingClientRect();
            const b = document.querySelector(selector).getBoundingClientRect();
            return {
              rt: [a.left, a.top, a.width, a.height],
              other: [b.left, b.top, b.width, b.height],
              overlap: a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom,
              inside:
                a.top >= 0 &&
                a.left >= 0 &&
                a.right <= innerWidth &&
                a.bottom <= innerHeight &&
                a.height > 0 &&
                b.height > 0,
            };
          }, nb);
          const expected = {
            inside,
            partial: rt[1] < 0 && rt[1] + rt[3] > 0,
            above: rt[1] + rt[3] < 0,
            below: rt[1] > page.viewportSize().height,
          };
          if (overlap || !expected[visibility] || !rt[3] || !other[3])
            failures.push({ order, label, rt, other });
          else checks.push(order + ' ' + label);
        };
        // Use native drag selection for the first query, including the actual mouseup.
        const target = await page.locator('p').boundingBox();
        const y = target.y + target.height / 2;
        await page.mouse.move(target.x + 1, y);
        await page.mouse.down();
        await page.mouse.move(target.x + target.width - 1, y, { steps: 10 });
        await page.mouse.up();
        if ((await page.evaluate(() => getSelection().toString())) !== 'yyds 123456')
          throw Error('Mouse did not select the full sample');
        await page.waitForSelector('.nbnhhsh-loading', { timeout: 2000 });
        checks.push(order + ' drag selection');
        await album();
        await geometry('loading');
        const data = [
          { name: 'yyds', trans: ['永远的神', '永远单身', '音乐大师', '悠悠读书'] },
          { name: '123456', trans: null },
        ];
        await translate(data);
        await geometry('translation expanded');
        if (rtFirst)
          await page.screenshot({
            path: `output/playwright/compat-${version}.png`,
            clip: { x: 0, y: 0, width: 440, height: 620 },
          });
        const pagePositions = () =>
          page.evaluate((nb) => {
            return [
              document.querySelector('p'),
              document.querySelector(nb),
              ui.getElementById('jm-popup'),
            ].flatMap((node) => {
              const rect = node.getBoundingClientRect();
              return [rect.left + window.scrollX, rect.top + window.scrollY];
            });
          }, nb);
        const scrollTo = async (y, label, visibility) => {
          const before = await pagePositions();
          await page.evaluate((y) => window.scrollTo(0, y), y);
          await geometry(label, visibility);
          const after = await pagePositions();
          if (before.some((top, i) => Math.abs(top - after[i]) > 1))
            failures.push({ order, label, before, after });
        };
        await scrollTo(70, 'selection above viewport with translation still visible');
        if (rtFirst && version === 'greasyfork')
          await page.screenshot({
            path: 'output/playwright/compat-scroll.png',
            clip: { x: 0, y: 0, width: 440, height: 520 },
          });
        await scrollTo(230, 'popup crosses the viewport edge without sticking', 'partial');
        if (rtFirst && version === 'greasyfork')
          await page.screenshot({
            path: 'output/playwright/compat-partial.png',
            clip: { x: 0, y: 0, width: 440, height: 360 },
          });
        await scrollTo(760, 'text and both popups leave the viewport together', 'above');
        await scrollTo(0, 'both return to view');
        const originalPositions = await pagePositions();
        await page.keyboard.press('PageDown');
        await page.waitForFunction(() => scrollY > 550, null, { timeout: 2000 });
        // Let the script's debounced keyboard selection handler finish as well.
        await page.waitForTimeout(140);
        await geometry('PageDown scrolls the two popups away', 'above');
        const scrolledPositions = await pagePositions();
        if (originalPositions.some((value, i) => Math.abs(value - scrolledPositions[i]) > 1))
          throw Error('Keyboard scroll changed document coordinates');
        await page.keyboard.press('Home');
        await page.waitForFunction(() => scrollY === 0, null, { timeout: 2000 });
        await page.waitForTimeout(140);
        await geometry('Home restores both popups');
        if (
          await page.evaluate(
            () => albums.length || ui.getElementById('jm-number').textContent !== '123456',
          )
        )
          throw Error('Scrolling should preserve the result without repeating the request');
        await page.setViewportSize({ width: 390, height: 480 });
        await geometry('compact viewport');
        const bottom = await page.evaluate(async () => {
          const popup = ui.getElementById('jm-popup');
          popup.scrollTop = popup.scrollHeight;
          await new Promise(requestAnimationFrame);
          const last = ui.getElementById('jm-details-container').lastElementChild.lastElementChild;
          return (
            popup.scrollTop > 0 &&
            last.getBoundingClientRect().bottom <= popup.getBoundingClientRect().bottom
          );
        });
        if (!bottom) throw Error('Cannot scroll to final detail on small screens');
        checks.push(order + ' scroll to last detail');
        await scrollTo(10, 'small page scroll while reading details');
        if (!(await page.evaluate(() => ui.getElementById('jm-popup').scrollTop > 0)))
          throw Error('Page scroll reset the detail scroll position');
        await scrollTo(0, 'restore page while reading details');
        await page.setViewportSize({ width: 980, height: 520 });
        await geometry('short desktop');
        await select('zqsg 654321', 180, 'keyboard');
        await translate([
          { name: 'zqsg', trans: ['真情实感'] },
          { name: '654321', trans: null },
        ]);
        await album();
        await geometry('translation before album');
        await scrollTo(80, 'scroll');
        const copy = await page.evaluate(() => {
          const button = ui.getElementById('jm-copy').getBoundingClientRect();
          return { x: button.x + button.width / 2, y: button.y + button.height / 2 };
        });
        await page.mouse.click(copy.x, copy.y);
        const copied = await page.evaluate(() => window.copied);
        if (copied !== '测试作品 654321') failures.push('copy broke');
        else checks.push(order + ' copy');
        await select('nb 543210', 148);
        await album();
        await translate([]);
        await page.waitForSelector(nb, { state: 'detached', timeout: 2000 });
        await page.waitForTimeout(80);
        const distance = await page.evaluate(
          () =>
            ui.getElementById('jm-popup').getBoundingClientRect().top -
            document.querySelector('p').getBoundingClientRect().bottom,
        );
        if (Math.abs(distance - 10) > 3) failures.push({ order, distance });
        else checks.push(order + ' reclaimed space');
        await select('JM 234567', 148, 'delayed');
        await geometry('late translation popup');
        await translate([
          { name: 'jm', trans: ['节目'] },
          { name: '234567', trans: null },
        ]);
        await geometry('late translation expanded');
        await select('xswl', 150);
        await translate([{ name: 'xswl', trans: ['笑死我了'] }]);
        await page.waitForFunction(() => ui.getElementById('jm-popup').hidden, null, {
          timeout: 2000,
        });
        if (
          (await page.evaluate(() => albums.length)) ||
          !(await page.locator(nb).innerText()).includes('笑死我了')
        )
          throw Error('Text-only selection must translate without triggering rt18');
        checks.push(order + ' letters alone');
        await select('678901', 156);
        await translate([{ name: '678901', trans: null }]);
        await album();
        await geometry('digits alone');
        await page.evaluate(() => window.scrollTo(0, 800));
        await select('jm 791112', 1120);
        await page.waitForFunction(() => albums.length === 1, null, { timeout: 2000 });
        await geometry('pending result at nonzero page offset');
        await scrollTo(0, 'pending selection below viewport', 'below');
        await translate([
          { name: 'jm', trans: ['节目'] },
          { name: '791112', trans: null },
        ]);
        await album();
        await geometry('offscreen request completed', 'below');
        await scrollTo(800, 'return to selection below');
        await page.mouse.click(600, 250);
        await page.waitForFunction(() => ui.getElementById('jm-popup').hidden, null, {
          timeout: 2000,
        });
        await page.waitForSelector(nb, { state: 'detached', timeout: 2000 });
        checks.push(order + ' click outside');
      } catch (error) {
        throw Error(
          JSON.stringify({
            order,
            message: error.message,
            checks,
            failures,
            ui: await page.evaluate(() => [
              ui?.getElementById('jm-popup')?.dataset.state,
              albums.length,
              getSelection().toString(),
            ]),
          }),
        );
      } finally {
        await page.close();
      }
    }
  }
  if (failures.length) throw Error(JSON.stringify(failures));
  return checks;
}

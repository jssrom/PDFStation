/**
 * Tests the real Android app on an emulator or a phone that `adb` can see. Another app ("Neighbour", in
 * android/neighbour) shares files with it and takes results from it.
 *
 *   npm run build:android
 *   android/gradlew -p android assembleDebug
 *   adb install -r android/app/build/outputs/apk/debug/app-debug.apk
 *   adb install -r android/neighbour/build/outputs/apk/debug/neighbour-debug.apk
 *   node tests/android/app.mjs
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as mupdf from 'mupdf';
import { _android as android } from 'playwright';

const APP = 'io.github.jssrom.pdfstation.test';
const NEIGHBOUR = 'io.github.jssrom.neighbour';
const OUT = 'test-results/android';
mkdirSync(OUT, { recursive: true });

const [device] = await android.devices();
assert.ok(device, 'no emulator or phone found');
device.setDefaultTimeout(60_000);
// adb's shell ends every line with \r\n, also inside files, so files travel as Base64.
const shell = async (command) => (await device.shell(command)).toString().replaceAll('\r', '');
const read = async (path, as = '') => Buffer.from(await shell(`${as} base64 "${path}" 2>/dev/null`), 'base64');
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function until(what, look, seconds = 45) {
  const end = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < end) {
    try {
      const found = await look();
      if (found) return found;
    } catch (error) { last = error; }
    await sleep(700);
  }
  throw new Error(`waited ${String(seconds)} s for ${what}${last ? `: ${last.message}` : ''}`);
}

/** Taps something that Android itself shows, such as an app in the share menu. */
async function onScreen() {
  await device.shell('rm -f /data/local/tmp/screen.xml');
  const note = await shell('uiautomator dump /data/local/tmp/screen.xml 2>&1');
  const xml = await shell('cat /data/local/tmp/screen.xml');
  return [...xml.matchAll(/<node [^>]*>/g)].map((m) => m[0]).concat(xml.includes('<node') ? [] : [note]);
}
async function tap(text) {
  let before = '';
  const spot = await until(`"${text}" on the screen`, async () => {
    const node = (await onScreen()).find((n) => n.includes(`text="${text}`) || n.includes(`content-desc="${text}`));
    const found = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node ?? '');
    const still = found !== null && found[0] === before; // not while the list is still moving
    before = found?.[0] ?? '';
    return still ? found : null;
  });
  const [x1, y1, x2, y2] = spot.slice(1).map(Number);
  await device.shell(`input tap ${String(Math.round((x1 + x2) / 2))} ${String(Math.round((y1 + y2) / 2))}`);
}

const picture = async (name) => { writeFileSync(`${OUT}/${name}.png`, await device.screenshot()); };
const shareFrom = (action, files) => device.shell(`am start -n ${NEIGHBOUR}/.SendActivity --es action ${action} --es files ${files}`);
const openPage = async () => {
  const view = await device.webView({ pkg: APP });
  const page = await view.page();
  page.setDefaultTimeout(60_000);
  page.on('pageerror', (error) => { console.log(`      error in the page: ${error.stack}`); });
  // The app asks before it leaves a page with open files. The tests leave on purpose.
  const leave = () => { window.addEventListener('beforeunload', (event) => { event.stopImmediatePropagation(); }, true); };
  await page.addInitScript(leave);
  await page.evaluate(leave);
  return page;
};
const pagesOf = (bytes) => mupdf.Document.openDocument(bytes, 'application/pdf').countPages();

let failed = 0;
async function check(name, test) {
  const start = Date.now();
  try {
    await test();
    console.log(`ok    ${name} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL  ${name}\n${error.stack}`);
    await picture(`failed-${String(failed)}`);
    const texts = (await onScreen()).map((n) => /package="([^"]*)"/.exec(n)?.[1] + ': ' + (/ text="([^"]+)"/.exec(n)?.[1] ?? /content-desc="([^"]+)"/.exec(n)?.[1] ?? '')).filter((t) => !t.endsWith(': '));
    console.log(`      on the screen: ${[...new Set(texts)].slice(0, 60).join(' | ')}`);
    console.log(await shell('dumpsys activity activities | grep -m3 -i resumed'));
    if ((await shell('dumpsys window | grep mCurrentFocus')).includes(APP) === false) await device.shell('input keyevent BACK'); // so that the next check starts clean
  }
}

await device.shell(`pm clear ${APP}`);
await device.shell('rm -rf /sdcard/Download/*');
await device.shell('settings put global window_animation_scale 0');
let page;

await check('a file shared from another app opens in PDF Station', async () => {
  await shareFrom('SEND', 'leak-black-box.pdf');
  page = await openPage();
  await page.getByTestId('file-start').getByText('leak-black-box.pdf').waitFor();
  await picture('shared');
});

await check('several files shared while the app is open are added', async () => {
  await shareFrom('SEND_MULTIPLE', 'clean-highlighter.pdf,leak-arabic-boxes.pdf');
  await until('three files', async () => await page.locator('.file-start__file').count() === 3);
});

await check('the app cannot reach the internet in any way', async () => {
  const wanted = await shell(`dumpsys package ${APP}`);
  assert.ok(!wanted.includes('android.permission.INTERNET'), 'the app has the internet permission');
  const reached = await page.evaluate(async () => {
    const tries = {
      fetch: () => fetch('https://example.com/', { mode: 'no-cors' }),
      picture: () => new Promise((yes, no) => { const img = new Image(); img.onload = yes; img.onerror = no; img.src = 'https://example.com/favicon.ico'; }),
      socket: () => new Promise((yes, no) => { const ws = new WebSocket('wss://echo.websocket.org/'); ws.onopen = yes; ws.onerror = no; }),
      beacon: () => (navigator.sendBeacon('https://example.com/', 'x') ? Promise.reject(new Error('queued, never sent')) : Promise.reject(new Error('refused'))),
      unknownPath: async () => { const r = await fetch('/no-such-file'); if (!r.ok) throw new Error('404'); },
    };
    const open = [];
    for (const [name, attempt] of Object.entries(tries)) {
      try { await Promise.race([attempt(), new Promise((_, no) => { setTimeout(() => { no(new Error('time')); }, 8000); })]); open.push(name); } catch { /* as it should be */ }
    }
    return open;
  });
  assert.deepEqual(reached, []);
});

await check('a result is saved into Downloads', async () => {
  await page.goto('https://localhost/');
  await shareFrom('VIEW', 'leak-black-box.pdf');
  await page.getByTestId('file-start').waitFor();
  await page.locator('.file-start__grid button').filter({ hasText: /smaller|compress/i }).first().click();
  await page.locator('.sticky-action-bar .btn--primary').click();
  await page.getByTestId('result-card').getByRole('button', { name: /^Download/ }).first().click();
  const name = await until('a file in Downloads', async () => (await shell('ls /sdcard/Download')).trim().split('\n').find((n) => n.endsWith('.pdf')));
  await picture('saved');
  assert.equal(pagesOf(await read(`/sdcard/Download/${name}`)), 2);
});

await check('a result goes to another app through the share menu', async () => {
  await page.getByTestId('result-card').getByRole('button', { name: /share/i }).first().click();
  await until('the share menu', async () => (await onScreen()).some((n) => n.includes('text="Sharing 1 file"')));
  await picture('share-menu');
  await until('the test app, at the end of the list', async () => {
    if ((await onScreen()).some((n) => n.includes('text="Neighbour'))) return true;
    await device.shell('input swipe 540 1900 540 500 300');
    return false;
  });
  await tap('Neighbour');
  const received = await until('the file in the other app', async () => {
    const bytes = await read('files/received.pdf', `run-as ${NEIGHBOUR}`);
    return bytes.subarray(0, 5).toString() === '%PDF-' ? bytes : null;
  });
  assert.equal(pagesOf(received), 2);
});

await check('Arabic text in a scan is read without any download', async () => {
  await page.goto('https://localhost/?tool=offline-ocr');
  await shareFrom('SEND', 'scanned-report-page-1.pdf');
  await page.getByLabel(/^Yes, I checked page 1/).check();
  await page.locator('.sticky-action-bar .btn--primary').click();
  await page.getByTestId('result-card').waitFor({ timeout: 240_000 });
  await picture('scan');
  console.log('DEBUG', await page.evaluate(() => {
    const one = window.PdfStationApp.begin('probe.pdf', 'application/pdf');
    const wrote = window.PdfStationApp.write(one, btoa('x'.repeat(400_000)));
    return [one, wrote, window.PdfStationApp.save(one, 'probe')];
  }), await shell('ls -la /sdcard/Download'));
  console.log('DEBUG card', (await page.getByTestId('result-card').innerText()).slice(0, 600));
  await page.getByTestId('result-card').getByRole('button', { name: /^Download/ }).first().click();
  await sleep(5000);
  console.log('DEBUG card after', (await page.getByTestId('result-card').innerText()).slice(0, 900), await shell('ls -la /sdcard/Download'));
  console.log('DEBUG log', await shell(`logcat -d --pid=$(pidof ${APP}) *:W | tail -25`));
  const name = await until('the scan in Downloads', async () => (await shell('ls /sdcard/Download')).split('\n').find((n) => n.startsWith('searchable-scanned') && n.endsWith('.pdf')));
  await sleep(1500);
  const doc = mupdf.Document.openDocument(await read(`/sdcard/Download/${name}`), 'application/pdf');
  const words = doc.loadPage(0).toStructuredText('').asText().match(/[\u0621-\u064A]{3,}/g) ?? [];
  console.log(`      ${String(words.length)} Arabic words, such as ${words.slice(0, 5).join(' ')}`);
  assert.ok(words.length > 20, 'the scan has no Arabic text');
});

await check('the camera scanner shows the camera', async () => {
  await device.shell(`pm grant ${APP} android.permission.CAMERA`);
  await page.goto('https://localhost/?tool=camera-scanner');
  await page.getByRole('button', { name: /open camera/i }).click();
  await until('a moving picture', () => page.evaluate(() => (document.querySelector('video')?.videoWidth ?? 0) > 0));
  await picture('camera');
});

await check('a file is chosen with the file window of Android', async () => {
  await page.goto('https://localhost/?tool=compress');
  const box = await page.evaluate(() => {
    const zone = document.querySelector('.dropzone-wrap');
    zone.scrollIntoView({ block: 'center' });
    const r = zone.getBoundingClientRect();
    return { x: (r.left + r.width / 2) * window.devicePixelRatio, y: (r.top + r.height / 2) * window.devicePixelRatio };
  });
  // The page starts below the status bar.
  const height = Number(/(\d+)x(\d+)/.exec(await shell('wm size'))[2]);
  const bars = height - await page.evaluate(() => window.innerHeight * window.devicePixelRatio);
  await picture('before-choosing');
  await device.shell(`input tap ${String(Math.round(box.x))} ${String(Math.round(box.y + bars / 2))}`);
  await sleep(3000);
  await picture('choosing');
  const name = 'leak-black-box-compressed.pdf'; // saved by an earlier check
  await tap(name.slice(0, 12));
  await until('the chosen file', async () => (await page.locator('body').innerText()).includes(name));
});

await check('the app starts the page again when Android ends its process', async () => {
  const pageProcess = async () => (await shell('ps -A -o PID,NAME')).split('\n').find((line) => line.includes('sandboxed_process'))?.trim();
  const before = await pageProcess();
  assert.ok(before, 'no page process found');
  await device.shell('input keyevent HOME');
  const session = await page.context().newCDPSession(page);
  void session.send('Page.crash').catch(() => null);
  await until('the end of the old process', async () => await pageProcess() !== before);
  await device.shell(`am start -n ${APP}/io.github.jssrom.pdfstation.MainActivity`);
  await until('the page', async () => (await onScreen()).some((n) => n.includes(`package="${APP}"`) && n.includes('text="Search')));
  assert.notEqual(await pageProcess(), before);
  await picture('started-again');
});

console.log(await shell(`logcat -d | grep -E "AndroidRuntime|INFO:CONSOLE" | tail -30`));
await device.close();
console.log(failed === 0 ? 'All checks passed.' : `${String(failed)} checks failed.`);
process.exit(failed === 0 ? 0 : 1);

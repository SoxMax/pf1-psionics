#!/usr/bin/env node
/**
 * Run Quench batches in a live Foundry instance via headless Chrome.
 *
 * Usage: node tools/run-quench.mjs [batchPattern]   (default "pf1-psionics.**")
 * Env:   FOUNDRY_URL (default http://localhost:30000)
 *        FOUNDRY_GM_PASSWORD (default empty)
 *        CHROME_PATH (default /usr/bin/google-chrome)
 *
 * Each run is a fresh page load, so module edits are picked up without restarting Foundry.
 * Exits non-zero on any test failure or load error.
 */
import { chromium } from "playwright-core";

const BASE_URL = process.env.FOUNDRY_URL ?? "http://localhost:30000";
const PASSWORD = process.env.FOUNDRY_GM_PASSWORD ?? "";
const CHROME = process.env.CHROME_PATH ?? "/usr/bin/google-chrome";
const PATTERN = process.argv[2] ?? "pf1-psionics.**";
const READY_TIMEOUT_MS = 120_000;
const RUN_TIMEOUT_MS = 600_000;

const moduleErrors = [];
let exitCode = 0;

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
try {
  const page = await browser.newPage();
  page.on("console", (msg) => {
    const text = msg.text();
    if (["error", "warning"].includes(msg.type()) && text.includes("pf1-psionics")) {
      moduleErrors.push(`[${msg.type()}] ${text}`);
    }
  });
  page.on("pageerror", (err) => {
    if (String(err.stack ?? err).includes("pf1-psionics")) moduleErrors.push(`[pageerror] ${err.message}`);
  });

  await page.goto(`${BASE_URL}/join`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('select[name="userId"]');
  await page.selectOption('select[name="userId"]', { label: "Gamemaster" });
  await page.fill('input[name="password"]', PASSWORD);
  await page.click('button[name="join"]');

  await page.waitForFunction(() => globalThis.game?.ready === true && globalThis.quench, null, {
    timeout: READY_TIMEOUT_MS,
  });

  const report = await page.evaluate(
    async ({ pattern, timeout }) => {
      const reported = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Timed out waiting for quenchReports")), timeout);
        Hooks.once("quenchReports", ({ json }) => {
          clearTimeout(timer);
          resolve(JSON.parse(json));
        });
      });
      // Quench's reporter needs its results window rendered, even headless.
      await quench.app.render({ force: true });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await quench.runBatches(pattern, { json: false });
      return reported;
    },
    { pattern: PATTERN, timeout: RUN_TIMEOUT_MS },
  );

  const { stats, failures } = report;
  console.log(`Quench ${PATTERN}: ${stats.passes} passed, ${stats.failures} failed, ${stats.pending ?? 0} pending (${stats.tests} total)`);
  for (const failure of failures) {
    console.log(`FAIL ${failure.fullTitle}\n     ${failure.err?.message ?? "(no message)"}`);
  }
  if (stats.failures > 0 || stats.tests === 0) {
    exitCode = 1;
    if (stats.tests === 0) console.log(`No tests matched pattern ${PATTERN}`);
  }
} catch (err) {
  console.error(`Runner error: ${err.message}`);
  exitCode = 1;
} finally {
  await browser.close();
}

if (moduleErrors.length) {
  console.log("Browser console messages mentioning pf1-psionics:");
  for (const line of moduleErrors) console.log(`  ${line}`);
  if (moduleErrors.some((line) => line.startsWith("[error]") || line.startsWith("[pageerror]"))) exitCode = 1;
}
process.exit(exitCode);

import { capture, createOwner, expect, test, testSuffix } from "./helpers";

/**
 * The board polls the server every twenty seconds. Most of those polls find
 * nothing, and on a metered connection that is somebody's data spent on a
 * copy of a screen they are not looking at.
 *
 * So the poll asks whether anything has changed. An unchanged board is
 * answered with an empty response, and the board is not redrawn.
 *
 * The requests are made by the page itself rather than by a separate test
 * client, because this is about what the app actually sends and receives: a
 * test client outside the browser does not carry the session cookie, and the
 * answer it gets would not be the answer the app gets.
 */
async function askTheBoard(page: import("@playwright/test").Page, query = "") {
  return page.evaluate(async (suffix) => {
    const householdId = new URL(window.location.href).searchParams.get("household");
    const itemsUrl = `/api/households/${householdId}/items${suffix}`;
    const first = await fetch(itemsUrl, { credentials: "same-origin" });
    const etag = first.headers.get("etag");
    const rows = ((await first.json()) as { data: unknown[] }).data.length;
    return { firstStatus: first.status, etag, rows };
  }, query);
}

test("an unchanged board is answered with an empty response", async ({ page }) => {
  await createOwner(page, "Poller");

  const first = await askTheBoard(page);
  expect(first.firstStatus).toBe(200);
  expect(first.etag).toBeTruthy();

  // The second answer says "nothing has changed" and carries no body at all.
  const second = await page.evaluate(async (etag) => {
    const householdId = new URL(window.location.href).searchParams.get("household");
    const response = await fetch(
      `/api/households/${householdId}/items?ifChangedSince=${encodeURIComponent(etag ?? "")}`,
      { credentials: "same-origin" },
    );
    const body = await response.text();
    return { status: response.status, length: body.length };
  }, first.etag);

  expect(second.status).toBe(304);
  expect(second.length).toBe(0);
});

test("a board that changed is answered in full, with a different validator", async ({ page }) => {
  await createOwner(page, "Poller");

  const first = await askTheBoard(page);
  await capture(page, `Something new ${testSuffix()}`);

  const second = await page.evaluate(async (etag) => {
    const householdId = new URL(window.location.href).searchParams.get("household");
    const response = await fetch(
      `/api/households/${householdId}/items?ifChangedSince=${encodeURIComponent(etag ?? "")}`,
      { credentials: "same-origin" },
    );
    const payload = (await response.json()) as { data: unknown[] };
    return {
      status: response.status,
      etag: response.headers.get("etag"),
      rows: payload.data.length,
    };
  }, first.etag);

  expect(second.status).toBe(200);
  expect(second.etag).not.toBe(first.etag);
  expect(second.rows).toBeGreaterThan(0);
});

test("a poll that finds nothing leaves the board alone", async ({ page }) => {
  await createOwner(page, "Poller");
  const text = `Still here ${testSuffix()}`;
  await capture(page, text);

  // Count the polls the board makes on its own.
  let polls = 0;
  page.on("response", (response) => {
    if (response.url().includes("/items") && response.request().method() === "GET") {
      polls += 1;
    }
  });

  // One poll happens on its own, twenty seconds in.
  await expect.poll(() => polls, { timeout: 45_000 }).toBeGreaterThan(0);

  // And the board is still there afterwards. A poll that found nothing must
  // not empty the board, however the browser chooses to deliver the answer.
  await expect(page.getByText(text, { exact: true })).toBeVisible();
});

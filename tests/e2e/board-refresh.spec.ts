import { capture, createOwner, expect, test, testSuffix } from "./helpers";

/**
 * The board polls the server every twenty seconds. Most of those polls find
 * nothing, and on a metered connection that is somebody's data spent on a
 * copy of a screen they are not looking at.
 *
 * So the poll asks whether anything has changed. An unchanged board is
 * answered with an empty response, and the board is not redrawn.
 */
test("an unchanged board is answered with an empty response", async ({ page }) => {
  await createOwner(page, "Poller");

  const householdId = new URL(page.url()).searchParams.get("household");
  expect(householdId).toBeTruthy();
  const url = `/api/households/${householdId}/items`;

  // The first answer is the whole board, with a validator to remember it by.
  const first = await page.request.get(url);
  expect(first.status()).toBe(200);
  const etag = first.headers()["etag"];
  expect(etag).toBeTruthy();

  // The second answer says "nothing has changed" and carries no body at all.
  const second = await page.request.get(`${url}?ifChangedSince=${encodeURIComponent(etag)}`);
  expect(second.status()).toBe(304);
  expect((await second.body()).length).toBe(0);
});

test("a board that changed is answered in full, with a different validator", async ({ page }) => {
  await createOwner(page, "Poller");

  const householdId = new URL(page.url()).searchParams.get("household");
  const url = `/api/households/${householdId}/items`;

  const first = await page.request.get(url);
  const etag = first.headers()["etag"];

  await capture(page, `Something new ${testSuffix()}`);

  const second = await page.request.get(`${url}?ifChangedSince=${encodeURIComponent(etag)}`);
  expect(second.status()).toBe(200);
  expect(second.headers()["etag"]).not.toBe(etag);
  expect((await second.json()).data.length).toBeGreaterThan(0);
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

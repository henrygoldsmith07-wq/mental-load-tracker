import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_TEST_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey =
  process.env.SUPABASE_TEST_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

const canRun = Boolean(url && anonKey && serviceRoleKey);
const skipReason = canRun
  ? false
  : "set SUPABASE_TEST_URL, SUPABASE_TEST_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY";

const PASSWORD = "Security-test-password-123!";

function firstRow(data) {
  return Array.isArray(data) ? data[0] ?? null : data;
}

function anonymousClient() {
  return createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function createSignedInUser(admin, suffix, label) {
  const email = `noticed-${label}-${suffix}@example.test`;
  const created = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  });
  assert.ifError(created.error);
  const client = anonymousClient();
  const signedIn = await client.auth.signInWithPassword({
    email,
    password: PASSWORD,
  });
  assert.ifError(signedIn.error);
  return { userId: created.data.user.id, client };
}

test(
  "same-household attribution spoofing is rejected at the table boundary",
  { skip: skipReason },
  async (t) => {
    const admin = createClient(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    let householdId = null;
    const users = [];

    t.after(async () => {
      if (householdId) {
        await admin.from("households").delete().eq("id", householdId).catch(() => {});
      }
      for (const userId of users) {
        await admin.auth.admin.deleteUser(userId).catch(() => {});
      }
    });

    const owner = await createSignedInUser(admin, suffix, "attr-a");
    users.push(owner.userId);
    const createdHousehold = await owner.client.rpc("create_household", {
      p_display_name: "Attribution",
      p_color: "#6366f1",
    });
    assert.ifError(createdHousehold.error);
    householdId = firstRow(createdHousehold.data).household_id;

    const partner = await createSignedInUser(admin, suffix, "attr-b");
    users.push(partner.userId);
    const invite = await owner.client.rpc("create_household_invitation", {
      p_household_id: householdId,
    });
    assert.ifError(invite.error);
    const joined = await partner.client.rpc("accept_household_invitation", {
      p_token: firstRow(invite.data).token,
      p_display_name: "Partner",
      p_color: "#ec4899",
    });
    assert.ifError(joined.error);

    // Forged noticing: the partner claims the OWNER said it.
    const forged = await partner.client.from("items").insert({
      household_id: householdId,
      text: "forged attribution probe",
      noticed_by: "Attribution",
      noticed_by_color: "#6366f1",
    });
    assert.ok(forged.error, "a forged noticed_by cannot be inserted directly");
    assert.match(String(forged.error.message ?? ""), /attribution|row-level security/i);

    // An honest direct insert carries the caller's own membership identity.
    const honest = await partner.client.from("items").insert({
      household_id: householdId,
      text: "honest direct insert probe",
      noticed_by: "Partner",
      noticed_by_color: "#ec4899",
    });
    assert.ifError(honest.error);
    const honestRow = firstRow(honest.data);

    // Rewriting who noticed what is blocked even on your own item.
    const rewrite = await partner.client
      .from("items")
      .update({ noticed_by: "Attribution" })
      .eq("id", honestRow.id)
      .select("id");
    assert.ok(rewrite.error, "attribution is immutable on update");
    assert.match(String(rewrite.error?.message ?? ""), /attribution/i);

    // Resolution metadata cannot be fabricated outside the RPC either.
    const fakeResolve = await partner.client
      .from("items")
      .update({
        resolved: true,
        resolved_by: "Attribution",
        resolved_by_user_id: owner.userId,
        resolved_at: new Date().toISOString(),
      })
      .eq("id", honestRow.id)
      .select("id");
    assert.ok(fakeResolve.error, "resolution state cannot be forged directly");

    // Cross-member edits stay impossible under the tightened update policy.
    const ownerItem = await owner.client.rpc("create_item", {
      p_household_id: householdId,
      p_text: "owner-authored probe",
    });
    assert.ifError(ownerItem.error);
    const crossEdit = await partner.client
      .from("items")
      .update({ text: "hijacked text" })
      .eq("id", firstRow(ownerItem.data).id)
      .select("id");
    assert.ifError(crossEdit.error);
    assert.deepEqual(crossEdit.data, [], "partners cannot edit another member's item text");
  },
);

test(
  "the RPC resolution path still works for both members after hardening",
  { skip: skipReason },
  async (t) => {
    const admin = createClient(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    let householdId = null;
    const users = [];

    t.after(async () => {
      if (householdId) {
        await admin.from("households").delete().eq("id", householdId).catch(() => {});
      }
      for (const userId of users) {
        await admin.auth.admin.deleteUser(userId).catch(() => {});
      }
    });

    const owner = await createSignedInUser(admin, suffix, "rpc-a");
    users.push(owner.userId);
    const createdHousehold = await owner.client.rpc("create_household", {
      p_display_name: "RpcPath",
      p_color: "#6366f1",
    });
    assert.ifError(createdHousehold.error);
    householdId = firstRow(createdHousehold.data).household_id;

    const partner = await createSignedInUser(admin, suffix, "rpc-b");
    users.push(partner.userId);
    const invite = await owner.client.rpc("create_household_invitation", {
      p_household_id: householdId,
    });
    assert.ifError(invite.error);
    const joined = await partner.client.rpc("accept_household_invitation", {
      p_token: firstRow(invite.data).token,
      p_display_name: "Partner",
      p_color: "#ec4899",
    });
    assert.ifError(joined.error);

    const created = await owner.client.rpc("create_item", {
      p_household_id: householdId,
      p_text: "resolve me",
    });
    assert.ifError(created.error);
    const itemId = firstRow(created.data).id;

    // A different member resolves through the RPC; attribution stays intact.
    const resolved = await partner.client.rpc("set_item_resolved", {
      p_item_id: itemId,
      p_resolved: true,
    });
    assert.ifError(resolved.error);
    const resolvedRow = firstRow(resolved.data);
    assert.equal(resolvedRow.resolved, true);
    assert.equal(resolvedRow.resolved_by, "Partner");
    assert.equal(resolvedRow.noticed_by, "RpcPath");

    // And reopens cleanly.
    const reopened = await partner.client.rpc("set_item_resolved", {
      p_item_id: itemId,
      p_resolved: false,
    });
    assert.ifError(reopened.error);
    assert.equal(firstRow(reopened.data).resolved, false);
  },
);

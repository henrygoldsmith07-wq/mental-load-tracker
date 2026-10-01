-- Optional, low-friction attribution: who actually did a thing, in the
-- household's own words. Recorded relative to whoever marked the item done
-- ("me" is that person), so the client never needs the partner's account id.
--
-- NULL means "not said". That is the default, and the product is fully usable
-- without ever setting it: the field exists so that a person-level claim about
-- who is carrying work can be backed by something the household actually
-- stated, rather than by who happened to click.
--
-- The CHECK admits only the four offered answers, so the column cannot drift
-- into free text and can never become an assignment, a note or a due date.
ALTER TABLE items ADD COLUMN resolution_scope TEXT
  CHECK (resolution_scope IS NULL OR resolution_scope IN ('me', 'partner', 'together', 'unsure'));

-- Support lookups for the honesty gate, which counts attributed captures per
-- person without scanning the whole history.
CREATE INDEX IF NOT EXISTS items_resolution_scope_idx
  ON items(resolution_scope) WHERE resolution_scope IS NOT NULL;

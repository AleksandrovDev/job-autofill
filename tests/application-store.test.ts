import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ApplicationStore } from "../src/application-store.ts";

test("stores application form data locally and tracks status changes", () => {
  const directory = mkdtempSync(join(tmpdir(), "job-autofill-store-test-"));
  const store = new ApplicationStore(join(directory, "applications.sqlite"));

  try {
    const saved = store.create({
      company: "Example Corp",
      role: "Frontend Engineer",
      url: "https://example.com/jobs/123",
      status: "draft",
      formFields: [
        {
          label: "Email",
          name: "email",
          type: "email",
          value: "candidate@example.com"
        }
      ]
    });

    assert.equal(saved.status, "draft");
    assert.equal(saved.appliedAt, undefined);
    assert.equal(store.get(saved.id).formFields[0]?.value, "candidate@example.com");
    assert.equal(store.list({ company: "example", limit: 10 })[0]?.formFieldCount, 1);
    assert.equal(store.list({ status: "applied", limit: 10 }).length, 0);

    const updated = store.update(saved.id, {
      status: "applied",
      nextFollowUpAt: "2026-12-20",
      notes: "Submitted manually."
    });
    assert.equal(updated.status, "applied");
    assert.ok(updated.appliedAt);
    assert.equal(updated.nextFollowUpAt, "2026-12-20");
    assert.equal(updated.notes, "Submitted manually.");
    assert.equal(store.list({ status: "applied", limit: 10 }).length, 1);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

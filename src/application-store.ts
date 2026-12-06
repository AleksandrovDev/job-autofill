import { chmodSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const applicationStatuses = [
  "draft",
  "applied",
  "screening",
  "interview",
  "offer",
  "accepted",
  "rejected",
  "withdrawn"
] as const;

export type ApplicationStatus = (typeof applicationStatuses)[number];
export type SavedFieldValue = string | string[] | boolean;

export type SavedFormField = {
  label: string;
  name: string;
  type: string;
  value: SavedFieldValue;
};

export type ApplicationRecord = {
  id: number;
  company: string;
  role: string;
  url?: string;
  status: ApplicationStatus;
  appliedAt?: string;
  nextFollowUpAt?: string;
  notes?: string;
  jobDescription?: string;
  formFields: SavedFormField[];
  createdAt: string;
  updatedAt: string;
};

export type ApplicationSummary = Omit<ApplicationRecord, "formFields" | "jobDescription"> & {
  formFieldCount: number;
};

type ApplicationRow = {
  id: number;
  company: string;
  role: string;
  url: string | null;
  status: ApplicationStatus;
  applied_at: string | null;
  next_follow_up_at: string | null;
  notes: string | null;
  job_description: string | null;
  form_fields: string;
  created_at: string;
  updated_at: string;
};

function optional(value: string | null): string | undefined {
  return value ?? undefined;
}

function parseFormFields(serialized: string): SavedFormField[] {
  const parsed: unknown = JSON.parse(serialized);
  if (!Array.isArray(parsed)) {
    throw new Error("Stored application form data is invalid.");
  }
  return parsed as SavedFormField[];
}

function toRecord(row: ApplicationRow): ApplicationRecord {
  return {
    id: row.id,
    company: row.company,
    role: row.role,
    url: optional(row.url),
    status: row.status,
    appliedAt: optional(row.applied_at),
    nextFollowUpAt: optional(row.next_follow_up_at),
    notes: optional(row.notes),
    jobDescription: optional(row.job_description),
    formFields: parseFormFields(row.form_fields),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export class ApplicationStore {
  private readonly database: DatabaseSync;
  private closed = false;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.database = new DatabaseSync(path);
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS applications (
        id INTEGER PRIMARY KEY,
        company TEXT NOT NULL,
        role TEXT NOT NULL,
        url TEXT,
        status TEXT NOT NULL CHECK (
          status IN ('draft', 'applied', 'screening', 'interview', 'offer', 'accepted', 'rejected', 'withdrawn')
        ),
        applied_at TEXT,
        next_follow_up_at TEXT,
        notes TEXT,
        job_description TEXT,
        form_fields TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    chmodSync(path, 0o600);
  }

  close(): void {
    if (this.closed) return;
    this.database.close();
    this.closed = true;
  }

  create(input: {
    company: string;
    role: string;
    url?: string;
    status: ApplicationStatus;
    appliedAt?: string;
    notes?: string;
    jobDescription?: string;
    formFields: SavedFormField[];
  }): ApplicationRecord {
    const now = new Date().toISOString();
    const appliedAt =
      input.appliedAt ??
      (input.status !== "draft" && input.status !== "withdrawn" ? now.slice(0, 10) : null);
    const result = this.database
      .prepare(`
        INSERT INTO applications (
          company, role, url, status, applied_at, notes, job_description, form_fields, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.company,
        input.role,
        input.url ?? null,
        input.status,
        appliedAt,
        input.notes ?? null,
        input.jobDescription ?? null,
        JSON.stringify(input.formFields),
        now,
        now
      );
    return this.get(Number(result.lastInsertRowid));
  }

  get(id: number): ApplicationRecord {
    const row = this.database
      .prepare("SELECT * FROM applications WHERE id = ?")
      .get(id) as ApplicationRow | undefined;
    if (!row) throw new Error(`Application ${id} was not found.`);
    return toRecord(row);
  }

  list(filters: {
    status?: ApplicationStatus;
    company?: string;
    limit: number;
  }): ApplicationSummary[] {
    const conditions: string[] = [];
    const values: Array<string | number> = [];
    if (filters.status) {
      conditions.push("status = ?");
      values.push(filters.status);
    }
    if (filters.company) {
      conditions.push("instr(lower(company), lower(?)) > 0");
      values.push(filters.company);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const rows = this.database
      .prepare(`
        SELECT id, company, role, url, status, applied_at, next_follow_up_at, notes,
               created_at, updated_at, json_array_length(form_fields) AS form_field_count
        FROM applications
        ${where}
        ORDER BY updated_at DESC
        LIMIT ?
      `)
      .all(...values, filters.limit) as Array<{
      id: number;
      company: string;
      role: string;
      url: string | null;
      status: ApplicationStatus;
      applied_at: string | null;
      next_follow_up_at: string | null;
      notes: string | null;
      created_at: string;
      updated_at: string;
      form_field_count: number;
    }>;
    return rows.map((row) => ({
      id: row.id,
      company: row.company,
      role: row.role,
      url: optional(row.url),
      status: row.status,
      appliedAt: optional(row.applied_at),
      nextFollowUpAt: optional(row.next_follow_up_at),
      notes: optional(row.notes),
      formFieldCount: row.form_field_count,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  }

  update(
    id: number,
    changes: {
      status?: ApplicationStatus;
      appliedAt?: string;
      nextFollowUpAt?: string | null;
      notes?: string | null;
    }
  ): ApplicationRecord {
    const existing = this.get(id);
    const status = changes.status ?? existing.status;
    let appliedAt = changes.appliedAt ?? existing.appliedAt;
    if (!appliedAt && status !== "draft" && status !== "withdrawn") {
      appliedAt = new Date().toISOString().slice(0, 10);
    }
    const nextFollowUpAt =
      changes.nextFollowUpAt === undefined
        ? existing.nextFollowUpAt ?? null
        : changes.nextFollowUpAt;
    const notes = changes.notes === undefined ? existing.notes ?? null : changes.notes;

    this.database
      .prepare(`
        UPDATE applications
        SET status = ?, applied_at = ?, next_follow_up_at = ?, notes = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(status, appliedAt ?? null, nextFollowUpAt, notes, new Date().toISOString(), id);
    return this.get(id);
  }
}

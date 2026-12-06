# Job application autofill and tracker

A local Playwright and MCP assistant for job applications. It can inspect forms, fill profile details, provide resume and job-description context for tailored answers, and save reviewed application forms to a local tracker. You review and submit every application yourself; the tool never submits forms.

## Setup

```sh
npm install
npx playwright install chromium
cp profile.example.json profile.json
```

Edit `profile.json` with your details. It is ignored by Git so personal information is not included in commits. Use an absolute path for `resume`, or a path relative to `profile.json`.

## Project structure

- `src/index.ts` handles CLI arguments, profile loading, and browser lifecycle.
- `src/profile.ts` defines and validates profile data and matches profile values to fields.
- `src/application.ts` handles Apply navigation, form filling, dropdowns, and resume upload.
- `src/application-store.ts` stores application records in a local SQLite database.
- `src/mcp.ts` exposes browser and form tools to Claude Desktop over MCP.

## Run

```sh
npm start -- "https://example.com/jobs/apply"
```

The browser opens visibly and waits. Navigate to the application page or sign in, then press Enter in the terminal to start autofill. If the current page has no matching application fields, the assistant clicks a clearly labeled Apply action (never a submit button) before looking for fields. Review every field and submit the application yourself. Press Enter again in the terminal to close the browser.

To use a profile stored elsewhere, set `PROFILE_PATH`:

```sh
PROFILE_PATH="/path/to/profile.json" npm start -- "https://example.com/jobs/apply"
```

## Use Claude Desktop

The MCP server launches a visible browser. Set `APPLICATION_URL` to open an initial page, or omit it and navigate from a blank tab. Claude Desktop can inspect the form, open an Apply page, fill matching profile fields, prepare tailored answers from your resume and the job description, and track application progress. It never submits the application.

Add this entry to `~/Library/Application Support/Claude/claude_desktop_config.json`, merging it into any existing `mcpServers` object. Use the absolute Node path from `command -v node`:

```json
{
  "mcpServers": {
    "job-autofill": {
      "command": "/opt/homebrew/bin/node",
      "args": ["/Users/mac/Projects/job-autofill/src/mcp.ts"],
      "env": {
        "PROFILE_PATH": "/Users/mac/Projects/job-autofill/profile.json",
        "APPLICATION_URL": "https://example.com/jobs/apply"
      }
    }
  }
}
```

Restart Claude Desktop after saving the config. Ask Claude to use `get_application_context` to retrieve visible fields, the page's job description, and resume-derived career context. It marks blank fields with `needsValue`; the extracted resume context starts at the experience section, excluding the contact header. If the role description is not on the page, Claude can pass it as `positionDescription`.

Claude can then draft factual answers from that context and use `fill_fields` with the returned field IDs. It should leave unknown details blank and never submit. `fill_fields` only fills text/date/select fields and does not upload files; it preserves existing values unless you explicitly pass `overwrite: true`. Use `autofill_profile` for deterministic profile matching and resume upload. Claude Desktop sends returned tool context to Anthropic, including the career section and job description, so review what you ask it to generate or fill.

The matcher uses visible labels, accessible names, placeholders, field names, IDs, and autocomplete attributes. It supports address line 1/2, city, country dropdowns, postal codes, availability dates, and desired pay. Set dates in `YYYY-MM-DD` format for date controls; choose a desired-pay value compatible with the application field. Existing field values are left unchanged. Hidden resume file inputs are supported. Add site-specific answers under `answers` in `profile.json`; a question is filled only when its key matches the field text. Review all values before submitting, especially custom questions and file uploads.

## Track applications

The MCP server includes a local application tracker. After reviewing a completed form, ask Claude to call `save_application` **before leaving the page**. It records the company, role, URL, job description, and visible non-password form values in `data/applications.sqlite`. Passwords and file contents are never stored; uploaded file names are recorded. The tool defaults to `draft` and never submits the form.

After you submit manually, ask Claude to call `update_application` with the saved ID and `status: "applied"`. You can later update status (`screening`, `interview`, `offer`, `accepted`, `rejected`, or `withdrawn`), follow-up date, and notes. Use `list_applications` to review progress and `get_application` to view a record; saved form values are omitted unless `includeFormFields: true` is explicitly requested.

The database is local and Git-ignored. Form values can contain personal information, so protect the database file and only request stored answers when needed. Set `APPLICATIONS_DB_PATH` in the MCP server environment to use a different database path.

To inspect saved records from the project directory, open the SQLite database:

```sh
sqlite3 data/applications.sqlite
```

Then run:

```sql
.headers on
.mode column
SELECT id, company, role, status, applied_at, next_follow_up_at, notes
FROM applications
ORDER BY updated_at DESC;
```

View a saved form's values by its ID when needed:

```sql
SELECT form_fields FROM applications WHERE id = 1;
```

# Job application autofill

A local Playwright assistant that fills common application fields from your profile and leaves the browser open for you to review. It does not click submit.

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

## Run

```sh
npm start -- "https://example.com/jobs/apply"
```

The browser opens visibly and waits. Navigate to the application page or sign in, then press Enter in the terminal to start autofill. If the current page has no matching application fields, the assistant clicks a clearly labeled Apply action (never a submit button) before looking for fields. Review every field and submit the application yourself. Press Enter again in the terminal to close the browser.

To use a profile stored elsewhere, set `PROFILE_PATH`:

```sh
PROFILE_PATH="/path/to/profile.json" npm start -- "https://example.com/jobs/apply"
```

The matcher uses visible labels, accessible names, placeholders, field names, IDs, and autocomplete attributes. It supports address line 1/2, city, country dropdowns, postal codes, availability dates, and desired pay. Set dates in `YYYY-MM-DD` format for date controls; choose a desired-pay value compatible with the application field. Existing field values are left unchanged. Hidden resume file inputs are supported. Add site-specific answers under `answers` in `profile.json`; a question is filled only when its key matches the field text. Review all values before submitting, especially custom questions and file uploads.

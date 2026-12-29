# blackboard2openrouter

Generate OpenRouter API keys for students from Blackboard CSV exports.

This tool processes a Blackboard grade export CSV and creates OpenRouter
API keys for each student, using their username and student ID.

## Installation

```bash
npm install -g blackboard2openrouter
```

Or run directly with `npx`:

```bash
npx blackboard2openrouter@latest [options] <csv-file>
```

## Prerequisites

You need an **OpenRouter.ai Management API Key**. Get one from your
[OpenRouter.ai account dashboard](https://openrouter.ai/settings/management-keys).

Set your management key as an environment variable:

```bash
export OPENROUTER_MANAGEMENT_KEY=your_management_key_here
```

Or pass it via the `--management-key` option.

## Usage

```bash
blackboard2openrouter [options] <csv-file>
```

### Required Options

- `-l, --limit <amount>` - Spending limit in **US dollars** (e.g., `15`)
- `-c, --course <code>` - Course code without spaces (e.g., `CCP555`)
- `-s, --section <section>` - Section without spaces (e.g., `NAA`, `NBB`)
- `-t, --term <term>` - Term without spaces (e.g., `fall`, `winter`, `summer`, `fall2025`)

### Optional

- `-d, --date <date>` - Issue date in `YYYY-MM-DD` format (default: today)
- `-e, --email-domain <domain>` - Email domain to use when creating email addresses (default: `myseneca.ca`)
- `-w, --workspace-prefix <prefix>` - The prefix to use when finding/creating workspaces (default: `Seneca-Acad-`)
- `-o, --output <file>` - Output CSV filename (default: auto-generated)
- `--professor <email>` - Ensure a professor has a `role:professor` key for the current section (repeatable)
- `--remove-dropped` - Delete keys for students missing from the CSV without prompting
- `--keep-dropped` - Keep keys for students missing from the CSV without prompting
- `--management-key <key>` - OpenRouter management API key (or use `OPENROUTER_MANAGEMENT_KEY` env var)

### Validation Rules

The tool validates all options before processing:

- **limit**: Must be a positive number greater than 0
- **course, section, term**: Must be non-empty strings without spaces
- **email-domain**: Must be a valid domain without `@` symbol (e.g., `myseneca.ca`, not `@myseneca.ca`)
- **date**: Must be in `YYYY-MM-DD` format if provided

## Examples

The following examples assume that you have already exported your course
grade book in CSV format from Blackboard, producing a file with a name like:

`gc_CCP555NAA.02834.2257_fullgc_2025-10-08-18-35-41.csv`

### Basic Usage

```bash
# Export course CSV from Blackboard, then:
blackboard2openrouter \
  --limit 15 \
  --course CCP555 \
  --section NAA \
  --term fall2025 \
  gc_CCP555NAA.02834.2257_fullgc_2025-10-08-18-35-41.csv
```

### Custom Output Filename

```bash
blackboard2openrouter \
  --limit 20 \
  --course DPS909 \
  --section NBB \
  --term winter2025 \
  --output dps909-keys.csv \
  gc_DPS909NBB.02834.2257_fullgc_2025-10-08-18-35-41.csv
```

### Specify Date

```bash
blackboard2openrouter \
  --limit 15 \
  --course CCP555 \
  --section NAA \
  --term fall2025 \
  --date 2025-09-01 \
  gc_CCP555NAA.02834.2257_fullgc_2025-09-01.csv
```

### Custom Email Domain

```bash
blackboard2openrouter \
  --limit 15 \
  --course CCP555 \
  --section NAA \
  --term fall2025 \
  --email-domain example.edu \
  gc_CCP555NAA.02834.2257_fullgc_2025-09-01.csv
```

## Input Format

The tool expects a Blackboard CSV export with at least these columns:

- `Username` - Student's username (required)
- `Student ID` - Student's ID number (required)

Other columns (grades, names, etc.) are ignored.

## Output Format

The tool generates a CSV file compatible with [openrouter-key-manager](https://www.npmjs.com/package/openrouter-key-manager) bulk operations.

The first three columns (`name`, `key`, `hash`) match the standard format, with additional student information columns at the end:

- `name` - Key name (email + date)
- `key` - The actual API key (distribute to students)
- `hash` - Key hash for management operations
- `username` - Student's username
- `studentId` - Student's ID
- `email` - Generated email address

**Default Filename:** `{course}-{section}-{term}-{date}.csv`

**Note:** The extra columns at the end are ignored by `openrouter-key-manager` bulk operations, making this file compatible with both tools.

## Reconciling Rosters

You can re-run the tool with an updated Blackboard roster export at any time
(for example at day 10 of the course). Existing keys are matched by username or
email to students in the same `section` and `term` within the course workspace:

- **Existing students** are skipped; their keys are not recreated. Their keys
  may have been issued on an earlier date and still match.
- **New students** get new API keys, and only these new keys are written to the
  output CSV.
- **Dropped students** (existing keys in this section/term whose student is not
  in the latest CSV) are listed with their key name, email, hash, and disabled
  state. If running interactively, you are asked whether to delete those keys.
  Use `--remove-dropped` or `--keep-dropped` to skip the prompt in scripts.
- Keys belonging to other sections or terms in the same course workspace are not
  touched.

```bash
# Day 1: create keys for everyone
blackboard2openrouter \
  --limit 15 --course CCP555 --section NAA --term fall2025 \
  day1.csv

# Day 10: create keys only for new students; prompt to remove dropped keys
blackboard2openrouter \
  --limit 15 --course CCP555 --section NAA --term fall2025 \
  day10.csv
```

If no new students were added, no output CSV is written.

### Adding Professors

Professor keys are tagged with `section:<section>`, `term:<term>`, and
`role:professor`. They are not part of the student CSV roster and are never
considered dropped students during reconciliation. Pass `--professor <email>`
(repeatable) to create a key for one or more professors in the current section:

```bash
blackboard2openrouter \
  --limit 50 --course CCP555 --section NAA --term fall2025 \
  --professor prof@seneca.ca \
  --professor coordinator@seneca.ca \
  day10.csv
```

Existing professor keys for the same section/term are skipped, and newly
created professor keys are included in the output CSV alongside any new student
keys (with the email local part as `username` and an empty `studentId`). To add
a professor to another section, run the command for that section's CSV and pass
its email with `--professor`.

## Key Naming and Tags

Keys are automatically named using this format:

```text
{email} {date}
```

Course metadata is scoped by the workspace (`{workspace-prefix}{course}`, e.g.
`Seneca-Acad-CCP555`), which is created automatically if needed. The remaining
metadata is stored as first-class OpenRouter API key tags:

```text
section:{section}
term:{term}
role:student
```

Professor keys use the same tags with `role:professor`. This also lets
[openrouter-key-manager](https://www.npmjs.com/package/openrouter-key-manager)
analytics and reports use the `section` and `role` identity fields directly.

## Managing Keys

The output CSV is fully compatible with [openrouter-key-manager](https://www.npmjs.com/package/openrouter-key-manager) bulk operations:

```bash
# List all keys for a course
openrouter-key-manager --workspace Seneca-Acad-CCP555 list

# Filter keys by course metadata tags
openrouter-key-manager --workspace Seneca-Acad-CCP555 list \
  --key-tag term:fall2025 --key-tag section:NAA

# Generate usage report for fall2025 in CCP555
openrouter-key-manager --workspace Seneca-Acad-CCP555 report \
  --key-tag term:fall2025

# Increase limits mid-semester using the CSV file
openrouter-key-manager bulk-set-limit \
  --limit 25 \
  CCP555-NAA-fall2025-2025-09-01.csv -y

# Increase limits for all fall2025 students using tags
openrouter-key-manager set-limit \
  --key-tag term:fall2025 --key-tag role:student --limit 25 -y

# Disable a student's key
openrouter-key-manager disable --pattern "studentname@myseneca.ca*" -y

# Rotate all keys at semester end
openrouter-key-manager bulk-rotate CCP555-NAA-fall2025-2025-09-01.csv -y

# Delete all keys using the CSV file
openrouter-key-manager bulk-delete CCP555-NAA-fall2025-2025-09-01.csv -y
```

Workspace budgets and guardrail policies can be managed separately with
`openrouter-key-manager workspaces budgets ...` and
`openrouter-key-manager guardrail-policies ...`.

## Complete Workflow

### 1. Export from Blackboard

In Blackboard:

1. Go to your course
2. Navigate to Grade Center
3. Click "Work Offline" → "Download"
4. Select "Full Grade Center"
5. Choose "Comma Delimited" format
6. Download the CSV file

### 2. Generate API Keys

```bash
blackboard2openrouter \
  --limit 15 \
  --course CCP555 \
  --section NAA \
  --term fall2025 \
  gc_CCP555NAA.02834.2257_fullgc_2025-09-01.csv
```

## Related Tools

- [openrouter-key-manager](https://www.npmjs.com/package/openrouter-key-manager) - Manage OpenRouter API keys
- [OpenRouter.ai](https://openrouter.ai/) - Unified API for LLMs

## License

BSD-2-Clause

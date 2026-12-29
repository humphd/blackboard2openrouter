#!/usr/bin/env node

import { Command } from "commander";
import { createInterface } from "node:readline/promises";
import { reconcileBlackboardCsv, type DroppedKeyRecord } from "../src/index.js";

import packageJson from "../package.json" with { type: "json" };
import { ValidationError } from "../src/validation.js";
const { version } = packageJson;

function collectOption(value: string, previous: string[]): string[] {
  return [...previous, value.trim()];
}

async function confirmRemoveDropped(
  keys: DroppedKeyRecord[],
): Promise<boolean> {
  if (!process.stdin.isTTY) {
    console.error(
      "No TTY available to prompt; keeping dropped keys. Use --remove-dropped to delete them.",
    );
    return false;
  }

  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await rl.question(
      `Delete these ${keys.length} key(s)? [y/N] `,
    );
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

const program = new Command();

program
  .name("blackboard2openrouter")
  .description("Generate OpenRouter API keys from Blackboard CSV exports")
  .version(version);

program
  .argument("<csv-file>", "Blackboard CSV export file")
  .requiredOption(
    "-l, --limit <amount>",
    "Spending limit in US dollars",
    parseFloat,
  )
  .requiredOption("-c, --course <code>", "Course code (e.g., CCP555)")
  .requiredOption("-s, --section <section>", "Section (e.g., NSA)")
  .requiredOption("-t, --term <term>", "Term (e.g., fall)")
  .option(
    "-d, --date <date>",
    "Issue date in YYYY-MM-DD format (default: today)",
  )
  .option(
    "-e, --email-domain <domain>",
    "Email domain to use when creating email addresses (default: myseneca.ca)",
  )
  .option(
    "-w, --workspace-prefix <prefix>",
    "The prefix to add to the course code when choosing the workspace (default: Seneca-Acad-)",
  )
  .option("-o, --output <file>", "Output CSV filename")
  .option(
    "--professor <email>",
    "Ensure this professor has a role:professor key for the current section (repeatable)",
    collectOption,
    [],
  )
  .option(
    "--remove-dropped",
    "Delete keys for students missing from the CSV without prompting",
  )
  .option(
    "--keep-dropped",
    "Keep keys for students missing from the CSV without prompting",
  )
  .option(
    "--management-key <key>",
    "OpenRouter management API key " +
      "(or set OPENROUTER_MANAGEMENT_KEY env var)",
  )
  .action(async (csvFile, options) => {
    try {
      if (options.removeDropped && options.keepDropped) {
        throw new ValidationError(
          "Cannot specify both --remove-dropped and --keep-dropped",
        );
      }

      await reconcileBlackboardCsv(csvFile, {
        managementKey: options.managementKey,
        limit: options.limit,
        courseCode: options.course,
        section: options.section,
        term: options.term,
        date: options.date,
        output: options.output,
        emailDomain: options.emailDomain,
        workspacePrefix: options.workspacePrefix,
        professors: options.professor,
        removeDropped: options.removeDropped
          ? true
          : options.keepDropped
            ? false
            : undefined,
        onDroppedKeys:
          options.removeDropped || options.keepDropped
            ? undefined
            : confirmRemoveDropped,
      });
    } catch (error: any) {
      if (error instanceof ValidationError) {
        console.error("Validation Error:");
        console.error(error.message);
      } else {
        console.error("Error:", error.message);
      }
      process.exit(1);
    }
  });

program.parse();

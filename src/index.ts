import {
  create,
  createWorkspace,
  getManagementKey,
  list,
  OpenRouterClient,
  resolveWorkspace,
  type KeySnapshot,
} from "openrouter-key-manager";
import { writeFileSync } from "node:fs";
import { parseBlackboardCsv } from "./parser.js";
import type {
  BlackboardStudent,
  DroppedKeyRecord,
  ExistingKeyRecord,
  ExistingStudentRecord,
  KeyRecord,
  ProcessOptions,
  ReconcileOptions,
  ReconcileResult,
} from "./types.js";
import { validateOptions, validateBlackboardCsv } from "./validation.js";

const DEFAULT_EMAIL_DOMAIN = "myseneca.ca";
const DEFAULT_WORKSPACE_PREFIX = "Seneca-Acad-";

async function resolveWorkspaceId(
  managementKey: string,
  workspacePrefix: string,
  courseCode: string,
): Promise<{ workspaceId: string; workspaceName: string } | null> {
  const workspaceName = `${workspacePrefix}${courseCode}`;
  const workspaceSlug = courseCode;

  // Make sure the workspace exists, otherwise create it
  try {
    const workspace = await resolveWorkspace(managementKey, workspaceName);
    if (!workspace) {
      throw new Error(`Could not find workspace "${workspaceName}"`);
    }

    return { workspaceId: workspace.id, workspaceName: workspace.name };
    // oxlint-disable-next-line no-unused-vars
  } catch (_) {
    try {
      // Try to create it
      const workspace = await createWorkspace({
        managementKey,
        name: workspaceName,
        slug: workspaceSlug,
      });
      return { workspaceId: workspace.id, workspaceName: workspace.name };
      // oxlint-disable-next-line no-unused-vars
    } catch (_) {
      console.error(`Unable to find or create workspace "${workspaceName}"`);
      return null;
    }
  }
}

function normalize(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/**
 * Only reconcile keys for the current section and term, so other offerings
 * sharing the course workspace are left untouched.
 */
function keyMatchesOffering(
  key: KeySnapshot,
  section: string,
  term: string,
): boolean {
  const sectionLower = normalize(section);
  const termLower = normalize(term);
  const keyTags = key.keyTags ?? [];
  const sectionTag = keyTags.find((tag) => normalize(tag.key) === "section");
  const termTag = keyTags.find((tag) => normalize(tag.key) === "term");

  return Boolean(
    sectionTag &&
    termTag &&
    normalize(sectionTag.value) === sectionLower &&
    normalize(termTag.value) === termLower,
  );
}

function keyRole(key: KeySnapshot): string {
  const roleTag = (key.keyTags ?? []).find(
    (tag) => normalize(tag.key) === "role",
  );
  return normalize(roleTag?.value);
}

function buildKeyTags(
  section: string,
  term: string,
  role: "student" | "professor",
): Array<{ key: string; value: string }> {
  return [
    { key: "section", value: section },
    { key: "term", value: term },
    { key: "role", value: role },
  ];
}

function keyIdentity(key: KeySnapshot): {
  email: string | null;
  username: string | null;
} {
  const email = normalize(key.email);
  if (email.includes("@")) {
    return { email, username: email.split("@")[0] };
  }

  const firstToken = normalize(key.name.split(/\s+/)[0]);
  const atIndex = firstToken.indexOf("@");
  if (atIndex > 0) {
    return {
      email: firstToken,
      username: firstToken.slice(0, atIndex),
    };
  }

  return {
    email: null,
    username: firstToken || null,
  };
}

function toExistingKeyRecord(key: KeySnapshot): ExistingKeyRecord {
  const { email, username } = keyIdentity(key);
  return {
    name: key.name,
    hash: key.hash,
    email,
    username,
    disabled: key.disabled,
  };
}

function dedupeKeys(keys: ExistingKeyRecord[]): ExistingKeyRecord[] {
  const byHash = new Map<string, ExistingKeyRecord>();
  for (const key of keys) {
    byHash.set(key.hash, key);
  }
  return [...byHash.values()];
}

function addExistingKey(
  map: Map<string, ExistingKeyRecord[]>,
  identity: string | null,
  key: ExistingKeyRecord,
): void {
  if (!identity) {
    return;
  }
  const existing = map.get(identity) ?? [];
  existing.push(key);
  map.set(identity, existing);
}

/**
 * Reconcile a Blackboard CSV roster with existing OpenRouter keys in the
 * course workspace: skip existing students, create keys for new students, and
 * offer to remove keys for students missing from the roster.
 */
export async function reconcileBlackboardCsv(
  csvPath: string,
  options: ReconcileOptions,
): Promise<ReconcileResult> {
  validateOptions(options);
  validateBlackboardCsv(csvPath);
  const managementKey = getManagementKey(options.managementKey);

  const students = parseBlackboardCsv(
    csvPath,
    options.emailDomain || DEFAULT_EMAIL_DOMAIN,
  );
  if (students.length === 0) {
    throw new Error("No students found in CSV file");
  }
  console.error(`Found ${students.length} students in ${csvPath}`);

  // Build the workspace for the course
  const workspacePrefix = options.workspacePrefix ?? DEFAULT_WORKSPACE_PREFIX;
  const workspace = await resolveWorkspaceId(
    managementKey,
    workspacePrefix,
    options.courseCode,
  );
  if (!workspace) {
    process.exit(1);
  }

  console.error(
    `Checking existing keys for section "${options.section}" and term "${options.term}" in workspace "${workspace.workspaceName}"`,
  );

  const allWorkspaceKeys = await list({
    managementKey,
    workspace: workspace.workspaceId,
    includeDisabled: true,
    includeExpired: true,
  });
  const offeringKeys = allWorkspaceKeys.filter((key) =>
    keyMatchesOffering(key, options.section, options.term),
  );
  const studentOfferingKeys = offeringKeys.filter(
    (key) => keyRole(key) === "student",
  );
  const professorOfferingKeys = offeringKeys.filter(
    (key) => keyRole(key) === "professor",
  );

  const keysByUsername = new Map<string, ExistingKeyRecord[]>();
  const keysByEmail = new Map<string, ExistingKeyRecord[]>();
  const recognizedKeys: ExistingKeyRecord[] = [];

  for (const key of studentOfferingKeys) {
    const record = toExistingKeyRecord(key);
    if (!record.username && !record.email) {
      console.error(
        `Ignoring key with unrecognized student identity: "${key.name}"`,
      );
      continue;
    }
    recognizedKeys.push(record);
    addExistingKey(keysByUsername, record.username, record);
    addExistingKey(keysByEmail, record.email, record);
  }

  const existingProfessorKeysByEmail = new Map<string, ExistingKeyRecord[]>();
  for (const key of professorOfferingKeys) {
    const record = toExistingKeyRecord(key);
    if (!record.email) {
      console.error(
        `Ignoring professor key with unrecognized email: "${key.name}"`,
      );
      continue;
    }
    addExistingKey(existingProfessorKeysByEmail, record.email, record);
  }

  const professors = new Map<string, string>();
  for (const professor of options.professors ?? []) {
    const trimmed = professor.trim();
    const key = normalize(trimmed);
    if (key && !professors.has(key)) {
      professors.set(key, trimmed);
    }
  }

  const rosterUsernames = new Set(
    students.map((student) => normalize(student.username)),
  );
  const rosterEmails = new Set(
    students.map((student) => normalize(student.email)),
  );

  const existing: ExistingStudentRecord[] = [];
  const newStudents: BlackboardStudent[] = [];
  const matchedKeyHashes = new Set<string>();

  for (const student of students) {
    const username = normalize(student.username);
    const email = normalize(student.email);
    const matchedKeys = dedupeKeys([
      ...(keysByUsername.get(username) ?? []),
      ...(keysByEmail.get(email) ?? []),
    ]);

    if (matchedKeys.length > 0) {
      for (const key of matchedKeys) {
        matchedKeyHashes.add(key.hash);
      }
      if (matchedKeys.length > 1) {
        console.error(
          `Warning: ${student.username} has ${matchedKeys.length} existing keys; keeping all of them.`,
        );
      }
      existing.push({
        username: student.username,
        studentId: student.studentId,
        email: student.email,
        keys: matchedKeys,
      });
    } else {
      newStudents.push(student);
    }
  }

  const dropped: DroppedKeyRecord[] = recognizedKeys.filter((key) => {
    if (matchedKeyHashes.has(key.hash)) {
      return false;
    }
    const usernameMatches = key.username
      ? rosterUsernames.has(key.username)
      : false;
    const emailMatches = key.email ? rosterEmails.has(key.email) : false;
    return !usernameMatches && !emailMatches;
  });

  const newProfessors: string[] = [];
  let existingProfessorCount = 0;
  for (const [normalizedEmail, email] of professors) {
    const existingKeys = existingProfessorKeysByEmail.get(normalizedEmail);
    if (existingKeys && existingKeys.length > 0) {
      existingProfessorCount++;
      console.error(
        `Professor ${email} already has a key for this section/term; skipping.`,
      );
    } else {
      newProfessors.push(email);
    }
  }

  console.error(
    `Existing students: ${existing.length}, new students: ${newStudents.length}, dropped keys: ${dropped.length}` +
      (professors.size > 0
        ? `, existing professors: ${existingProfessorCount}, new professors: ${newProfessors.length}`
        : ""),
  );

  let shouldRemoveDropped = options.removeDropped ?? false;
  if (dropped.length > 0) {
    console.error(
      `\nFound ${dropped.length} key(s) for students not in this CSV export:`,
    );
    for (const key of dropped) {
      const identity = key.email ?? key.username ?? "(unknown)";
      const details = [
        `hash: ${key.hash}`,
        ...(key.disabled ? ["disabled"] : []),
      ].join(", ");
      console.error(`  - ${identity}: "${key.name}" (${details})`);
    }

    if (options.removeDropped === undefined) {
      if (options.onDroppedKeys) {
        shouldRemoveDropped = Boolean(await options.onDroppedKeys(dropped));
      } else {
        console.error(
          "Keeping dropped keys (pass removeDropped or onDroppedKeys to delete them).",
        );
      }
    }
  }

  const removed: DroppedKeyRecord[] = [];
  const removeErrors: Array<{ key: DroppedKeyRecord; error: string }> = [];

  if (shouldRemoveDropped && dropped.length > 0) {
    const client = new OpenRouterClient(managementKey, {
      workspace: {
        id: workspace.workspaceId,
        name: workspace.workspaceName,
        slug: options.courseCode,
      },
    });

    for (const key of dropped) {
      try {
        await client.deleteKeyByHash(key.hash);
        removed.push(key);
        console.error(
          `Deleted key for ${key.email ?? key.username}: "${key.name}"`,
        );
      } catch (error: any) {
        const message = error instanceof Error ? error.message : String(error);
        removeErrors.push({ key, error: message });
        console.error(`Failed to delete key "${key.name}": ${message}`);
      }
    }
  }

  // Course is scoped by the workspace; the remaining metadata becomes key tags
  const studentKeyTags = buildKeyTags(options.section, options.term, "student");
  const professorKeyTags = buildKeyTags(
    options.section,
    options.term,
    "professor",
  );

  if (newStudents.length > 0 || newProfessors.length > 0) {
    console.error(
      `Creating API keys with $${options.limit} USD limit in workspace "${workspace.workspaceName}"`,
    );
    if (newStudents.length > 0) {
      console.error(
        `Student tags: ${studentKeyTags.map((tag) => `${tag.key}:${tag.value}`).join(", ")}`,
      );
    }
    if (newProfessors.length > 0) {
      console.error(
        `Professor tags: ${professorKeyTags.map((tag) => `${tag.key}:${tag.value}`).join(", ")}`,
      );
    }
  }

  // Create keys only for new students and professors
  const keyRecords: KeyRecord[] = [];

  for (let i = 0; i < newStudents.length; i++) {
    const student = newStudents[i];

    try {
      console.error(
        `Creating key ${i + 1}/${newStudents.length} for ${student.username}...`,
      );

      const result = await create({
        managementKey,
        email: student.email,
        limit: options.limit,
        keyTags: studentKeyTags,
        date: options.date,
        workspace: workspace.workspaceId,
      });

      keyRecords.push({
        name: result.keyName,
        key: result.apiKey,
        hash: result.hash,
        username: student.username,
        studentId: student.studentId,
        email: student.email,
        role: "student",
      });
    } catch (error: any) {
      console.error(
        `Failed to create key for ${student.username}: ${error.message}`,
      );
      throw error;
    }
  }

  for (let i = 0; i < newProfessors.length; i++) {
    const email = newProfessors[i];

    try {
      console.error(
        `Creating professor key ${i + 1}/${newProfessors.length} for ${email}...`,
      );

      const result = await create({
        managementKey,
        email,
        limit: options.limit,
        keyTags: professorKeyTags,
        date: options.date,
        workspace: workspace.workspaceId,
      });

      keyRecords.push({
        name: result.keyName,
        key: result.apiKey,
        hash: result.hash,
        username: email.split("@")[0],
        studentId: "",
        email,
        role: "professor",
      });
    } catch (error: any) {
      console.error(
        `Failed to create professor key for ${email}: ${error.message}`,
      );
      throw error;
    }
  }

  let outputPath: string | null = null;
  if (keyRecords.length > 0) {
    outputPath =
      options.output ||
      `${options.courseCode}-${options.section}-${options.term}-${
        options.date || new Date().toISOString().split("T")[0]
      }.csv`;

    // Format: name,key,hash,username,studentId,email
    // First 3 columns match openrouter-key-manager format
    // NOTE: extra columns at the end are ignored by bulk operations
    const outputLines = [
      "name,key,hash,username,studentId,email",
      ...keyRecords.map((record) =>
        [
          `"${record.name}"`,
          record.key,
          record.hash,
          record.username,
          record.studentId,
          record.email,
        ].join(","),
      ),
    ];

    writeFileSync(outputPath, outputLines.join("\n"));
  }

  console.error(
    `\nSummary: ${existing.length} existing, ${keyRecords.length} created, ${dropped.length} dropped (${removed.length} removed, ${removeErrors.length} failed)`,
  );
  if (outputPath) {
    console.error(`Output for new keys saved to: ${outputPath}`);
  } else {
    console.error("No new keys created; output CSV not written.");
  }

  return {
    created: keyRecords,
    existing,
    dropped,
    removed,
    removeErrors,
    outputPath,
  };
}

/**
 * Process a Blackboard CSV and create OpenRouter API keys for new students.
 * Existing students in the section/term are skipped.
 */
export async function processBlackboardCsv(
  csvPath: string,
  options: ProcessOptions,
): Promise<KeyRecord[]> {
  const result = await reconcileBlackboardCsv(csvPath, options);
  return result.created;
}

export * from "./types.js";

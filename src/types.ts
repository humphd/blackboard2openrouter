export interface BlackboardStudent {
  lastName: string;
  firstName: string;
  username: string;
  studentId: string;
  email: string;
}

export interface ProcessOptions {
  managementKey?: string;
  limit: number;
  courseCode: string;
  section: string;
  term: string;
  date?: string;
  output?: string;
  emailDomain?: string;
  workspacePrefix?: string;
  /** Professor emails to ensure have a role:professor key for this section. */
  professors?: string[];
}

export type KeyRole = "student" | "professor";

export interface KeyRecord {
  name: string;
  key: string;
  hash: string;
  username: string;
  studentId: string;
  email: string;
  role: KeyRole;
}

export interface ExistingKeyRecord {
  name: string;
  hash: string;
  email: string | null;
  username: string | null;
  disabled: boolean;
}

export interface ExistingStudentRecord {
  username: string;
  studentId: string;
  email: string;
  keys: ExistingKeyRecord[];
}

export interface DroppedKeyRecord extends ExistingKeyRecord {}

export interface ReconcileOptions extends ProcessOptions {
  /** Explicitly remove or keep dropped keys without invoking onDroppedKeys. */
  removeDropped?: boolean;
  /** Called with dropped keys to decide whether to delete them. */
  onDroppedKeys?: (keys: DroppedKeyRecord[]) => boolean | Promise<boolean>;
}

export interface ReconcileResult {
  created: KeyRecord[];
  existing: ExistingStudentRecord[];
  dropped: DroppedKeyRecord[];
  removed: DroppedKeyRecord[];
  removeErrors: Array<{ key: DroppedKeyRecord; error: string }>;
  outputPath: string | null;
}

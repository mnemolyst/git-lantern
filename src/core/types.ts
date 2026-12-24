/** The indexed history of one repository. Everything here is serializable. */
export interface Model {
  version: number;
  head: string;
  name: string;
  root: string;
  shallow: boolean;
  authors: { name: string; email: string }[];
  /** Every name and email seen, and whose it is. Lets new commits be matched to known people. */
  people: [string, number][];
  commits: Commit[];
  /** Commit ids along the first-parent line, oldest first. An index into this is a "pos". */
  mainline: number[];
  /** Commit time at each pos, forced to never go backwards. */
  posTime: number[];
  files: FileHistory[];
}

export interface Commit {
  id: number;
  sha: string;
  author: number;
  time: number; // ms, committer time
  subject: string;
  merge: boolean;
  /** The pos at which this commit became part of the mainline. */
  landed: number;
}

export interface FileHistory {
  id: number;
  /** One entry per mainline commit that changed the file. */
  states: FileState[];
  /** One entry per non-merge commit that changed the file, on any merged branch. */
  edits: Edit[];
}

export interface FileState {
  pos: number;
  path: string;
  /** Empty when the file was deleted at this pos. */
  blob: string;
  size: number;
  lines: number;
  /** Which commit wrote each line, run-length encoded: [commit, count, commit, count, ...]. */
  runs: number[];
}

export interface Edit { commit: number; added: number; deleted: number }

/** A function or class found in one version of one file. Lines are 0-based, end exclusive. */
export interface Sym {
  name: string;
  kind: "function" | "class";
  start: number;
  end: number;
  complexity: number;
  branches: number;
  params: number;
  /** Fingerprint of the text, so the same code is recognised in other versions. */
  hash: string;
}

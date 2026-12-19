#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import chalk from "chalk";
import ora from "ora";
import { simpleGit } from "simple-git";

const git = simpleGit();

// Icone Powerlevel10k (nerdfont-complete) - stesso set di p10k
// https://github.com/romkatv/powerlevel10k - richiede Nerd Font per  OK FAIL branch commit
const p10k = {
  first: "\u256D\u2500",   // ╭─ MULTILINE_FIRST_PROMPT_PREFIX
  line: "\u251C\u2500",   // ├─ MULTILINE_NEWLINE_PROMPT_PREFIX
  last: "\u2570\u2500",   // ╰─ MULTILINE_LAST_PROMPT_PREFIX
  ruler: "\u2500",        // ─ RULER_CHAR
  ok: "\uF00C",          //  OK_ICON (check)
  fail: "\uF00D",        //  FAIL_ICON (times)
  branch: "\uF126",      //  VCS_BRANCH_ICON
  commit: "\uE729",      //  VCS_COMMIT_ICON
  git: "\uF1D3",         //  VCS_GIT_ICON
};

const COMMIT_TYPES = {
  fix: {
    prefix: "Fix",
    label: "fix",
    success: "Fix completato",
    icon: "🛠",
  },
  feat: {
    prefix: "Feat",
    label: "feat",
    success: "Feature completata",
    icon: "✅",
  },
  refactoring: {
    prefix: "Refactoring",
    label: "refactoring",
    success: "Refactoring completato",
    icon: "♻️",
  },
  first: {
    prefix: "First Commit",
    label: "first",
    success: "Primo commit e push completati",
    icon: "🚀",
  },
  default: {
    prefix: "Automatic Commit",
    label: "commit",
    success: "Commit completato",
    icon: "🤖",
  },
};

const KNOWN_TYPES = new Set(["fix", "feat", "refactoring", "first"]);
const DEFAULT_MESSAGE = "General Edits on Current Branch";
const FLAG_NAMES = new Set(["--help", "-h", "--no-push", "-n"]);

function printHelp() {
  const lines = [
    "",
    "  commit [tipo] [messaggio] [opzioni]",
    "",
    "  Tipi:",
    "    fix          🛠  Fix / correzioni",
    "    feat         ✅  Nuova feature",
    "    refactoring  ♻️  Refactoring",
    "    first        🚀  Primo commit (init + add + commit + main + remote + push)",
    "    (nessuno)    🤖  Commit automatico; il testo libero diventa il messaggio",
    "",
    "  Opzioni:",
    "    -h, --help     Mostra questo aiuto",
    "    -n, --no-push  Solo add + commit, senza push",
    "    --branch nome  Per 'first': usa questo branch invece di main",
    "",
    "  Esempi:",
    "    commit",
    "    commit \"corretto bug nel login\"",
    "    commit fix \"corretto bug nel login\"",
    "    commit feat \"aggiunto export\" --no-push",
    "    commit first \"https://github.com/user/repo.git\"",
    "    commit first \"https://github.com/user/repo.git\" --branch develop",
    "",
  ];
  console.log(lines.join("\n"));
}

function getArgs(argv = process.argv.slice(2)) {
  if (argv.includes("--help") || argv.includes("-h")) {
    return { help: true };
  }

  const noPush = argv.includes("--no-push") || argv.includes("-n");
  const branchIdx = argv.indexOf("--branch");
  const branchName = branchIdx >= 0 && argv[branchIdx + 1] ? argv[branchIdx + 1] : "main";

  const filtered = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--branch") {
      i++;
      continue;
    }
    if (FLAG_NAMES.has(argv[i])) continue;
    filtered.push(argv[i]);
  }

  const first = filtered[0];
  if (first && KNOWN_TYPES.has(first)) {
    const rest = filtered.slice(1).join(" ").trim();
    if (first === "first") {
      return { type: "first", message: rest, remoteUrl: rest, noPush, branchName };
    }
    return {
      type: first,
      message: rest || DEFAULT_MESSAGE,
      noPush,
      branchName,
    };
  }

  return {
    type: undefined,
    message: filtered.join(" ").trim() || DEFAULT_MESSAGE,
    noPush,
    branchName,
  };
}

function looksLikeRemoteUrl(value) {
  if (!value) return false;
  return /^(https?:\/\/|git@|ssh:\/\/|git:\/\/)/.test(value) || value.endsWith(".git");
}

async function getCurrentBranch() {
  try {
    const name = String(await git.revparse(["--abbrev-ref", "HEAD"])).trim();
    if (name && name !== "HEAD") return name;
  } catch {
    // repository senza commit: HEAD non esiste ancora
  }

  try {
    return String(await git.raw(["symbolic-ref", "--short", "HEAD"])).trim();
  } catch {
    return "HEAD";
  }
}

async function isRepo() {
  try {
    return await git.checkIsRepo();
  } catch {
    return false;
  }
}

async function runStep(label, fn) {
  const spin = ora({ text: chalk.dim(p10k.line + " " + label), color: "cyan" }).start();
  try {
    const result = await fn();
    spin.succeed(chalk.dim(p10k.line + " " + label));
    return result;
  } catch (err) {
    spin.fail(chalk.dim(p10k.line + " " + label));
    throw err;
  }
}

function printHeader(config) {
  const icon = config.icon || "";
  console.log();
  console.log(chalk.cyan(p10k.first) + " " + (icon ? icon + " " : "") + chalk.bold(config.label));
  console.log();
}

function printSuccess(config, message, branch, extra = null) {
  const icon = config.icon ? config.icon + " " : "";
  console.log(chalk.green(p10k.ok) + " " + icon + chalk.bold(config.success));
  console.log(chalk.dim("  " + p10k.branch + "  ") + branch);
  console.log(chalk.dim("  " + p10k.commit + " ") + message);
  if (extra) console.log(chalk.dim("  " + p10k.git + "  ") + extra);
  console.log();
}

function printError(errMessage, hint = null) {
  console.error(chalk.red(p10k.fail) + " " + chalk.bold("commit fallito"));
  console.error(chalk.dim("  " + (errMessage || "")));
  if (hint) console.error(chalk.dim("  → " + hint));
  console.error();
}

function humanError(err) {
  const msg = (err && err.message) ? String(err.message) : String(err);
  if (msg === "NOTHING_TO_COMMIT") {
    return { message: "Niente da committare, working tree pulita.", hint: null };
  }
  if (msg === "NO_ORIGIN") {
    return { message: "Manca il remote origin.", hint: 'Aggiungilo con: git remote add origin <url>' };
  }
  if (msg === "DETACHED_HEAD") {
    return { message: "Sei in detached HEAD.", hint: "Passa a un branch prima di committare: git switch <branch>" };
  }
  if (msg === "REBASE_CONFLICT") {
    return {
      message: "Il rebase sul remote ha trovato conflitti.",
      hint: "Risolvi i conflitti, poi esegui git rebase --continue e rilancia commit.",
    };
  }
  if (msg === "FIRST_NEEDS_URL") {
    return {
      message: 'Per "first" serve l\'URL del remote.',
      hint: 'Esempio: commit first "https://github.com/user/repo.git"',
    };
  }
  if (msg === "FIRST_ALREADY_REPO") {
    return {
      message: "Questa cartella è già una repository Git con commit.",
      hint: "Usa commit fix|feat|refactoring invece di commit first.",
    };
  }
  if (msg === "MERGE_IN_PROGRESS") {
    return { message: "C'è un merge o un rebase in corso.", hint: "Completalo o abortiscilo prima di usare commit." };
  }

  const lower = msg.toLowerCase();
  if (lower.includes("nothing to commit") || lower.includes("working tree clean")) {
    return { message: "Niente da committare, working tree pulita.", hint: null };
  }
  if (lower.includes("not a git repository") || lower.includes("not a git repo")) {
    return { message: "Non sei in una repository Git.", hint: 'Esegui "git init" o usa "commit first \\"url-remote\\"" per il primo commit.' };
  }
  if (lower.includes("rejected") || lower.includes("non-fast-forward") || lower.includes("fetch first")) {
    return { message: "Push rifiutato.", hint: "Il remote ha commit nuovi. Rilancia commit: ora prova a fare rebase in automatico." };
  }
  if (lower.includes("authentication") || lower.includes("permission") || lower.includes("denied") || lower.includes("403")) {
    return { message: "Errore di autenticazione con il remote.", hint: "Verifica credenziali, SSH key o token." };
  }
  if (lower.includes("could not read from remote") || lower.includes("connection") || lower.includes("network")) {
    return { message: "Impossibile raggiungere il remote.", hint: "Controlla connessione e URL del remote." };
  }
  return { message: msg, hint: null };
}

async function gitRefExists(ref) {
  try {
    const out = String(await git.raw(["rev-parse", "--verify", ref])).trim();
    return out.length > 0;
  } catch {
    return false;
  }
}

async function assertNoGitOperationInProgress() {
  const markers = ["MERGE_HEAD", "REBASE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"];
  for (const marker of markers) {
    if (await gitRefExists(marker)) {
      throw new Error("MERGE_IN_PROGRESS");
    }
  }
}

async function ensureOrigin() {
  const remotes = await git.getRemotes(true);
  if (!remotes.some((remote) => remote.name === "origin")) {
    throw new Error("NO_ORIGIN");
  }
}

async function countRevs(range) {
  try {
    const out = await git.raw(["rev-list", "--count", range]);
    return Number.parseInt(String(out).trim(), 10) || 0;
  } catch {
    return 0;
  }
}

async function countAhead(branch) {
  if (await gitRefExists(`origin/${branch}`)) {
    return countRevs(`origin/${branch}..HEAD`);
  }
  try {
    await git.revparse(["--verify", "HEAD"]);
    return 1;
  } catch {
    return 0;
  }
}

async function syncAndPush(branch) {
  await ensureOrigin();

  let remoteBranchExists = true;
  try {
    await runStep("fetch", () => git.fetch("origin", branch));
  } catch (err) {
    const lower = String(err && err.message ? err.message : err).toLowerCase();
    if (lower.includes("couldn't find remote ref") || lower.includes("not found")) {
      remoteBranchExists = false;
    } else {
      throw err;
    }
  }

  if (remoteBranchExists) {
    const behind = await countRevs(`HEAD..origin/${branch}`);
    if (behind > 0) {
      await runStep("rebase", async () => {
        try {
          await git.raw(["pull", "--rebase", "origin", branch]);
        } catch (err) {
          try {
            await git.raw(["rebase", "--abort"]);
          } catch {
            // il rebase potrebbe non essere partito
          }
          throw new Error("REBASE_CONFLICT");
        }
      });
    }
  }

  const status = await git.status();
  await runStep("push", async () => {
    if (!status.tracking) {
      await git.push(["-u", "origin", branch]);
      return;
    }
    await git.push("origin", branch);
  });
}

async function doAddCommitPush(prefix, message, branch, options = {}) {
  const { noPush = false } = options;

  await assertNoGitOperationInProgress();
  if (!noPush) {
    await ensureOrigin();
  }
  await runStep("staging", () => git.add("."));

  const status = await git.status();
  if (status.conflicted.length > 0) {
    throw new Error("MERGE_IN_PROGRESS");
  }

  const hasStaged = status.staged.length > 0;
  if (hasStaged) {
    await runStep("commit", () => git.commit(`${prefix}: ${message}`));
  } else if (noPush) {
    throw new Error("NOTHING_TO_COMMIT");
  } else {
    await ensureOrigin();
    try {
      await git.fetch("origin", branch);
    } catch {
      // il branch remoto può non esistere ancora
    }
    const ahead = await countAhead(branch);
    if (ahead === 0) {
      throw new Error("NOTHING_TO_COMMIT");
    }
  }

  if (!noPush) {
    await syncAndPush(branch);
  }

  return { committed: hasStaged };
}

async function runFirstCommit(remoteUrl, branchName = "main") {
  if (!remoteUrl || !looksLikeRemoteUrl(remoteUrl)) {
    throw new Error("FIRST_NEEDS_URL");
  }

  if (await isRepo()) {
    try {
      await git.revparse(["--verify", "HEAD"]);
      throw new Error("FIRST_ALREADY_REPO");
    } catch (err) {
      if (err && err.message === "FIRST_ALREADY_REPO") throw err;
    }
  }

  await runStep("init", () => git.init("."));
  await runStep("staging", () => git.add("."));
  await runStep("commit", () => git.commit(COMMIT_TYPES.first.prefix));
  await runStep("branch " + branchName, () => git.raw(["branch", "-M", branchName]));

  const remotes = await git.getRemotes(true);
  if (remotes.some((remote) => remote.name === "origin")) {
    await runStep("origin", () => git.remote(["set-url", "origin", remoteUrl]));
  } else {
    await runStep("origin", () => git.addRemote("origin", remoteUrl));
  }

  await runStep("push", () => git.push(["-u", "origin", branchName]));
  printSuccess(COMMIT_TYPES.first, "Primo commit", branchName, remoteUrl);
}

async function runNormalCommit(config, message, branch, options = {}) {
  printHeader(config);
  const result = await doAddCommitPush(config.prefix, message, branch, options);
  const shown = result.committed ? `${config.prefix}: ${message}` : `Push di ${branch}`;
  printSuccess(config, shown, branch);
}

async function main() {
  const args = getArgs();
  if (args.help) {
    printHelp();
    process.exit(0);
  }
  const { type, message, noPush, branchName, remoteUrl } = args;
  const config = COMMIT_TYPES[type] || COMMIT_TYPES.default;

  if (type === "first") {
    printHeader(config);
    await runFirstCommit(remoteUrl, branchName);
    return;
  }

  const repo = await isRepo();
  if (!repo) {
    throw new Error("Non sei in una repository Git. Esegui 'git init' o usa 'commit first \"url-remote\"' per il primo commit.");
  }

  const branch = await getCurrentBranch();
  if (!branch || branch === "HEAD") {
    throw new Error("DETACHED_HEAD");
  }

  await runNormalCommit(config, message, branch, { noPush });
}

const scriptPath = fileURLToPath(import.meta.url);
const invoked = process.argv[1];
let isMain = false;
if (invoked) {
  try {
    isMain = realpathSync(invoked) === realpathSync(scriptPath);
  } catch {
    isMain = invoked === scriptPath || invoked.endsWith("commit.js");
  }
}
if (isMain) {
  main().catch((err) => {
    console.log();
    const { message, hint } = humanError(err);
    printError(message, hint);
    process.exit(err && err.message === "NOTHING_TO_COMMIT" ? 0 : 1);
  });
}

export { getArgs, COMMIT_TYPES, DEFAULT_MESSAGE, humanError, looksLikeRemoteUrl };

import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { getArgs, COMMIT_TYPES, DEFAULT_MESSAGE, humanError, looksLikeRemoteUrl } from "./commit.js";

const execFileAsync = promisify(execFile);
const scriptPath = fileURLToPath(new URL("./commit.js", import.meta.url));

describe("getArgs", () => {
  it("restituisce help: true se trova --help", () => {
    assert.deepStrictEqual(getArgs(["--help"]), { help: true });
    assert.deepStrictEqual(getArgs(["feat", "--help"]), { help: true });
  });

  it("restituisce help: true se trova -h", () => {
    assert.deepStrictEqual(getArgs(["-h"]), { help: true });
  });

  it("nessun argomento: type undefined, message default", () => {
    const out = getArgs([]);
    assert.strictEqual(out.type, undefined);
    assert.strictEqual(out.message, DEFAULT_MESSAGE);
    assert.strictEqual(out.noPush, false);
    assert.strictEqual(out.branchName, "main");
  });

  it("solo tipo: message default", () => {
    const out = getArgs(["fix"]);
    assert.strictEqual(out.type, "fix");
    assert.strictEqual(out.message, DEFAULT_MESSAGE);
  });

  it("tipo e messaggio", () => {
    const out = getArgs(["feat", "nuova funzionalità"]);
    assert.strictEqual(out.type, "feat");
    assert.strictEqual(out.message, "nuova funzionalità");
  });

  it("messaggio senza tipo non viene perso", () => {
    const out = getArgs(["corretto", "bug", "nel login"]);
    assert.strictEqual(out.type, undefined);
    assert.strictEqual(out.message, "corretto bug nel login");
  });

  it("tipo, messaggio multiplo e --no-push", () => {
    const out = getArgs(["fix", "corretto bug", "nel login", "--no-push"]);
    assert.strictEqual(out.type, "fix");
    assert.strictEqual(out.message, "corretto bug nel login");
    assert.strictEqual(out.noPush, true);
  });

  it("-n imposta noPush", () => {
    const out = getArgs(["refactoring", "semplificato", "-n"]);
    assert.strictEqual(out.noPush, true);
  });

  it("--branch nome estrae branch per first", () => {
    const out = getArgs(["first", "https://github.com/u/r.git", "--branch", "develop"]);
    assert.strictEqual(out.type, "first");
    assert.strictEqual(out.remoteUrl, "https://github.com/u/r.git");
    assert.strictEqual(out.branchName, "develop");
  });

  it("first senza URL lascia remoteUrl vuoto", () => {
    const out = getArgs(["first"]);
    assert.strictEqual(out.type, "first");
    assert.strictEqual(out.remoteUrl, "");
  });

  it("branchName default main se --branch assente", () => {
    const out = getArgs(["feat", "x"]);
    assert.strictEqual(out.branchName, "main");
  });
});

describe("COMMIT_TYPES / tipo -> config", () => {
  it("fix mappa al config fix", () => {
    const config = COMMIT_TYPES.fix;
    assert.strictEqual(config.label, "fix");
    assert.strictEqual(config.prefix, "Fix");
  });

  it("feat mappa al config feat", () => {
    const config = COMMIT_TYPES.feat;
    assert.strictEqual(config.label, "feat");
  });

  it("refactoring mappa al config refactoring", () => {
    const config = COMMIT_TYPES.refactoring;
    assert.strictEqual(config.label, "refactoring");
  });

  it("first mappa al config first", () => {
    const config = COMMIT_TYPES.first;
    assert.strictEqual(config.label, "first");
  });

  it("tipo sconosciuto usa default", () => {
    const config = COMMIT_TYPES.xyz || COMMIT_TYPES.default;
    assert.strictEqual(config, COMMIT_TYPES.default);
    assert.strictEqual(config.label, "commit");
  });

  it("undefined type usa default", () => {
    const config = COMMIT_TYPES[undefined] || COMMIT_TYPES.default;
    assert.strictEqual(config.label, "commit");
  });

  it("i prefissi dei commit non contengono emoji", () => {
    for (const config of Object.values(COMMIT_TYPES)) {
      assert.strictEqual(/[^\x00-\x7F]/.test(config.prefix), false);
    }
  });
});

describe("humanError / looksLikeRemoteUrl", () => {
  it("riconosce URL remote validi", () => {
    assert.strictEqual(looksLikeRemoteUrl("https://github.com/u/r.git"), true);
    assert.strictEqual(looksLikeRemoteUrl("git@github.com:u/r.git"), true);
    assert.strictEqual(looksLikeRemoteUrl(""), false);
    assert.strictEqual(looksLikeRemoteUrl(DEFAULT_MESSAGE), false);
  });

  it("traduce NOTHING_TO_COMMIT", () => {
    const out = humanError(new Error("NOTHING_TO_COMMIT"));
    assert.strictEqual(out.message, "Niente da committare, working tree pulita.");
  });

  it("traduce il push rifiutato", () => {
    const out = humanError(new Error("failed to push some refs, fetch first"));
    assert.strictEqual(out.message, "Push rifiutato.");
  });
});

describe("commit.js integrazione", () => {
  let repoDir;

  before(async () => {
    repoDir = await mkdtemp(join(tmpdir(), "auto-commit-"));
    await execFileAsync("git", ["init", "-b", "main"], { cwd: repoDir });
    await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
    await execFileAsync("git", ["config", "user.name", "Test"], { cwd: repoDir });
  });

  after(async () => {
    await rm(repoDir, { recursive: true, force: true });
  });

  it("crea un commit locale con --no-push e messaggio libero", async () => {
    await writeFile(join(repoDir, "readme.txt"), "ciao\n");
    const { stdout } = await execFileAsync("node", [scriptPath, "sistemato readme", "--no-push"], {
      cwd: repoDir,
    });
    assert.match(stdout, /Commit completato/);

    const { stdout: log } = await execFileAsync("git", ["log", "-1", "--pretty=%s"], { cwd: repoDir });
    assert.strictEqual(log.trim(), "Automatic Commit: sistemato readme");
  });

  it("se il working tree è pulito ritenta il push dei commit locali", async () => {
    const remoteDir = await mkdtemp(join(tmpdir(), "auto-commit-remote-"));
    const pushDir = await mkdtemp(join(tmpdir(), "auto-commit-push-"));
    try {
      await execFileAsync("git", ["init", "--bare"], { cwd: remoteDir });
      await execFileAsync("git", ["init", "-b", "main"], { cwd: pushDir });
      await execFileAsync("git", ["config", "user.email", "test@example.com"], { cwd: pushDir });
      await execFileAsync("git", ["config", "user.name", "Test"], { cwd: pushDir });
      await execFileAsync("git", ["remote", "add", "origin", remoteDir], { cwd: pushDir });
      await writeFile(join(pushDir, "file.txt"), "ciao\n");

      await execFileAsync("node", [scriptPath, "feat", "primo file", "--no-push"], { cwd: pushDir });
      await execFileAsync("node", [scriptPath], { cwd: pushDir });

      const { stdout: log } = await execFileAsync("git", ["log", "-1", "--pretty=%s"], { cwd: remoteDir });
      assert.strictEqual(log.trim(), "Feat: primo file");
    } finally {
      await rm(remoteDir, { recursive: true, force: true });
      await rm(pushDir, { recursive: true, force: true });
    }
  });

  it("commit first senza URL fallisce", async () => {
    await assert.rejects(
      () => execFileAsync("node", [scriptPath, "first"], { cwd: repoDir }),
      (err) => {
        assert.match(String(err.stderr), /serve l'URL del remote/);
        return true;
      },
    );
  });
});

import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { dbtFile, dbtModels, forgetDbtIndex } from "../src/resolve/dbt";

test("dbtFile: a model wins over a seed or macro of the same name; the choice is stable", async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "pl-dbt-"));
  try {
    for (const f of ["a/seeds/x.csv", "a/macros/x.sql", "z/models/x.sql", "b/models/x.sql", "a/macros/only.sql"]) {
      await fs.mkdir(path.dirname(path.join(base, f)), { recursive: true });
      await fs.writeFile(path.join(base, f), "select 1");
    }
    forgetDbtIndex();
    assert.equal(path.relative(base, (await dbtFile(base, "x"))!), "b/models/x.sql");
    assert.deepEqual((await dbtModels(base, "x")).map((f) => path.relative(base, f)), ["b/models/x.sql", "z/models/x.sql"]);
    assert.equal(path.relative(base, (await dbtFile(base, "only"))!), "a/macros/only.sql");
    assert.deepEqual(await dbtModels(base, "only"), []);
    assert.equal(await dbtFile(base, "nowhere"), undefined);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test("dbtFile: only files in dbt folders; symlinked repositories are followed, loops are not (third audit 3.1, 3.2)", async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "pl-dbt-"));
  try {
    for (const f of ["real/models/stg_x.sql", "scripts/orders.py", "dags/orders.sql"]) {
      await fs.mkdir(path.dirname(path.join(base, f)), { recursive: true });
      await fs.writeFile(path.join(base, f), "select 1");
    }
    await fs.symlink(path.join(base, "real"), path.join(base, "linked"));
    await fs.symlink(base, path.join(base, "real", "loop"));
    forgetDbtIndex();
    assert.ok(await dbtFile(base, "stg_x"));
    assert.equal(await dbtFile(base, "orders"), undefined);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { installProcedures } from "./procedures.mjs";

const db = new DatabaseSync(process.argv[2] || fileURLToPath(new URL("./phenomena.sqlite3", import.meta.url)));
try {
  db.exec("PRAGMA foreign_keys=ON; BEGIN IMMEDIATE;");
  installProcedures(db);
  db.exec("COMMIT;");
  console.log("实验步骤", db.prepare("SELECT count(*) AS steps FROM case_step").get().steps);
} finally {
  db.close();
}

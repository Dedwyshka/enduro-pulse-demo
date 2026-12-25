export function createSqliteDoStorage(db, { isMemory = false } = {}) {
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA foreign_keys = ON;");
  if (!isMemory) {
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA synchronous = NORMAL;");
  }

  let txDepth = 0;

  return {
    sql: {
      exec(statement, ...params) {
        if (params.length === 0 && /^\s*CREATE\b/i.test(statement)) {
          db.exec(statement);
          const empty = [];
          empty.toArray = () => empty;
          return empty;
        }
        const rows = db.prepare(statement).all(...params);
        rows.toArray = () => rows;
        return rows;
      },
    },
    transactionSync(fn) {
      if (txDepth > 0) {
        const sp = "sp_" + txDepth;
        txDepth += 1;
        db.exec(`SAVEPOINT ${sp}`);
        try {
          const result = fn();
          db.exec(`RELEASE SAVEPOINT ${sp}`);
          return result;
        } catch (err) {
          db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
          db.exec(`RELEASE SAVEPOINT ${sp}`);
          throw err;
        } finally {
          txDepth -= 1;
        }
      }
      txDepth = 1;
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (err) {
        try { db.exec("ROLLBACK"); } catch {}
        throw err;
      } finally {
        txDepth = 0;
      }
    },
  };
}

export function createDoNamespace(Ctor, storage, workerEnv) {
  const instances = new Map();
  return {
    getByName(name) {
      const key = String(name || "default");
      if (!instances.has(key)) {
        instances.set(key, new Ctor({ storage }, workerEnv));
      }
      const instance = instances.get(key);
      return {
        fetch(input, init) {
          const request = input instanceof Request ? input : new Request(input, init);
          return instance.fetch(request);
        },
      };
    },
  };
}

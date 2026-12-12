/**
 * Connect Mongo, run migrations and report readiness.
 *
 * Takes: Mongo URI, database name, logger and optional retry interval.
 * Returns: Models, connection, initial-start promise, readiness check and close function.
 * Expected: Retry unavailable Mongo; readiness requires migrations and a replica set.
 */
// One Mongoose connection with fast failure: requests get 503 while Mongo is away instead of hanging.
// The server starts without Mongo and keeps retrying in the background, then runs migrations.
import mongoose, { type Connection } from "mongoose";
import { createModels, type Models } from "./models.js";
import { migrate } from "./migrations.js";
import type { Logger } from "../lib/logger.js";

// Strip query operators from filters built from input; trusted filters are wrapped in mongoose.trusted().
mongoose.set("sanitizeFilter", true);
mongoose.set("strictQuery", "throw");

export type Database = {
  connection: Connection;
  models: Models;
  /** Resolves once connected and migrated. */
  started: Promise<void>;
  ready(): Promise<boolean>;
  close(): Promise<void>;
};

export function openDatabase(
  uri: string,
  dbName: string,
  logger: Logger,
  retryMs = 2000,
): Database {
  const connection = mongoose.createConnection();
  const models = createModels(connection);
  let closed = false;
  let migrated = false;
  const started = (async () => {
    while (!closed) {
      try {
        if (connection.readyState !== 1) {
          await connection.openUri(uri, {
            dbName,
            autoIndex: false,
            autoCreate: false,
            bufferCommands: false,
            serverSelectionTimeoutMS: 1500,
            connectTimeoutMS: 1500,
            socketTimeoutMS: 10000,
            maxPoolSize: 10,
          });
        }
        const ran = await migrate(models);
        if (ran.length) {
          logger.info({ event: "migrations_applied", migrations: ran }, "migrations applied");
        }
        migrated = true;
        return;
      } catch {
        logger.warn({ event: "database_unavailable" }, "database unavailable; retrying");
        await new Promise((resolve) => setTimeout(resolve, retryMs));
      }
    }
  })();
  return {
    connection,
    models,
    started,
    async ready() {
      if (!migrated || connection.readyState !== 1 || !connection.db) {
        return false;
      }
      try {
        // Transactions (account deletion, refresh rotation) need a replica set.
        const hello = await connection.db.admin().command({ hello: 1 }, { timeoutMS: 1000 });
        return typeof hello.setName === "string";
      } catch {
        return false;
      }
    },
    async close() {
      closed = true;
      await connection.close();
    },
  };
}

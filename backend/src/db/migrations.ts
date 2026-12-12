/**
 * Create the indexes required by the application.
 *
 * Takes: The database models.
 * Returns: The names of migrations applied on this run.
 * Expected: Record completed migrations so later starts do not repeat them.
 */
// Numbered migrations, applied once in order and recorded in the "migrations" collection.
// Add a new entry for every index or data change; never edit an applied one.
import type { Models } from "./models.js";

type Migration = {
  id: string;
  up: (models: Models) => Promise<unknown>;
};

export const migrations: Migration[] = [
  {
    id: "001_create_indexes",
    up: async (models) => {
      for (const [name, model] of Object.entries(models)) {
        if (name !== "Migration") {
          await model.createIndexes();
        }
      }
    },
  },
  // The pre-account "check_runs" collection is left untouched: its rows have no owner to migrate to.
];

export async function migrate(models: Models): Promise<string[]> {
  const applied = new Set(
    (await models.Migration.find({}, { _id: 1 }).lean()).map((m) => String(m._id)),
  );
  const ran: string[] = [];
  for (const migration of migrations) {
    if (applied.has(migration.id)) {
      continue;
    }
    await migration.up(models);
    await models.Migration.create({ _id: migration.id, appliedAt: new Date() });
    ran.push(migration.id);
  }
  return ran;
}

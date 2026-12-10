// MongoDB access for run summaries (collection "check_runs").
// Short timeouts on purpose: a dead database should fail a request fast (503),
// not hang it. The app still starts when Mongo is down and connects lazily.
import { MongoClient, ObjectId } from "mongodb";
import type { Summary } from "../core/src/index.js";

type NewSummary = Omit<Summary, "id" | "createdAt">;
type Stored = NewSummary & { _id: ObjectId; createdAt: Date };

const toSummary = (d: Stored): Summary => ({
  id: d._id.toHexString(),
  createdAt: d.createdAt.toISOString(),
  templateVersion: d.templateVersion,
  counts: d.counts,
  errorCounts: d.errorCounts,
});

export class Repository {
  readonly client: MongoClient;
  private initialization?: Promise<void>;

  constructor(
    uri: string,
    public dbName: string,
  ) {
    this.client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 800,
      connectTimeoutMS: 800,
      socketTimeoutMS: 1500,
      maxPoolSize: 5,
      retryWrites: false, // a retried insert could save the same run twice
    });
  }

  collection() {
    return this.client.db(this.dbName).collection<Stored>("check_runs");
  }

  /** Connects and creates the history index. Safe to call often; retries after a failure. */
  initialize() {
    this.initialization ??= (async () => {
      await this.client.connect();
      await this.collection().createIndex({ createdAt: -1, _id: -1 });
    })().catch((error) => {
      this.initialization = undefined; // let the next call try again
      throw error;
    });
    return this.initialization;
  }

  async ready() {
    await this.client.db(this.dbName).command({ ping: 1 }, { timeoutMS: 1000 });
  }

  async insert(summary: NewSummary): Promise<Summary> {
    const { total, passed, rejected } = summary.counts;
    const counts = [total, passed, rejected, ...Object.values(summary.errorCounts)];
    if (counts.some((n) => !Number.isSafeInteger(n) || n < 0) || total !== passed + rejected)
      throw new Error("Invalid summary invariant");

    await this.initialize();
    // Copy only known fields so nothing else (e.g. row values) can be stored.
    const document: Stored = {
      _id: new ObjectId(),
      createdAt: new Date(),
      templateVersion: summary.templateVersion,
      counts: { total, passed, rejected },
      errorCounts: { ...summary.errorCounts },
    };
    const response = await this.collection().insertOne(document, {
      writeConcern: { w: 1 },
      timeoutMS: 1500,
    });
    if (!response.acknowledged) throw new Error("Write not acknowledged");
    return toSummary(document);
  }

  /** Newest first. */
  async history(limit: number): Promise<Summary[]> {
    await this.initialize();
    const documents = await this.collection()
      .find({}, { maxTimeMS: 1000 })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .toArray();
    return documents.map(toSummary);
  }
}

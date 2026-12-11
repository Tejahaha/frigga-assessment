// multer in memory: one CSV file, a fixed number of text fields, size limit from shared config.
// Nothing is written to disk or to a public folder. The CSV parser checks content; the name is never trusted.
import type express from "express";
import multer from "multer";
import { LIMITS } from "../../core/src/index.js";
import { appConfig } from "../../../shared/app.config.js";
import { PayloadTooLargeError, ValidationError } from "../lib/errors.js";

export function upload(fields: number, required = true): express.RequestHandler {
  const parse = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: LIMITS.bytes, files: 1, fields, parts: fields + 2, fieldNameSize: 100, fieldSize: appConfig.csv.maxSettingsBytes },
  }).single("file");
  return (req, res, next) => parse(req, res, (error: unknown) => {
    const finish = () => {
      if (error instanceof multer.MulterError)
        return next(error.code === "LIMIT_FILE_SIZE"
          ? new PayloadTooLargeError(appConfig.messages.fileSize(LIMITS.bytes / 1_048_576), "LIMIT_FILE_SIZE")
          : new ValidationError(appConfig.messages.uploadParts, undefined, error.code));
      if (error) return next(new ValidationError("Multipart upload is incomplete or missing its boundary.", undefined, "MALFORMED_MULTIPART"));
      if (required && !req.file) return next(new ValidationError("Choose one CSV file in the file field.", undefined, "FILE_REQUIRED"));
      next();
    };
    if (!error || req.readableEnded) return finish();
    // multer stops reading at a limit. Answering while the client is still sending makes it see a connection
    // reset instead of the 413, so read and discard the rest first, up to one more limit's worth.
    let discarded = 0;
    req.on("data", (chunk: Buffer) => {
      discarded += chunk.length;
      if (discarded > LIMITS.bytes) req.destroy();
    });
    req.once("end", finish).once("close", () => { if (!req.readableEnded) res.destroy(); });
    req.resume();
  });
}

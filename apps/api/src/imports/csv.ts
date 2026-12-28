/** Reads a CSV upload as a stream: never the whole file in memory. */
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import type { StagedRow } from "@plimsoll/db";
import { parse } from "csv-parse";

export const COLUMNS = [
  "shipment_ref",
  "customer_ref",
  "customer_name",
  "origin",
  "destination",
  "leg_ref",
  "mode",
  "category",
  "mass",
  "mass_unit",
  "mass_quality",
  "distance",
  "distance_unit",
  "distance_basis",
  "distance_quality",
  "activity_date",
] as const;
export type Column = (typeof COLUMNS)[number];

/** Not a column: how a row says that it cannot be read as a row. */
export const ROW_PROBLEM = "_problem";

/** The file as a whole cannot be used. The message is for the person who sent it. */
export class ImportFileError extends Error {}

export interface FileSummary {
  readonly bytes: number;
  readonly sha256: string;
  readonly rows: number;
  readonly ignoredColumns: readonly string[];
}

const BATCH = 2000;
const HEADER_LIMIT = 16 * 1024;

export async function readCsv(
  body: AsyncIterable<Uint8Array>,
  maxBytes: number,
  onRows: (rows: readonly StagedRow[]) => Promise<void>,
): Promise<FileSummary> {
  const hash = createHash("sha256");
  let bytes = 0;

  async function* text(): AsyncGenerator<string> {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const decode = (chunk?: Uint8Array): string => {
      try {
        const piece = chunk ? decoder.decode(chunk, { stream: true }) : decoder.decode();
        if (!piece.includes("\0")) return piece;
      } catch {
        // Reported below, together with the null characters of a UTF-16 or binary file.
      }
      throw new ImportFileError("the file is not UTF-8 text; save it as CSV UTF-8");
    };
    for await (const chunk of body) {
      bytes += chunk.byteLength;
      if (bytes > maxBytes) {
        throw new ImportFileError(`the file is larger than ${Math.floor(maxBytes / 2 ** 20)} MiB`);
      }
      hash.update(chunk);
      yield decode(chunk);
    }
    yield decode();
  }

  // The first line decides the separator, so it is read before the parser starts.
  const source = text();
  let start = "";
  while (!start.includes("\n") && start.length < HEADER_LIMIT) {
    const next = await source.next();
    if (next.done === true) break;
    start += next.value;
  }
  const delimiter = separatorOf(start.split("\n", 1)[0] ?? "");
  async function* whole(): AsyncGenerator<string> {
    yield start;
    yield* source;
  }

  let layout: Layout | undefined;
  let rows = 0;
  let batch: StagedRow[] = [];
  const flush = async (): Promise<void> => {
    if (batch.length > 0) await onRows(batch);
    batch = [];
  };
  try {
    await pipeline(
      Readable.from(whole()),
      parse({
        delimiter,
        info: true,
        relax_column_count: true, // reported per row, below
        skip_empty_lines: true,
        max_record_size: 64 * 1024,
      }),
      async (records: AsyncIterable<{ record: string[]; info: { lines: number } }>) => {
        for await (const { record, info } of records) {
          if (!layout) {
            layout = readHeader(record);
            continue;
          }
          rows += 1;
          batch.push({ line: info.lines, cells: layout.read(record) });
          if (batch.length === BATCH) await flush();
        }
      },
    );
  } catch (error) {
    if (error instanceof Error && "code" in error && String(error.code).startsWith("CSV_")) {
      throw new ImportFileError(`the file is not valid CSV: ${error.message}`, { cause: error });
    }
    throw error;
  }
  await flush();
  if (!layout || rows === 0) throw new ImportFileError("the file has no rows");
  return { bytes, sha256: hash.digest("hex"), rows, ignoredColumns: layout.ignored };
}

/** Spreadsheets in countries with a decimal comma write semicolons. */
function separatorOf(header: string): string {
  const count = (separator: string): number => header.split(separator).length;
  return [",", ";", "\t"].reduce((best, next) => (count(next) > count(best) ? next : best));
}

interface Layout {
  readonly ignored: readonly string[];
  readonly read: (record: readonly string[]) => Record<string, string>;
}

function readHeader(record: readonly string[]): Layout {
  const names = record.map((name) =>
    name
      .replace(/^\uFEFF/, "")
      .trim()
      .toLowerCase(),
  );
  const missing = COLUMNS.filter((column) => !names.includes(column));
  if (missing.length > 0) {
    throw new ImportFileError(`the header lacks these columns: ${missing.join(", ")}`);
  }
  const twice = COLUMNS.filter((column) => names.indexOf(column) !== names.lastIndexOf(column));
  if (twice.length > 0) {
    throw new ImportFileError(`the header has these columns twice: ${twice.join(", ")}`);
  }
  const positions = COLUMNS.map((column) => [column, names.indexOf(column)] as const);
  return {
    ignored: names.filter((name) => !(COLUMNS as readonly string[]).includes(name)).slice(0, 100),
    read: (cells) => ({
      ...Object.fromEntries(
        positions.map(([column, position]) => [column, (cells[position] ?? "").trim()]),
      ),
      ...(cells.length !== names.length && {
        [ROW_PROBLEM]: `the row has ${cells.length} cells and the header has ${names.length}`,
      }),
    }),
  };
}

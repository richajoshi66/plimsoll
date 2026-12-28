/** Turns the table of operations into methods. Needs only `fetch`, which Node and browsers have. */
import { type Operations, ROUTES } from "./generated/operations.ts";

export interface Route {
  readonly method: string;
  readonly path: string;
  readonly query: readonly string[];
  /** The media type of the body, or null when there is none. */
  readonly type: string | null;
}

/** An operation without parameters of a kind has `never` there, which must not spoil the rest. */
type Given<T> = [Extract<T, object>] extends [never] ? unknown : Extract<T, object>;
type Json<T> = T extends { content: { "application/json": infer Body } } ? Body : never;
/** A file may be a stream, so that it need not fit in memory. */
type Body<T> = T extends { requestBody: { content: infer Content } }
  ? Content extends { "application/json": infer Value }
    ? { readonly body: Value }
    : { readonly body: string | Blob | ReadableStream<Uint8Array<ArrayBuffer>> }
  : unknown;

/** Path and query parameters by name, and the body as `body`. */
export type Input<T> = T extends { parameters: { path?: infer P; query?: infer Q } }
  ? Given<P> & Given<Q> & Body<T>
  : never;
export type Output<T> = T extends { responses: infer Responses }
  ? {
      [Status in keyof Responses]: Status extends 200 | 201 | 202 ? Json<Responses[Status]> : never;
    }[keyof Responses]
  : never;

export interface CallOptions {
  readonly signal?: AbortSignal;
}
export type Method<T> =
  Partial<Input<T>> extends Input<T>
    ? (input?: Input<T>, options?: CallOptions) => Promise<Output<T>>
    : (input: Input<T>, options?: CallOptions) => Promise<Output<T>>;

export interface ClientOptions {
  /** Where the API is, without /v1. */
  readonly baseUrl: string;
  readonly apiKey: string;
  /** How often a request is repeated after a limit or a passing fault. */
  readonly retries?: number;
  readonly fetch?: typeof fetch;
}

/** What the API answered instead of a result. */
export class PlimsollError extends Error {
  readonly status: number;
  /** Stable, for programs: `rate_limited`, `not_found`, `invalid_request` and so on. */
  readonly code: string;
  /** Finds the request in the server's log. */
  readonly requestId: string | null;
  readonly issues: readonly { readonly path: string; readonly message: string }[];

  constructor(status: number, body: unknown) {
    const error = (body as { error?: Partial<PlimsollError> } | null)?.error;
    super(error?.message ?? `the API answered ${status}`);
    this.name = "PlimsollError";
    this.status = status;
    this.code = error?.code ?? "unknown";
    this.requestId = error?.requestId ?? null;
    this.issues = error?.issues ?? [];
  }
}

const PASSING = new Set([502, 503, 504]);
const MAX_WAIT_SECONDS = 60;

const pause = (seconds: number, signal: AbortSignal | undefined): Promise<void> =>
  new Promise((resolve, reject) => {
    const stop = (): void => {
      clearTimeout(timer);
      reject(signal?.reason as Error);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, seconds * 1000);
    if (signal?.aborted) stop();
    signal?.addEventListener("abort", stop, { once: true });
  });

export function createClient(options: ClientOptions): Operations {
  const { baseUrl, apiKey, retries = 3 } = options;
  const send = options.fetch ?? fetch;

  const call = async (
    route: Route,
    input: Readonly<Record<string, unknown>>,
    { signal }: CallOptions,
  ): Promise<unknown> => {
    const path = route.path.replace(/\{(\w+)\}/g, (_, name: string) =>
      encodeURIComponent(String(input[name])),
    );
    const url = new URL(path, baseUrl);
    for (const name of route.query) {
      const value = input[name] as string | number | null | undefined;
      if (value !== undefined && value !== null) url.searchParams.set(name, String(value));
    }
    const { body } = input;
    const init: RequestInit & { duplex?: "half" } = {
      method: route.method,
      headers: {
        authorization: `Bearer ${apiKey}`,
        ...(route.type !== null && { "content-type": route.type }),
      },
      ...(route.type !== null && {
        body:
          route.type === "application/json"
            ? JSON.stringify(body)
            : (body as NonNullable<RequestInit["body"]>),
        // Sending a stream needs this; for everything else it changes nothing.
        duplex: "half",
      }),
      ...(signal && { signal }),
    };
    // A stream is used up after the first attempt.
    let left = body instanceof ReadableStream ? 0 : retries;
    for (let wait = 0.5; ; wait *= 2, left -= 1) {
      let response: Response;
      try {
        response = await send(url, init);
      } catch (error) {
        // Whether a write arrived is not known, so only reading is repeated.
        if (left <= 0 || route.method !== "GET" || signal?.aborted) throw error;
        await pause(wait, signal);
        continue;
      }
      if (response.ok) return response.json();
      // A request over the limit was not carried out, so a write can be repeated too.
      const isLimited = response.status === 429;
      if (left <= 0 || !(isLimited || (route.method === "GET" && PASSING.has(response.status)))) {
        throw new PlimsollError(response.status, await response.json().catch(() => null));
      }
      await response.body?.cancel();
      const asked = isLimited ? Number(response.headers.get("retry-after")) : 0;
      await pause(Math.min(asked || wait, MAX_WAIT_SECONDS), signal);
    }
  };

  return Object.fromEntries(
    Object.entries(ROUTES).map(([name, route]) => [
      name,
      (input: Readonly<Record<string, unknown>> = {}, how: CallOptions = {}) =>
        call(route, input, how),
    ]),
  ) as unknown as Operations;
}

/**
 * All pages of a list, one after the other:
 * `for await (const page of pages(client.listShipments, { mode: "sea" }, "after"))`.
 */
export async function* pages<List extends (input: never) => Promise<{ readonly next: unknown }>>(
  list: List,
  input: NonNullable<Parameters<List>[0]>,
  /** The parameter that takes `next`; the description of `next` in the contract names it. */
  cursor: keyof NonNullable<Parameters<List>[0]> & string,
): AsyncGenerator<Awaited<ReturnType<List>>, void, undefined> {
  type Page = Awaited<ReturnType<List>>;
  const read = (more: object): Promise<Page> =>
    list({ ...(input as object), ...more } as never) as Promise<Page>;
  let next: unknown;
  do {
    const page = await read(next === undefined ? {} : { [cursor]: next });
    yield page;
    next = page.next;
  } while (next !== null);
}

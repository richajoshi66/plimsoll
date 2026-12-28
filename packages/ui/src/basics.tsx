/** The components without behaviour. They render on the server and send no script. */
import { type ComponentProps, type ReactNode, useId } from "react";

/** The mark on a ship's side: a ring with a line through it, at the deepest it may lie. */
export const PlimsollMark = ({ size = 28 }: { readonly size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 28 28" aria-hidden="true" focusable="false">
    <circle cx="14" cy="14" r="8.5" fill="none" stroke="currentColor" strokeWidth="3" />
    <path d="M1 14h26" stroke="currentColor" strokeWidth="3" />
  </svg>
);

export const Panel = ({ children, ...props }: ComponentProps<"section">) => (
  <section {...props} className="panel">
    {children}
  </section>
);

export const Notice = ({
  kind = "info",
  children,
}: {
  /** `past`: an earlier state of the ledger is shown. `warn`: something has no number. */
  readonly kind?: "info" | "warn" | "past";
  readonly children: ReactNode;
}) => <div className={kind === "info" ? "notice" : `notice notice-${kind}`}>{children}</div>;

export const Tag = ({
  warn = false,
  children,
}: {
  readonly warn?: boolean;
  readonly children: ReactNode;
}) => <span className={warn ? "tag tag-warn" : "tag"}>{children}</span>;

export const Button = ({
  quiet = false,
  ...props
}: { readonly quiet?: boolean } & Omit<ComponentProps<"button">, "className">) => (
  <button {...props} className={quiet ? "button button-quiet" : "button"} />
);

export const Field = ({
  label,
  id,
  ...props
}: { readonly label: string; readonly id: string } & Omit<ComponentProps<"input">, "id">) => (
  <div className="field">
    <label htmlFor={id}>{label}</label>
    <input id={id} {...props} />
  </div>
);

export const Select = ({
  label,
  id,
  options,
  ...props
}: {
  readonly label: string;
  readonly id: string;
  readonly options: readonly (readonly [value: string, name: string])[];
} & Omit<ComponentProps<"select">, "id" | "children">) => (
  <div className="field">
    <label htmlFor={id}>{label}</label>
    <select id={id} {...props}>
      {options.map(([value, name]) => (
        <option key={value} value={value}>
          {name}
        </option>
      ))}
    </select>
  </div>
);

/** Several of these answer one question, which is the legend. */
export const Choices = ({
  legend,
  name,
  options,
}: {
  readonly legend: string;
  readonly name: string;
  readonly options: readonly (readonly [value: string, name: string])[];
}) => (
  <fieldset className="choices">
    <legend>{legend}</legend>
    {options.map(([value, text]) => (
      <label key={value}>
        <input type="checkbox" name={name} value={value} />
        {text}
      </label>
    ))}
  </fieldset>
);

/** One number with its name. Several of them go in one `<dl>`. */
export const Figure = ({
  name,
  value,
  unit,
  result = false,
}: {
  readonly name: ReactNode;
  readonly value: ReactNode;
  readonly unit?: ReactNode;
  /** Ruled off twice, as the last line of a written calculation is. */
  readonly result?: boolean;
}) => (
  <div className={result ? "figure result" : "figure"}>
    <dt>{name}</dt>
    <dd>
      {value} {unit && <span className="unit">{unit}</span>}
    </dd>
  </div>
);

export interface Column<Row> {
  readonly head: ReactNode;
  readonly cell: (row: Row) => ReactNode;
  readonly number?: boolean;
}

/** The first column names the row. */
export function Table<Row>({
  caption,
  columns,
  rows,
  rowKey,
}: {
  readonly caption: ReactNode;
  readonly columns: readonly Column<Row>[];
  readonly rows: readonly Row[];
  readonly rowKey: (row: Row) => string;
}) {
  const id = useId();
  return (
    // The caption stays outside what scrolls. Focusable, so that the keyboard can scroll it.
    <div>
      <p id={id} className="soft small">
        {caption}
      </p>
      <div className="table-scroll" tabIndex={0} role="group" aria-labelledby={id}>
        <table className="table" aria-labelledby={id}>
          <thead>
            <tr>
              {columns.map((column, i) => (
                <th key={i} scope="col" className={column.number ? "number" : undefined}>
                  {column.head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)}>
                {columns.map((column, i) =>
                  i === 0 ? (
                    <th key={i} scope="row">
                      {column.cell(row)}
                    </th>
                  ) : (
                    <td key={i} className={column.number ? "number" : undefined}>
                      {column.cell(row)}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** A length beside its number, for comparing rows. The number itself is in the next cell. */
export const Bar = ({ share }: { readonly share: number }) => (
  <svg className="bar" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
    <rect width={Math.max(0, Math.min(1, share)) * 100} height="10" />
  </svg>
);

export const Tabs = ({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) => (
  <nav className="tabs" aria-label={label}>
    {children}
  </nav>
);

/** A calculation written out, sign by sign. */
export const Working = ({ children }: { readonly children: ReactNode }) => (
  <dl className="working">{children}</dl>
);
export const Sign = ({ children }: { readonly children: ReactNode }) => (
  <div className="sign" aria-hidden="true">
    <dt />
    <dd>{children}</dd>
  </div>
);

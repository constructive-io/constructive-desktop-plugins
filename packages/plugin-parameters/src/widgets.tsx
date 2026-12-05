import { Input } from '@constructive-io/ui/input';
import { nativeSelectClass } from '@constructive-io/ui/workspace-kit';
import {
  type BlockProps,
  type BlockRegistry,
  useBlockField,
} from 'blocks-renderer';
import { type ReactNode, useState } from 'react';

// The widgets a parameter window is made of, by the name a Blocks document
// gives them. A host adds or swaps one by layering a registry over this one.
// Each field keeps what is being typed or dragged to itself and gives the
// value once (on Enter, on leaving it, on letting go), so one edit is one
// command.

type FieldProps = {
  name?: string;
  label?: string;
  description?: string;
  disabled?: boolean;
  options?: { label: string; value: string }[];
  constraints?: { minValue?: number; maxValue?: number };
  step?: number;
  title?: string;
  columns?: number;
};

const read = (props: BlockProps['props']) => props as FieldProps;

function Field({
  props,
  children,
  inline,
}: {
  props: FieldProps;
  children: ReactNode;
  inline?: boolean;
}) {
  const { error } = useBlockField(props.name);
  return (
    <label
      data-param={props.name}
      className={`block min-w-0 ${inline ? 'flex items-center justify-between gap-3' : ''}`}
    >
      <span
        className={`block truncate text-xs font-medium text-muted-foreground ${inline ? '' : 'mb-1.5'}`}
        title={props.description}
      >
        {props.label ?? props.name}
      </span>
      {children}
      {error && (
        <span role="alert" className="mt-1 block text-xs text-destructive">
          {error}
        </span>
      )}
    </label>
  );
}

function TextField({ props }: BlockProps) {
  const field = read(props);
  const { value, setValue } = useBlockField(field.name);
  return (
    <Field props={field}>
      <Input
        size="sm"
        className="font-mono"
        disabled={field.disabled}
        defaultValue={String(value ?? '')}
        onKeyDown={(event) =>
          event.key === 'Enter' && event.currentTarget.blur()
        }
        onBlur={(event) =>
          event.target.value !== String(value ?? '') &&
          setValue(event.target.value)
        }
      />
    </Field>
  );
}

function NumberField({ props }: BlockProps) {
  const field = read(props);
  const { value, setValue } = useBlockField(field.name);
  return (
    <Field props={field}>
      <Input
        size="sm"
        className="font-mono"
        type="number"
        min={field.constraints?.minValue}
        max={field.constraints?.maxValue}
        step={field.step ?? 'any'}
        disabled={field.disabled}
        defaultValue={String(value ?? '')}
        onKeyDown={(event) =>
          event.key === 'Enter' && event.currentTarget.blur()
        }
        onBlur={(event) => {
          const text = event.target.value;
          // A blank or unreadable number goes back to what is held.
          if (!text.trim() || Number.isNaN(Number(text)))
            event.target.value = String(value ?? '');
          else if (Number(text) !== value) setValue(Number(text));
        }}
      />
    </Field>
  );
}

// A number with a range: drag it, or type it in the box beside it.
function SliderField({ props }: BlockProps) {
  const field = read(props);
  const { value, setValue } = useBlockField(field.name);
  const { minValue: min = 0, maxValue: max = 1 } = field.constraints ?? {};
  const step = field.step ?? (max - min) / 100;
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? Number(value ?? min);
  const give = () => {
    if (draft !== null && draft !== value) setValue(draft);
    setDraft(null);
  };
  return (
    <Field props={field}>
      <span className="flex flex-wrap items-center gap-2">
        <input
          type="range"
          aria-label={field.label ?? field.name}
          className="h-1.5 min-w-16 flex-1 cursor-pointer accent-primary"
          min={min}
          max={max}
          step={step}
          disabled={field.disabled}
          value={shown}
          onChange={(event) => setDraft(Number(event.target.value))}
          onPointerUp={give}
          onKeyUp={give}
          onBlur={give}
        />
        <span className="w-20 shrink-0">
          <Input
            key={shown}
            size="sm"
            className="w-full font-mono [&_input]:px-1.5"
            type="number"
            aria-label={`${field.label ?? field.name} value`}
            min={min}
            max={max}
            step="any"
            disabled={field.disabled}
            defaultValue={String(shown)}
            onKeyDown={(event) =>
              event.key === 'Enter' && event.currentTarget.blur()
            }
            onBlur={(event) => {
              const typed = Number(event.target.value);
              if (!event.target.value.trim() || Number.isNaN(typed))
                event.target.value = String(shown);
              else if (typed !== value) setValue(typed);
            }}
          />
        </span>
      </span>
    </Field>
  );
}

function SelectField({ props }: BlockProps) {
  const field = read(props);
  const { value, setValue } = useBlockField(field.name);
  return (
    <Field props={field}>
      <select
        className={`${nativeSelectClass} w-full`}
        disabled={field.disabled}
        value={String(value ?? '')}
        onChange={(event) => setValue(event.target.value)}
      >
        {(field.options ?? []).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

function SwitchField({ props }: BlockProps) {
  const field = read(props);
  const { value, setValue } = useBlockField(field.name);
  return (
    <Field props={field} inline>
      <input
        type="checkbox"
        role="switch"
        className="size-4 cursor-pointer accent-primary"
        disabled={field.disabled}
        checked={value === true}
        onChange={(event) => setValue(event.target.checked)}
      />
    </Field>
  );
}

// Any other value, written as JSON.
function JsonField({ props }: BlockProps) {
  const field = read(props);
  const { value, setValue, setError } = useBlockField(field.name);
  const held = JSON.stringify(value ?? null);
  return (
    <Field props={field}>
      <Input
        size="sm"
        className="font-mono"
        disabled={field.disabled}
        defaultValue={held}
        onKeyDown={(event) =>
          event.key === 'Enter' && event.currentTarget.blur()
        }
        onBlur={(event) => {
          if (event.target.value === held) return setError(null);
          try {
            setValue(JSON.parse(event.target.value));
          } catch {
            setError('This is not JSON.');
          }
        }}
      />
    </Field>
  );
}

const Stack = ({ children }: BlockProps) => (
  <div className="flex flex-col gap-3">{children}</div>
);

// A folder of the window: a titled group of fields.
function Section({ props, children }: BlockProps) {
  const { title } = read(props);
  return title ? (
    <fieldset className="rounded-lg border border-border px-3 pb-3 pt-1">
      <legend className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </legend>
      <div className="flex flex-col gap-3">{children}</div>
    </fieldset>
  ) : (
    <div className="flex flex-col gap-3">{children}</div>
  );
}

// Fields that share a row, side by side.
const Grid = ({ props, children }: BlockProps) => (
  <div
    data-row
    className="grid items-end gap-2"
    style={{
      gridTemplateColumns: `repeat(${read(props).columns ?? 2}, minmax(0, 1fr))`,
    }}
  >
    {children}
  </div>
);

export const paramWidgets: BlockRegistry = {
  Page: Stack,
  Form: Stack,
  Section,
  Grid,
  GridColumn: ({ children }: BlockProps) => (
    <div className="min-w-0">{children}</div>
  ),
  Input: TextField,
  Textarea: TextField,
  NumberInput: NumberField,
  Slider: SliderField,
  Select: SelectField,
  RadioGroup: SelectField,
  Switch: SwitchField,
  JsonEditor: JsonField,
};

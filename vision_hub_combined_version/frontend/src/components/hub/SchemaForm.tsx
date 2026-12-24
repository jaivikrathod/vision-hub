/**
 * A settings form generated from a model's JSON Schema (Pydantic), so a new
 * plugin or a newly trained model gets a settings UI without frontend changes.
 *
 * Supports enums (select), booleans, numbers (slider + box), strings, nested
 * objects (collapsible), arrays of objects (row editor) and arrays of strings
 * (checkboxes when `choices` lists the options, e.g. a model's classes).
 */

import { useId, useState } from 'react'

import type { ConfigValues, JsonSchema } from '../../hub/types'

interface Props {
  schema: JsonSchema
  value: ConfigValues
  onChange: (value: ConfigValues) => void
  disabled?: boolean
  /** Options for string-array fields, keyed by field name. */
  choices?: Record<string, string[]>
}

export function SchemaForm({ schema, value, onChange, disabled, choices = {} }: Props) {
  if (!schema.properties) return null
  return (
    <ObjectFields
      root={schema} schema={schema} value={value} onChange={onChange} disabled={disabled} choices={choices}
    />
  )
}

function resolve(root: JsonSchema, schema: JsonSchema | undefined): JsonSchema {
  if (!schema) return {}
  const ref = schema.$ref ?? schema.allOf?.[0]?.$ref
  if (!ref) return schema
  const name = ref.split('/').pop() ?? ''
  const { $ref: _ref, allOf: _allOf, ...rest } = schema
  return { ...(root.$defs?.[name] ?? {}), ...rest }
}

export const humanize = (key: string) => key.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())

interface FieldsProps {
  root: JsonSchema
  schema: JsonSchema
  value: ConfigValues
  onChange: (value: ConfigValues) => void
  disabled?: boolean
  choices: Record<string, string[]>
}

function ObjectFields({ root, schema, value, onChange, disabled, choices }: FieldsProps) {
  const entries = Object.entries(schema.properties ?? {})
  const simple = entries.filter(([, s]) => resolve(root, s).type !== 'object')
  const nested = entries.filter(([, s]) => resolve(root, s).type === 'object')
  const set = (key: string, next: unknown) => onChange({ ...value, [key]: next })
  return (
    <div className="schema-form">
      {simple.map(([key, s]) => (
        <Field
          key={key} name={key} root={root} schema={resolve(root, s)} value={value[key]}
          onChange={(next) => set(key, next)} disabled={disabled} choices={choices[key]}
        />
      ))}
      {nested.map(([key, s]) => (
        <details key={key} className="schema-group">
          <summary>Advanced: {humanize(key)}</summary>
          {resolve(root, s).description && <p className="muted small">{resolve(root, s).description}</p>}
          <ObjectFields
            root={root} schema={resolve(root, s)} value={(value[key] as ConfigValues) ?? {}}
            onChange={(next) => set(key, next)} disabled={disabled} choices={choices}
          />
        </details>
      ))}
    </div>
  )
}

interface FieldProps {
  name: string
  root: JsonSchema
  schema: JsonSchema
  value: unknown
  onChange: (value: unknown) => void
  disabled?: boolean
  choices?: string[]
}

function Label({ id, name, schema }: { id: string; name: string; schema: JsonSchema }) {
  return (
    <label htmlFor={id} className="schema-label">
      {schema.title ?? humanize(name)}
    </label>
  )
}

function Help({ schema }: { schema: JsonSchema }) {
  return schema.description ? <p className="muted small schema-help">{schema.description}</p> : null
}

function Field({ name, root, schema, value, onChange, disabled, choices }: FieldProps) {
  const id = useId()
  if (schema.enum) {
    const options = schema.enum
    // Keep the option's original type (960, not "960"): a <select> only yields strings.
    const pick = (raw: string) => options.find((option) => String(option) === raw) ?? raw
    return (
      <div className="schema-field">
        <Label id={id} name={name} schema={schema} />
        <select
          id={id} className="input" disabled={disabled}
          value={String(value ?? schema.default ?? '')} onChange={(e) => onChange(pick(e.target.value))}
        >
          {options.map((option) => <option key={String(option)} value={String(option)}>{option}</option>)}
        </select>
        <Help schema={schema} />
      </div>
    )
  }
  if (schema.type === 'boolean') {
    return (
      <div className="schema-field">
        <label className="checkbox">
          <input
            type="checkbox" checked={Boolean(value ?? schema.default)} disabled={disabled}
            onChange={(e) => onChange(e.target.checked)}
          />
          <span>{schema.title ?? humanize(name)}</span>
        </label>
        <Help schema={schema} />
      </div>
    )
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    return <NumberField id={id} name={name} schema={schema} value={value} onChange={onChange} disabled={disabled} />
  }
  if (schema.type === 'array') {
    const items = resolve(root, schema.items)
    if (items.type === 'object') {
      return (
        <ObjectList
          name={name} schema={schema} items={items} value={(value as ConfigValues[]) ?? []}
          onChange={onChange} disabled={disabled}
        />
      )
    }
    if (items.type === 'string') {
      const selected = (value as string[] | undefined) ?? []
      if (choices && choices.length) {
        const toggle = (label: string) =>
          onChange(selected.includes(label) ? selected.filter((s) => s !== label) : [...selected, label])
        return (
          <fieldset className="schema-field schema-choices">
            <legend className="schema-label">{schema.title ?? humanize(name)}</legend>
            <div className="chip-row">
              {choices.map((label) => (
                <label key={label} className={`chip ${selected.includes(label) ? 'chip-on' : ''}`}>
                  <input
                    type="checkbox" checked={selected.includes(label)} disabled={disabled}
                    onChange={() => toggle(label)}
                  />
                  {label}
                </label>
              ))}
            </div>
            <Help schema={schema} />
          </fieldset>
        )
      }
      return (
        <div className="schema-field">
          <Label id={id} name={name} schema={schema} />
          <input
            id={id} className="input" disabled={disabled} value={selected.join(', ')}
            placeholder="comma separated"
            onChange={(e) => onChange(e.target.value.split(',').map((s) => s.trim()).filter(Boolean))}
          />
          <Help schema={schema} />
        </div>
      )
    }
  }
  return (
    <div className="schema-field">
      <Label id={id} name={name} schema={schema} />
      <input
        id={id} className="input" disabled={disabled} value={String(value ?? schema.default ?? '')}
        onChange={(e) => onChange(e.target.value)}
      />
      <Help schema={schema} />
    </div>
  )
}

function NumberField({ id, name, schema, value, onChange, disabled }: Omit<FieldProps, 'root'> & { id: string }) {
  const integer = schema.type === 'integer'
  const min = schema.minimum ?? schema.exclusiveMinimum
  const max = schema.maximum ?? schema.exclusiveMaximum
  const step = schema.multipleOf ?? (integer ? 1 : min !== undefined && max !== undefined && max - min <= 2 ? 0.01 : 0.1)
  const [text, setText] = useState<string | null>(null)
  const current = (value ?? schema.default) as number | undefined

  const commit = (raw: string) => {
    let next = Number(raw)
    if (!Number.isFinite(next)) return
    if (integer) next = Math.round(next)
    if (schema.multipleOf) next = Math.round(next / schema.multipleOf) * schema.multipleOf
    if (min !== undefined) next = Math.max(min, next)
    if (max !== undefined) next = Math.min(max, next)
    onChange(Number(next.toFixed(6)))
  }

  return (
    <div className="schema-field">
      <div className="schema-number-head">
        <Label id={id} name={name} schema={schema} />
        <input
          id={id} type="number" className="input schema-number" disabled={disabled} step={step}
          value={text ?? (current ?? '')}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            if (text !== null) commit(text)
            setText(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
      </div>
      {min !== undefined && max !== undefined && (
        <input
          type="range" className="schema-range" min={min} max={max} step={step} disabled={disabled}
          value={current ?? min} aria-label={`${schema.title ?? humanize(name)} slider`}
          onChange={(e) => commit(e.target.value)}
        />
      )}
      <Help schema={schema} />
    </div>
  )
}

function ObjectList({
  name, schema, items, value, onChange, disabled,
}: {
  name: string
  schema: JsonSchema
  items: JsonSchema
  value: ConfigValues[]
  onChange: (value: unknown) => void
  disabled?: boolean
}) {
  const keys = Object.keys(items.properties ?? {})
  const update = (index: number, key: string, next: string) =>
    onChange(value.map((row, i) => (i === index ? { ...row, [key]: next } : row)))
  return (
    <div className="schema-field">
      <span className="schema-label">{schema.title ?? humanize(name)}</span>
      <Help schema={schema} />
      <table className="table schema-rows">
        <thead>
          <tr>
            {keys.map((key) => <th key={key}>{items.properties?.[key]?.title ?? humanize(key)}</th>)}
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {value.map((row, index) => (
            <tr key={index}>
              {keys.map((key) => (
                <td key={key}>
                  <input
                    className="input" value={String(row[key] ?? '')} disabled={disabled}
                    aria-label={`${humanize(key)} ${index + 1}`}
                    onChange={(e) => update(index, key, e.target.value)}
                  />
                </td>
              ))}
              <td>
                <button
                  type="button" className="btn btn-ghost small" disabled={disabled}
                  onClick={() => onChange(value.filter((_, i) => i !== index))}
                >
                  Remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div>
        <button
          type="button" className="btn btn-secondary small" disabled={disabled}
          onClick={() => onChange([...value, Object.fromEntries(keys.map((k) => [k, '']))])}
        >
          Add row
        </button>
      </div>
    </div>
  )
}

/* eslint-disable react/prop-types -- internal component props; JS codebase does not use PropTypes */
// Two editors shared by COD → Customize's "COD fee" and "Partial COD" sections:
// rows by order value (RangesField) and rules by product / collection (RulesField).
import { BlockStack, InlineStack, Text, TextField, Select, Button, Card } from '@shopify/polaris';
import { DeleteIcon } from '@shopify/polaris-icons';
import { RefPicker } from './ShippingSections';

/**
 * Rows { from, to, type, value } (text values). A row covers from <= value < to;
 * empty "Up to" = and above. `flatType` is the row type for a plain amount
 * ('flat' for the fee, 'fixed' for the advance).
 */
export function RangesField({ title, help, rows, onChange, currency, error, flatType, valueLabel, percentMax, max }) {
  const update = (i, patch) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <BlockStack gap="200">
      <Text as="h3" variant="headingSm">{title}</Text>
      <Text as="p" variant="bodySm" tone="subdued">{help}</Text>
      {rows.map((r, i) => (
        <InlineStack key={i} gap="200" blockAlign="end" wrap={false}>
          <div style={{ flex: 1, minWidth: 0 }}><TextField label="From" type="number" min={0} prefix={currency} value={r.from} onChange={(v) => update(i, { from: v })} placeholder="0" autoComplete="off" /></div>
          <div style={{ flex: 1, minWidth: 0 }}><TextField label="Up to" type="number" min={0} prefix={currency} value={r.to} onChange={(v) => update(i, { to: v })} placeholder="and above" autoComplete="off" /></div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Select label={`${valueLabel} type`} options={[{ label: `Flat ${currency}`, value: flatType }, { label: '% of order', value: 'percent' }]} value={r.type} onChange={(v) => update(i, { type: v })} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <TextField label={valueLabel} type="number" min={0} max={r.type === 'percent' ? percentMax : undefined} prefix={r.type === 'percent' ? undefined : currency} suffix={r.type === 'percent' ? '%' : undefined} value={r.value} onChange={(v) => update(i, { value: v })} placeholder="0" autoComplete="off" />
          </div>
          <Button icon={DeleteIcon} variant="plain" tone="critical" accessibilityLabel={`Remove range ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))} />
        </InlineStack>
      ))}
      {error ? <Text as="p" variant="bodySm" tone="critical">{error}</Text> : null}
      <InlineStack><Button disabled={rows.length >= max} onClick={() => onChange([...rows, { from: rows.length ? (rows[rows.length - 1].to || '') : '', to: '', type: flatType, value: '' }])}>Add a range</Button></InlineStack>
    </BlockStack>
  );
}

/**
 * Rules { …, products, collections }. `kind` 'fee' = one flat amount in
 * `fee`; 'advance' = `type` (fixed | percent) + `value`.
 */
export function RulesField({ title, help, note, rules, onChange, currency, error, kind, addLabel, pickMax, percentMax }) {
  const update = (i, patch) => onChange(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const blank = kind === 'fee' ? { fee: '', products: [], collections: [] } : { type: 'fixed', value: '', products: [], collections: [] };
  return (
    <BlockStack gap="200">
      <Text as="h3" variant="headingSm">{title}</Text>
      <Text as="p" variant="bodySm" tone="subdued">{help}</Text>
      {rules.map((r, i) => (
        <Card key={i}>
          <BlockStack gap="200">
            <InlineStack align="space-between" blockAlign="end" gap="200">
              {kind === 'fee' ? (
                <div style={{ width: 180 }}><TextField label={`Fee for rule ${i + 1}`} type="number" min={0} prefix={currency} value={r.fee} onChange={(v) => update(i, { fee: v })} placeholder="0" autoComplete="off" /></div>
              ) : (
                <InlineStack gap="200" blockAlign="end">
                  <div style={{ width: 150 }}><Select label={`Advance type for rule ${i + 1}`} options={[{ label: `Flat ${currency}`, value: 'fixed' }, { label: '% of order', value: 'percent' }]} value={r.type} onChange={(v) => update(i, { type: v })} /></div>
                  <div style={{ width: 150 }}>
                    <TextField label={`Advance for rule ${i + 1}`} type="number" min={0} max={r.type === 'percent' ? percentMax : undefined} prefix={r.type === 'percent' ? undefined : currency} suffix={r.type === 'percent' ? '%' : undefined} value={r.value} onChange={(v) => update(i, { value: v })} placeholder="0" autoComplete="off" />
                  </div>
                </InlineStack>
              )}
              <Button icon={DeleteIcon} variant="plain" tone="critical" accessibilityLabel={`Remove rule ${i + 1}`} onClick={() => onChange(rules.filter((_, j) => j !== i))} />
            </InlineStack>
            <RefPicker type="product" value={r.products} max={pickMax.products} onChange={(products) => update(i, { products })} />
            <RefPicker type="collection" value={r.collections} max={pickMax.collections} onChange={(collections) => update(i, { collections })} />
          </BlockStack>
        </Card>
      ))}
      {error ? <Text as="p" variant="bodySm" tone="critical">{error}</Text> : null}
      <InlineStack><Button disabled={rules.length >= pickMax.rules} onClick={() => onChange([...rules, blank])}>{addLabel}</Button></InlineStack>
      {note ? <Text as="p" variant="bodySm" tone="subdued">{note}</Text> : null}
    </BlockStack>
  );
}

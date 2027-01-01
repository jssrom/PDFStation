import { useState, type ChangeEventHandler, type ComponentProps } from 'react';

interface NumberInputProps extends Omit<ComponentProps<'input'>, 'type' | 'value' | 'onChange'> {
  readonly value: number | string;
  readonly onChange: ChangeEventHandler<HTMLInputElement>;
}

/**
 * A box for a number that leaves what is typed alone until the person is done. The panels keep a number within
 * its limits with every key, and shown at once, the "5" of "50" became the smallest number allowed, 10, and then "100".
 */
export function NumberInput({ value, onChange, onBlur, ...rest }: NumberInputProps) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <input
      {...rest}
      type="number"
      value={typed ?? value}
      onChange={(e) => { setTyped(e.target.value); onChange(e); }}
      onBlur={(e) => { setTyped(null); onBlur?.(e); }}
    />
  );
}

import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// "ADR 0009" has to name one record: two files once carried that number (#767).
const files = readdirSync(new URL('../docs/adr/', import.meta.url));

describe('docs/adr', () => {
  it('gives every record a number of its own', () => {
    const byNumber = Object.groupBy(
      files.filter((file) => /^\d+-/.test(file)),
      (file) => Number.parseInt(file, 10),
    );

    expect(Object.keys(byNumber).length).toBeGreaterThan(0);
    expect(Object.values(byNumber).filter((names) => names.length > 1)).toEqual([]);
  });
});

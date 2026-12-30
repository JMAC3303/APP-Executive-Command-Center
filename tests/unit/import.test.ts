import { expect, it, vi } from 'vitest'
vi.mock('../../src/core.tsx', () => ({})); vi.mock('../../src/records.tsx', () => ({})); vi.mock('../../src/widgets.tsx', () => ({})); vi.mock('../../src/scenario.tsx', () => ({}))
const { parseCsv, toAmount, toDate } = await import('../../src/pages.tsx')
it('reads quoted commas, quotes, line breaks and a byte order mark', () => expect(parseCsv('\ufeffa,b\r\n"x, ""y""","1\n2"\r\n\r\n')).toEqual([['a', 'b'], ['x, "y"', '1\n2']]))
it('accepts US and ISO dates and refuses impossible ones', () => { expect(toDate('1/5/2027')).toBe('2027-01-05'); expect(toDate('2027-01-05')).toBe('2027-01-05'); expect(toDate('2/30/2027')).toBeNull(); expect(toDate('')).toBeNull() })
it('reads money and never turns blanks into zero', () => { expect(toAmount('$1,200.50')).toBe(1200.5); expect(toAmount('(40)')).toBe(-40); expect(toAmount(' ')).toBeNull(); expect(toAmount('n/a')).toBeNull() })

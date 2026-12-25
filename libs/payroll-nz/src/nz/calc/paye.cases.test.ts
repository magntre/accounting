import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDate } from '../../run/dates.ts';
import { parseNzd } from '../../run/money.ts';
import type { PayFrequency } from '../rules/paye.ts';
import { deductionsFor } from './paye.ts';
import { parseTaxCode } from './tax-code.ts';

function check(payDate: string, frequency: PayFrequency, code: string, gross: string, paye: string, studentLoan = '0') {
  const found = deductionsFor({
    payDate: parseDate(payDate),
    frequency,
    taxCode: parseTaxCode(code),
    gross: parseNzd(gross),
  });
  assert.deepEqual(
    [found.paye, found.studentLoan],
    [parseNzd(paye), parseNzd(studentLoan)],
    `${payDate} ${frequency} ${code} ${gross}`,
  );
}

const periods = [
  { payDate: '2027-04-01', frequency: 'weekly', gross: '926.28', mainLoan: '55.44', secondaryLoan: '111.12' },
  { payDate: '2027-04-15', frequency: 'fortnightly', gross: '1852.56', mainLoan: '110.88', secondaryLoan: '222.24' },
  { payDate: '2027-05-17', frequency: 'monthly', gross: '4013.88', mainLoan: '240.28', secondaryLoan: '481.56' },
  { payDate: '2027-06-17', frequency: 'four-weekly', gross: '3705.12', mainLoan: '221.88', secondaryLoan: '444.60' },
] as const;

const payeByCode = {
  M: ['158.04', '316.08', '684.84', '632.16'],
  ME: ['148.04', '296.08', '641.50', '592.16'],
  SB: ['114.17', '228.35', '494.80', '456.82'],
  S: ['178.99', '357.99', '775.71', '716.17'],
  SH: ['294.74', '589.49', '1277.33', '1179.30'],
  ST: ['322.52', '645.05', '1397.72', '1290.45'],
  SA: ['378.08', '756.17', '1638.50', '1512.75'],
  ND: ['433.64', '867.29', '1879.28', '1735.05'],
} as const;

test('CASE V0.8 (09 December 2026) section 3.1, pages 4-5: every handled tax code and pay frequency', () => {
  for (const [code, amounts] of Object.entries(payeByCode)) {
    for (const [index, { payDate, frequency, gross, mainLoan, secondaryLoan }] of periods.entries()) {
      const paye = amounts[index]!;
      check(payDate, frequency, code, gross, paye);
      if (code === 'ND') continue;
      check(payDate, frequency, `${code} SL`, gross, paye, code.startsWith('M') ? mainLoan : secondaryLoan);
    }
  }
});

test('CASE V0.8 section 3.2, pages 11-13: the pay date picks the tax year', () => {
  for (const [payDate, paye] of [
    ['2027-03-02', '2015.70'],
    ['2027-03-18', '2015.70'],
    ['2027-04-01', '2023.06'],
    ['2027-04-16', '2023.06'],
  ] as const) {
    check(payDate, 'fortnightly', 'M', '6961.53', paye);
  }
});

test('CASE V0.8 section 3.3, pages 13-14: both sides of each tax threshold and the levy maximum', () => {
  for (const [payDate, frequency, cases] of [
    [
      '2027-12-03',
      'weekly',
      [
        ['300.00', '36.99'],
        ['300.01', '36.99'],
        ['1028.84', '177.87'],
        ['1028.87', '177.88'],
        ['1501.92', '328.45'],
        ['1501.94', '328.45'],
        ['3081.62', '878.66'],
        ['3081.65', '878.66'],
        ['3461.53', '1004.03'],
        ['3461.55', '1004.03'],
      ],
    ],
    [
      '2027-12-10',
      'fortnightly',
      [
        ['600.00', '73.98'],
        ['600.03', '73.98'],
        ['2057.69', '355.74'],
        ['2057.74', '355.76'],
        ['3003.84', '656.90'],
        ['3003.88', '656.90'],
        ['6163.24', '1757.32'],
        ['6163.85', '1757.52'],
        ['6923.07', '2008.06'],
        ['6923.11', '2008.06'],
      ],
    ],
    [
      '2027-12-24',
      'four-weekly',
      [
        ['1200.00', '147.96'],
        ['1200.07', '147.96'],
        ['4115.38', '711.48'],
        ['4115.47', '711.52'],
        ['6007.69', '1313.80'],
        ['6007.76', '1313.80'],
        ['12326.44', '3514.60'],
        ['12326.56', '3514.64'],
        ['13846.15', '4016.12'],
        ['13846.23', '4016.12'],
      ],
    ],
    [
      '2027-12-24',
      'monthly',
      [
        ['1300.00', '160.29'],
        ['1300.08', '160.29'],
        ['4458.33', '770.77'],
        ['4458.42', '770.81'],
        ['6508.33', '1423.28'],
        ['6508.41', '1423.28'],
        ['13353.69', '3807.52'],
        ['13353.77', '3807.52'],
        ['15000.00', '4350.79'],
        ['15000.08', '4350.79'],
      ],
    ],
  ] as const) {
    for (const [gross, paye] of cases) check(payDate, frequency, 'M', gross, paye);
  }
});

test('IR335 (September 2026) worked examples, pages 20, 24 and 28', () => {
  check('2026-06-05', 'weekly', 'M SL', '600', '94.50', '16.32');
  check('2026-06-05', 'weekly', 'M', '800', '133.00');
  check('2026-06-05', 'weekly', 'M', '880', '148.40');
  const rama = deductionsFor({
    payDate: parseDate('2026-06-05'),
    frequency: 'fortnightly',
    taxCode: parseTaxCode('M SL'),
    gross: parseNzd('1700'),
  });
  assert.deepEqual(rama.studentLoan, parseNzd('92.64'));
});

test('IR335 (September 2026) pages 10 and 13: flat rates for 2026-27', () => {
  for (const [code, paye] of [
    ['SB', '122.50'],
    ['S', '192.50'],
    ['SH', '317.50'],
    ['ST', '347.50'],
    ['SA', '407.50'],
    ['ND', '467.50'],
  ] as const) {
    check('2026-06-05', 'weekly', code, '1000.99', paye);
  }
});

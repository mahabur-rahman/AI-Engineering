import { StructuredSchemaRegistryService } from './structured-schema-registry.service';
import { StructuredOutputValidationService } from './structured-output-validation.service';

describe('StructuredOutputValidationService', () => {
  let validation: StructuredOutputValidationService;

  beforeEach(() => {
    validation = new StructuredOutputValidationService(
      new StructuredSchemaRegistryService(),
    );
  });

  it('validates customer fields and allows an omitted optional phone', () => {
    const result = validation.validate('customer-information', {
      id: 'cust-1',
      name: ' Mina ',
      email: 'mina@example.com',
      phone: null,
      status: 'active',
      createdAt: '2026-12-13T10:00:00Z',
    });
    expect(result).toMatchObject({ valid: true, data: { name: ' Mina ' } });
  });

  it('rejects missing fields, email, date, enum, and extra properties', () => {
    const result = validation.validate('customer-information', {
      id: 'c1',
      name: 'Mina',
      email: 'bad-email',
      status: 'blocked',
      createdAt: 'not-a-date',
      unexpected: true,
    });
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(
        result.errors.map((entry: { path: string }) => entry.path),
      ).toEqual(
        expect.arrayContaining([
          'email',
          'status',
          'createdAt',
          'unexpected',
        ]) as unknown,
      );
    }
  });

  it('validates nested invoice arrays and monetary business arithmetic', () => {
    const good = {
      invoiceNumber: 'INV-1',
      customerName: 'Mina',
      invoiceDate: '2026-12-01',
      dueDate: '2026-12-31',
      currency: 'USD',
      subtotal: 20,
      tax: 2,
      total: 22,
      lineItems: [
        { description: 'Widget', quantity: 2, unitPrice: 10, amount: 20 },
      ],
    };
    expect(validation.validate('invoice-extraction', good).valid).toBe(true);
    const bad = validation.validate('invoice-extraction', {
      ...good,
      total: 23,
      dueDate: '2026-11-30',
    });
    expect(bad.valid).toBe(false);
    if (!bad.valid) {
      expect(bad.layer).toBe('business_validation_error');
      expect(bad.errors.map((entry: { code: string }) => entry.code)).toEqual(
        expect.arrayContaining(['total_mismatch', 'date_order']) as unknown,
      );
    }
  });

  it('rejects invalid quantity, negative values, and an unrecognized currency', () => {
    const result = validation.validate('invoice-extraction', {
      invoiceNumber: 'INV-1',
      customerName: 'Mina',
      invoiceDate: '2026-12-01',
      dueDate: '2026-12-31',
      currency: 'ZZZ',
      subtotal: -1,
      tax: 0,
      total: 0,
      lineItems: [{ description: 'x', quantity: 0, unitPrice: 1, amount: 1 }],
    });
    expect(result.valid).toBe(false);
    const unknownCurrency = validation.validate('invoice-extraction', {
      invoiceNumber: 'INV-1',
      customerName: 'Mina',
      invoiceDate: '2026-12-01',
      dueDate: '2026-12-31',
      currency: 'ZZZ',
      subtotal: 2,
      tax: 0,
      total: 2,
      lineItems: [{ description: 'x', quantity: 2, unitPrice: 1, amount: 2 }],
    });
    expect(unknownCurrency.valid).toBe(false);
    if (!unknownCurrency.valid) {
      expect(unknownCurrency.layer).toBe('business_validation_error');
      expect(unknownCurrency.errors[0].code).toBe('unrecognized_currency');
    }
  });

  it('validates nested support fields and enum choices', () => {
    expect(
      validation.validate('support-ticket-classification', {
        category: 'billing',
        priority: 'urgent',
        sentiment: 'negative',
        summary: 'Refund has not arrived.',
        requiresHumanReview: true,
      }).valid,
    ).toBe(true);
    expect(
      validation.validate('support-ticket-classification', {
        category: 'unknown',
        priority: 'urgent',
        sentiment: 'negative',
        summary: 'Issue',
        requiresHumanReview: false,
      }).valid,
    ).toBe(false);
  });

  it('checks sales score and qualification business policy', () => {
    const lead = {
      leadName: 'Ari',
      company: 'Northwind',
      email: 'ari@example.com',
      score: 82,
      qualification: 'qualified',
      reasons: ['Budget confirmed'],
      recommendedNextStep: 'Schedule a call',
    };
    expect(validation.validate('sales-lead-qualification', lead).valid).toBe(
      true,
    );
    const mismatched = validation.validate('sales-lead-qualification', {
      ...lead,
      score: 40,
    });
    expect(mismatched.valid).toBe(false);
    if (!mismatched.valid)
      expect(mismatched.layer).toBe('business_validation_error');
  });

  it('rejects dangerous keys, excessive depth, long strings, and oversized values', () => {
    expect(() =>
      validation.assertSafeValue(JSON.parse('{"__proto__":{"polluted":true}}')),
    ).toThrow('prohibited property');
    let nested: unknown = 'end';
    for (let index = 0; index < 35; index++) nested = { child: nested };
    expect(() => validation.assertSafeValue(nested)).toThrow('nesting depth');
    expect(() => validation.assertSafeValue('x'.repeat(16_001))).toThrow(
      'length limit',
    );
    expect(() => validation.assertSafeValue('x'.repeat(64_001))).toThrow(
      '64000-byte limit',
    );
  });
});

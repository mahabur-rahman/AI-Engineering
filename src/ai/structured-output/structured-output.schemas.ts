import { z } from 'zod';

// Keep plain-text fields compatible with Ollama's JSON-Schema-to-grammar
// conversion, which requires provider-side patterns to be anchored.
const boundedText = (max = 2_000) => z.string().min(1).max(max);
const money = z.number().finite().min(0).max(1_000_000_000_000);

export const CustomerInformationSchema = z
  .object({
    id: boundedText(120),
    name: boundedText(200),
    email: z.email().max(254),
    phone: z.string().trim().max(40).nullable().optional(),
    status: z.enum(['active', 'inactive', 'pending']),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .strict();

export const InvoiceLineItemSchema = z
  .object({
    description: boundedText(500),
    quantity: z.number().finite().positive().max(1_000_000),
    unitPrice: money,
    amount: money,
  })
  .strict();

export const InvoiceExtractionV1Schema = z
  .object({
    invoiceNumber: boundedText(120),
    customerName: boundedText(200),
    invoiceDate: z.iso.date(),
    dueDate: z.iso.date(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    subtotal: money,
    tax: money,
    total: money,
    lineItems: z.array(InvoiceLineItemSchema).min(1).max(500),
  })
  .strict();

export const SupportTicketClassificationSchema = z
  .object({
    category: z.enum(['billing', 'technical', 'account', 'shipping', 'other']),
    priority: z.enum(['low', 'normal', 'high', 'urgent']),
    sentiment: z.enum(['positive', 'neutral', 'negative']),
    summary: boundedText(1_000),
    requiresHumanReview: z.boolean(),
  })
  .strict();

export const SalesLeadQualificationSchema = z
  .object({
    leadName: boundedText(200),
    company: boundedText(200),
    email: z.email().max(254),
    score: z.number().finite().int().min(0).max(100),
    qualification: z.enum(['qualified', 'nurture', 'unqualified']),
    reasons: z.array(boundedText(500)).min(1).max(20),
    recommendedNextStep: boundedText(1_000),
  })
  .strict();

export const StructuredSchemaDefinitions = {
  customerInformation: {
    id: 'customer-information',
    name: 'Customer Information',
    version: 1,
    description: 'Normalized customer profile extracted from supplied data.',
    zodSchema: CustomerInformationSchema,
  },
  invoiceExtraction: {
    id: 'invoice-extraction',
    name: 'Invoice Extraction',
    version: 1,
    description: 'Invoice fields and line items extracted from supplied data.',
    zodSchema: InvoiceExtractionV1Schema,
  },
  supportTicket: {
    id: 'support-ticket-classification',
    name: 'Support Ticket Classification',
    version: 1,
    description: 'Classification fields for one support ticket.',
    zodSchema: SupportTicketClassificationSchema,
  },
  salesLead: {
    id: 'sales-lead-qualification',
    name: 'Sales Lead Qualification',
    version: 1,
    description: 'Qualification data for one sales lead.',
    zodSchema: SalesLeadQualificationSchema,
  },
} as const;

export type CustomerInformation = z.infer<typeof CustomerInformationSchema>;
export type InvoiceExtractionV1 = z.infer<typeof InvoiceExtractionV1Schema>;
export type InvoiceLineItem = z.infer<typeof InvoiceLineItemSchema>;
export type SupportTicketClassification = z.infer<
  typeof SupportTicketClassificationSchema
>;
export type SalesLeadQualification = z.infer<
  typeof SalesLeadQualificationSchema
>;

export type StructuredSchemaId =
  (typeof StructuredSchemaDefinitions)[keyof typeof StructuredSchemaDefinitions]['id'];

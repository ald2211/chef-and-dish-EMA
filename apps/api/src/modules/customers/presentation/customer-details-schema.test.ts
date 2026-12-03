import { expect, it } from 'vitest';
import { customerDetailsSchema } from './customer-details-schema.js';

it('requires a nonblank name and an international phone number for customer writes', () => {
  expect(customerDetailsSchema.safeParse({ name: 'Riverside' }).success).toBe(false);
  expect(customerDetailsSchema.safeParse({ name: '   ', phone: '+442079460958' }).success).toBe(false);
  expect(customerDetailsSchema.safeParse({ name: 'Riverside', phone: '020 7946 0958' }).success).toBe(false);
  expect(customerDetailsSchema.parse({ name: '  Riverside  ', phone: '  +442079460958  ' })).toEqual({
    name: 'Riverside', phone: '+442079460958'
  });
});

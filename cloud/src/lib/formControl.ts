import type { Control, FieldValues } from 'react-hook-form';

/**
 * Zod transforms Cloudscape's string inputs into numbers, so a form's transformed-values generic
 * differs from its field-values generic. The control object is identical at runtime; this narrows
 * it back to the field-values shape the Cloudscape bindings expect.
 */
export function fieldControl<T extends FieldValues, TTransformed>(
  control: Control<T, unknown, TTransformed>,
): Control<T> {
  return control as unknown as Control<T>;
}
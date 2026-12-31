export function CustomerFieldError({ field, error }: { field: string; error?: string }) {
  return error ? <small className="field-error-message" id={`${field}-error`} role="alert">{error}</small> : null;
}

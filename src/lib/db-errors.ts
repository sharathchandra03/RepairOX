/** Shared Supabase / PostgREST error classifiers (schema-drift resilience). */
type DbError = { code?: string; message?: string } | null;

/** The table does not exist yet (migration not applied). */
export function isMissingTableError(err: DbError): boolean {
  if (!err) return false;
  return err.code === "42P01" || /relation .* does not exist/i.test(err.message ?? "");
}

/** A column does not exist yet (optional migration not applied). */
export function isUndefinedColumnError(err: DbError): boolean {
  if (!err) return false;
  return (
    err.code === "42703" ||
    err.code === "PGRST204" ||
    /column .* does not exist|could not find the .* column/i.test(err.message ?? "")
  );
}

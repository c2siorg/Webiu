/**
 * Returns true when an upstream HTTP error carries a 404 Not Found status.
 */
export function isHttpNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('response' in error)) {
    return false;
  }
  const response = (error as { response?: unknown }).response;
  return (
    typeof response === 'object' &&
    response !== null &&
    'status' in response &&
    (response as { status?: unknown }).status === 404
  );
}

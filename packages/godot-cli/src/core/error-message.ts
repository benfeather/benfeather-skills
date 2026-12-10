/**
 * What a thrown value says: an error's message, or anything else as text.
 *
 * @param error - The value a catch received.
 * @returns Its message.
 */
export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

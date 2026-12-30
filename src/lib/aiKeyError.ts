/** Errors the user can fix by adding their own AI key (texts from the server's getMissingAiKeyMessage). */
export function isMissingAiKeyError(message: string): boolean {
  return message.includes('API key is not configured') || message.includes('shared AI key is limited');
}

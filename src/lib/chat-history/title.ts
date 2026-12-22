export function conversationTitle(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  // Limit by code point so a title cannot end in half of a surrogate pair.
  return Array.from(text.trim()).slice(0, 256).join('') || null;
}

export function titleFromUserMessage(content: unknown): string | null {
  if (!Array.isArray(content)) return null;
  const text = content
    .filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join(' ');
  return conversationTitle(text);
}

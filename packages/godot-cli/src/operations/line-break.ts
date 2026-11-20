/** The line break the text uses: CRLF when it has one, else LF. */
export const lineBreak = (text: string): string => (text.includes('\r\n') ? '\r\n' : '\n')

/**
 * A file sent to ChatGPT with a prompt, the way a person attaches a saved page: the words go in the message box and
 * the long material (a whole application page, the CV) goes in the file, so nothing is cut to fit the box.
 *
 * The file travels inside the prompt string, after a marker line, so the job store, the request id and the chunked
 * hand-over to the ChatGPT tab need no second channel. The ChatGPT page script splits it off and attaches it; the
 * API transport, which has no attachments, reads it inline.
 */
export interface AttachedFile {
  name: string;
  text: string;
}
export const ATTACH_OPEN = '\n<<<REFERRAL_SCOUT_ATTACHED_FILE ';
export const withAttachment = (prompt: string, file: AttachedFile): string => `${prompt}${ATTACH_OPEN}${file.name}\n${file.text}`;
/** For a transport without attachments: the file's text follows the prompt under its name. */
export const inlineAttachment = (prompt: string): string => {
  const at = prompt.indexOf(ATTACH_OPEN);
  if (at < 0) return prompt;
  const rest = prompt.slice(at + ATTACH_OPEN.length);
  const nl = rest.indexOf('\n');
  return `${prompt.slice(0, at)}\n\nATTACHED FILE ${rest.slice(0, nl).trim()}:\n${rest.slice(nl + 1)}`;
};

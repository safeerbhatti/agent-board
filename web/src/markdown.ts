import { marked } from 'marked';
import DOMPurify from 'dompurify';
/** Agents and notes can contain anything: always sanitise before inserting HTML. */
export const safeMarkdown = (md: string) => DOMPurify.sanitize(marked.parse(md, { async: false }) as string);

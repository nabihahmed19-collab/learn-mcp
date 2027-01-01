export type Passage = { line: number; content: string };

export const MAX_DOCUMENT = 20_000;
export const MAX_RULES = 100;
export const MAX_RULE = 1_000;

/** A problem with the document that its author can fix. */
export class BadDocument extends Error {}

/**
 * One passage per numbered rule ("3. ..."). `line` is where the rule starts, so an answer can cite
 * it. Lines below a rule belong to it, because an exception without its rule would mislead.
 * A blank line or a heading ends a rule.
 */
export function splitPolicy(text: string): Passage[] {
	if (text.length > MAX_DOCUMENT) {
		throw new BadDocument(`The document has ${text.length} characters, and the most is ${MAX_DOCUMENT}. Split it into smaller documents.`);
	}
	const passages: Passage[] = [];
	let open = false;
	for (const [index, raw] of text.split(/\r?\n/).entries()) {
		const line = raw.trim();
		if (/^\d+[.)]\s+\S/.test(line)) {
			passages.push({ line: index + 1, content: line });
			open = true;
		} else if (line === "" || line.startsWith("#")) {
			open = false;
		} else if (open) {
			passages.at(-1)!.content += ` ${line}`;
		} else if (passages.length > 0) {
			// Dropping text silently would lose a rule without anybody noticing.
			throw new BadDocument(`Line ${index + 1} belongs to no rule. Start each rule with its number, such as "4. ...".`);
		}
	}
	if (passages.length === 0) throw new BadDocument('No rules found. Write each rule on its own line, starting with its number, such as "1. ...".');
	if (passages.length > MAX_RULES) throw new BadDocument(`The document has ${passages.length} rules, and the most is ${MAX_RULES}. Split it into smaller documents.`);
	const long = passages.find((passage) => passage.content.length > MAX_RULE);
	if (long) throw new BadDocument(`The rule on line ${long.line} has more than ${MAX_RULE} characters. Split it into shorter rules.`);
	return passages;
}

/** The title goes in too: "At most 5%" alone doesn't say that it is about discounts. */
export const textToEmbed = (title: string, passage: Passage) => `${title}: ${passage.content}`;

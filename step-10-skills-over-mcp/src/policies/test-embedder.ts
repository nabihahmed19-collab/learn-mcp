// A small made-up embedder for tests and CI: the same text always gives the same vector, with no
// network and no login. It counts words, so it knows no meaning beyond the short list below. It
// proves that the search code works, and says nothing about how good the real model is.

const IGNORED = new Set("a an and any are as at be by can do does for from how i if in is it its may must my no not of on or our than that the their them they this to up us we what when which who will with without you your".split(" "));

/** Words that count as the same word. */
const SAME: Record<string, string> = {
	off: "discount", cheaper: "discount", rebate: "discount", reduction: "discount",
	client: "customer", buyer: "customer", shop: "customer",
	refund: "return", back: "return", broken: "damaged",
	owe: "credit", pay: "payment", paid: "payment", paying: "payment", overdue: "late",
	boss: "manager", approval: "approve", opened: "open",
};

const stem = (word: string) => (word.length > 3 ? word.replace(/(ies)$/, "y").replace(/(ing|ed|s)$/, "") : word);
const canonical = (word: string) => stem(SAME[word] ?? SAME[stem(word)] ?? word);

/** FNV-1a: a short, well-known way to turn a word into a number. */
function hash(word: string): number {
	let value = 0x811c9dc5;
	for (const char of word) value = Math.imul(value ^ char.codePointAt(0)!, 0x01000193) >>> 0;
	return value;
}

export function testEmbed(text: string, dimensions: number): number[] {
	const vector = new Array<number>(dimensions).fill(0);
	const words = (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => !IGNORED.has(word));
	for (const word of words) vector[hash(canonical(word)) % dimensions]! += 1;
	// A vector of zeros has no direction, so its distance to anything is not a number.
	if (words.length === 0) vector[0] = 1;
	const length = Math.hypot(...vector);
	return vector.map((value) => value / length);
}

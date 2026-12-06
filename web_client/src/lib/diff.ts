/** Wort-Diff (LCS) für den Vergleich von Übersetzungsfassungen. */

export type DiffOp = { type: 'same' | 'add' | 'del'; text: string };

/** Zerlegt in Wörter, Leerraum und HTML-Tags (Tags bleiben als ein Token). */
function tokenize(s: string): string[] {
	return s.match(/<[^>]+>|\s+|[^\s<]+/g) ?? [];
}

export function diffWords(a: string, b: string): DiffOp[] {
	if (a === b) return a ? [{ type: 'same', text: a }] : [];
	const x = tokenize(a);
	const y = tokenize(b);

	// Gemeinsamen Anfang/Ende abschneiden → LCS nur auf dem geänderten Kern
	let pre = 0;
	while (pre < x.length && pre < y.length && x[pre] === y[pre]) pre++;
	let suf = 0;
	while (suf < x.length - pre && suf < y.length - pre && x[x.length - 1 - suf] === y[y.length - 1 - suf]) suf++;
	const xm = x.slice(pre, x.length - suf);
	const ym = y.slice(pre, y.length - suf);

	const ops: DiffOp[] = [];
	const push = (type: DiffOp['type'], text: string) => {
		const last = ops[ops.length - 1];
		if (last && last.type === type) last.text += text;
		else ops.push({ type, text });
	};
	if (pre) push('same', x.slice(0, pre).join(''));

	const n = xm.length;
	const m = ym.length;
	if (n * m > 4_000_000) {
		// Sehr große Änderung: grob als „alles ersetzt“ darstellen statt den Browser zu blockieren
		if (n) push('del', xm.join(''));
		if (m) push('add', ym.join(''));
	} else {
		const w = m + 1;
		const dp = new Uint32Array((n + 1) * w);
		for (let i = n - 1; i >= 0; i--) {
			for (let j = m - 1; j >= 0; j--) {
				dp[i * w + j] = xm[i] === ym[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
			}
		}
		let i = 0;
		let j = 0;
		while (i < n && j < m) {
			if (xm[i] === ym[j]) {
				push('same', xm[i]);
				i++;
				j++;
			} else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) push('del', xm[i++]);
			else push('add', ym[j++]);
		}
		while (i < n) push('del', xm[i++]);
		while (j < m) push('add', ym[j++]);
	}

	if (suf) push('same', x.slice(x.length - suf).join(''));
	return ops;
}

// Only fields deliberately listed here can cross the export boundary.
export function redactReview(text) {
    return String(text || '')
        .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/gi, '[redacted key]')
        .replace(/data:(?:image|audio)\/[^\s)]+/gi, '[media removed]')
        .replace(/\b[a-z][a-z\d+.-]{0,31}:\/\/[^/\s@:]+:[^/\s@]+@/gi, '[redacted login]@')
        .replace(/\b(?:authorization|password|passwd|api[ _-]?key|(?:client[ _-]?)?secret|(?:access[ _-]?)?token)["']?[^\S\r\n]*[:=]\s*\S[^\n\r]*/gi, '[redacted credential]')
        // Basic auth encodes user:password. Keep prose such as "basic requirements".
        .replace(/\bbasic[ \t]+([a-z\d+/]+={0,2})/gi, (match, value) => {
            try { return atob(value).includes(':') ? '[redacted credential]' : match; } catch { return match; }
        })
        .replace(/\b(?:bearer[ \t]+|sk-|gsk_|fai_|AIza|gh[pousr]_|github_pat_|monid_live_)[a-z\d_./+=-]{8,}/gi, '[redacted credential]')
        // Start once per word, even on a long unbroken log or base64 fragment.
        .replace(/(?<![\w.+-])[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[redacted email]')
        .replace(/\[S\d+\]/g, '')
        .replace(/!\[[^\]\n]*\](?:\([^\n)]*\)|\[[^\]\n]*\])?/g, '[image removed]')
        .replace(/^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*\S+[^\n]*/gm, '[link target removed]')
        .replace(/<\/?[a-z][\w:-]*(?:\s[^<>\n]*)?\/?>/gi, '[markup removed]')
        .trim();
}

export function reviewMarkdown(review, includeAnswers = false) {
    const sections = [['Decisions', review.decisions], ['Actions', review.actions], ['Open questions', review.questions],
        ['Important moments', review.important]];
    if (includeAnswers) sections.push(['Recent screen answers', review.screenAnswers]);
    const blocks = [];
    for (const [heading, items] of sections) {
        const lines = (items || []).map(item => redactReview(item).replace(/\s+/g, ' ')).filter(Boolean);
        if (lines.length) blocks.push('## ' + heading + '\n' + lines.map(line => '- ' + line).join('\n'));
    }
    return blocks.length ? '# Session review\n\n' + blocks.join('\n\n') : '';
}

export function reviewExportPanel(review) {
    const panel = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Preview Markdown export';
    summary.className = 'phase4-btn';
    const note = document.createElement('p');
    note.className = 'phase4-muted';
    note.textContent = 'Check names and sensitive details before saving. Common credentials and emails are masked automatically. Edits here affect only this export.';
    const label = document.createElement('label');
    const include = document.createElement('input');
    include.type = 'checkbox';
    include.disabled = !review.screenAnswers?.length;
    label.append(include, ' Include recent screen answers');
    const draft = document.createElement('textarea');
    draft.className = 'phase4-textarea';
    draft.rows = 8;
    draft.setAttribute('aria-label', 'Edit Markdown before saving');
    draft.placeholder = 'No marked moments. Select screen answers if available.';
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'phase4-btn primary';
    save.textContent = 'Save Markdown';
    const status = document.createElement('div');
    status.setAttribute('role', 'status');
    function refresh() {
        draft.value = reviewMarkdown(review, include.checked);
        save.disabled = !draft.value;
    }
    include.addEventListener('change', refresh);
    draft.addEventListener('input', () => {
        include.disabled = true;
        save.disabled = !draft.value.trim();
        status.textContent = 'Close the preview to reset edits and change the selection.';
    });
    panel.addEventListener('toggle', () => {
        if (!panel.open) {
            draft.value = '';
            include.checked = false;
            include.disabled = !review.screenAnswers?.length;
            status.textContent = '';
        } else refresh();
    });
    save.addEventListener('click', () => {
        const text = redactReview(draft.value);
        if (!text) return;
        if (draft.value.trim() !== text) {
            draft.value = text;
            status.textContent = 'Additional redactions applied. Review the text and choose Save again.';
            return;
        }
        const link = document.createElement('a');
        link.download = 'ContextHalo-review.md';
        link.href = URL.createObjectURL(new Blob([text + '\n'], { type: 'text/markdown;charset=utf-8' }));
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        status.textContent = 'Download requested. Check your Downloads folder.';
    });
    panel.append(summary, note, label, draft, save, status);
    return panel;
}

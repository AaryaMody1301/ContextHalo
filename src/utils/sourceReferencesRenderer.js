// Only references issued for this answer can open a local document. Model
// output is plain text here and can never supply a path or a document ID.
export function showReferences(container, references, answer) {
    const sources = Array.isArray(references) ? references.slice(0, 5) : [];
    const cited = new Set(Array.from(String(answer || '').matchAll(/\[S(\d+)\]/g), match => match[1]));
    const key = JSON.stringify([sources, [...cited]]);
    if (container.referenceKey === key) return;
    container.referenceKey = key;
    container.replaceChildren();
    sources.forEach((source, index) => {
        const number = String(index + 1);
        const label = cited.delete(number) ? 'Cited' : 'Provided';
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = `${label} [S${number}] · ${source?.title || 'Library excerpt'}`;
        const body = document.createElement('div');
        let revision = 0;
        details.addEventListener('toggle', async () => {
            const token = ++revision;
            body.textContent = '';
            if (!details.open) return;
            body.textContent = 'Checking the saved copy…';
            try {
                if (!/^[a-f0-9]{64}$/.test(source?.version)) throw new Error();
                const result = await window.electronAPI.invoke('knowledge:excerpt', source.documentId, source.chunkId, source.version);
                if (!details.open || token !== revision || !details.isConnected) return;
                if (!result?.success || result.data.version !== source.version) throw new Error();
                const { text, startLine, endLine, title } = result.data;
                const location = startLine === endLine ? 'Line ' + startLine : 'Lines ' + startLine + '–' + endLine;
                body.textContent = title + ' · ' + location + '\n' + text;
            } catch {
                if (token === revision) body.textContent = 'Source unavailable. The saved copy may have changed or been removed.';
            }
        });
        details.append(summary, body);
        container.append(details);
    });
    if (cited.size) {
        const warning = document.createElement('p');
        warning.textContent = 'This answer mentions a source number that was not supplied. Check the claim before using it.';
        container.append(warning);
    }
}

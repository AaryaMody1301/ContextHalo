// Whisper can emit sound descriptions for empty or noisy clips. Only skip
// whole non-speech markers. Keep speech containing brackets or musical terms.
const sound = /[\[(]\s*(?:blank[_ ]audio|no speech|silence|music playing|(?:\w+ )?(?:music|beeping|ringing|noise)|applause|laughter|laughs|sighs|coughs|inaudible)\s*[\])]|[♪♫]/gi;

function speechText(value) {
    if (typeof value !== 'string') return '';
    const text = value.trim();
    return text.replace(sound, '').replace(/[\s.,!?-]/g, '') ? text : '';
}

function whisperTranscriptText(result) {
    if (!Array.isArray(result?.segments) || !result.segments.length) return speechText(result?.text);
    return result.segments.filter(segment => {
        // Combine both confidence measures so quiet but clear speech survives.
        const silence = Number.isFinite(segment?.no_speech_prob) && segment.no_speech_prob > 0.6;
        const uncertain = Number.isFinite(segment?.avg_logprob) && segment.avg_logprob < -1;
        return !(silence && uncertain);
    }).map(segment => speechText(segment?.text)).filter(Boolean).join(' ');
}

module.exports = { whisperTranscriptText };

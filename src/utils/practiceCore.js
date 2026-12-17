const crypto = require('node:crypto');
const { normalizeText, tokenize, topKeywords } = require('./knowledgeCore');

function informativeSentences(text) {
    const clean = normalizeText(text, 120_000);
    const sentences = clean
        .split(/(?<=[.!?])\s+|\n+/)
        .map(sentence => sentence.replace(/^[-*#>\d.\s]+/, '').trim())
        .filter(sentence => sentence.length >= 45 && sentence.length <= 360)
        .filter(sentence => tokenize(sentence).length >= 5);
    return [...new Set(sentences)];
}

function questionId(seed) {
    return crypto.createHash('sha256').update(seed).digest('hex').slice(0, 16);
}

function chooseBlank(sentence) {
    const keywords = topKeywords(sentence, 12)
        .map(item => item.token)
        .filter(token => token.length >= 5)
        .sort((a, b) => b.length - a.length);
    const blank = keywords[0];
    if (!blank) return null;
    const pattern = new RegExp(`\\b${blank.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (!pattern.test(sentence)) return null;
    return { blank, prompt: sentence.replace(pattern, '_____') };
}

function buildQuestion(source, sentence, index) {
    const cloze = index % 2 === 0 ? chooseBlank(sentence) : null;
    if (cloze) {
        return {
            id: questionId(`${source.id}:${sentence}:cloze`),
            type: 'cloze',
            prompt: `Fill in the blank:\n\n${cloze.prompt}`,
            sourceId: source.id,
            sourceTitle: source.title,
            expectedTokens: [cloze.blank],
            reference: sentence,
        };
    }

    const topicWords = topKeywords(sentence, 4).map(item => item.token);
    const topic = topicWords.length ? topicWords.join(', ') : source.title;
    return {
        id: questionId(`${source.id}:${sentence}:recall`),
        type: 'recall',
        prompt: `Explain the key point about ${topic} in your own words.`,
        sourceId: source.id,
        sourceTitle: source.title,
        reference: sentence,
    };
}

function generatePracticeQuestions(sources, count = 6) {
    const requested = Math.max(1, Math.min(20, Number(count) || 6));
    const pool = [];
    for (const source of Array.isArray(sources) ? sources : []) {
        if (!source || !source.id || !source.title) continue;
        const text = source.content || source.text || '';
        for (const sentence of informativeSentences(text).slice(0, 80)) {
            pool.push({ source, sentence });
        }
    }
    if (!pool.length) return [];

    const questions = [];
    const stride = Math.max(1, Math.floor(pool.length / requested));
    for (let cursor = 0; cursor < pool.length && questions.length < requested; cursor += stride) {
        const item = pool[cursor];
        questions.push(buildQuestion(item.source, item.sentence, questions.length));
    }
    return questions;
}

function gradeAnswer(question, answer) {
    const cleanAnswer = normalizeText(answer, 5000);
    const expected = [...new Set(Array.isArray(question?.expectedTokens) ? question.expectedTokens : [])].filter(Boolean);
    if (question?.type === 'choice') {
        const correct = cleanAnswer === String(question.correctChoice);
        return {
            score: correct ? 1 : 0,
            level: correct ? 'strong' : 'retry',
            feedback: correct ? 'Correct.' : 'Incorrect. Review the explanation below.',
            matched: [],
            missing: [],
        };
    }
    if (question?.type === 'recall') {
        return {
            score: null,
            level: 'review',
            feedback: 'Self-review. Compare the meaning of your explanation with the reference.',
            matched: [],
            missing: [],
        };
    }
    if (!cleanAnswer) {
        return { score: 0, level: 'retry', feedback: 'Add an answer before checking it.', matched: [], missing: expected.slice(0, 8) };
    }

    if (question?.type === 'cloze') {
        const blank = expected[0];
        const correct = cleanAnswer.replace(/[.!?]+$/, '').trim().toLowerCase() === blank;
        return {
            score: correct ? 1 : 0,
            level: correct ? 'strong' : 'retry',
            feedback: correct ? 'Correct. You filled in the missing word.' : 'Try the word that completes the sentence.',
            matched: correct ? [blank] : [],
            missing: correct ? [] : [blank],
        };
    }

    return { score: null, level: 'review', feedback: 'Compare your answer with the reference.', matched: [], missing: [] };
}

function savedScreenAnswers(session) {
    const screens = Array.isArray(session?.screenAnalysisHistory) ? session.screenAnalysisHistory : [];
    // Keep temporary Search content out of derived practice material and review summaries.
    return screens.filter(item => item?.grounded !== true && typeof item?.response === 'string')
        .map(item => item.response.trim()).filter(Boolean);
}

function flattenSessionText(session, screenAnswers = savedScreenAnswers(session)) {
    const sections = [];
    const transcript = Array.isArray(session?.liveTranscript) ? session.liveTranscript : [];
    for (const item of transcript) {
        if (item?.final === false || typeof item?.text !== 'string') continue;
        sections.push(item.text);
    }
    const history = Array.isArray(session?.conversationHistory) ? session.conversationHistory : [];
    for (const turn of history) {
        if (typeof turn?.transcription === 'string') sections.push(turn.transcription);
        const reply = [turn?.ai_response, turn?.response, turn?.content]
            .find(value => typeof value === 'string' && value.trim());
        if (reply) sections.push(reply);
    }
    for (const answer of screenAnswers) sections.push(answer);
    return normalizeText(sections.join('\n'), 160_000);
}

function buildSessionReview(session) {
    const markers = Array.isArray(session?.markers) ? session.markers : [];
    const screenAnswers = savedScreenAnswers(session);
    const text = flattenSessionText(session, screenAnswers);
    const topics = topKeywords(text, 10).map(item => item.token);
    const byType = type => markers
        .filter(marker => marker?.type === type)
        .map(marker => normalizeText(marker.transcript || '', 1200))
        .filter(Boolean)
        .slice(-12);
    const createdAt = Number(session?.createdAt) || Number(session?.sessionId) || 0;
    const lastUpdated = Number(session?.lastUpdated) || createdAt;
    const durationMinutes = createdAt && lastUpdated >= createdAt ? Math.max(0, Math.round((lastUpdated - createdAt) / 60000)) : null;

    return {
        sessionId: String(session?.sessionId || ''),
        title: session?.sessionPack?.title || session?.profile || 'Session review',
        goal: session?.sessionPack?.goal || '',
        createdAt,
        lastUpdated,
        durationMinutes,
        topics,
        decisions: byType('decision'),
        actions: byType('action'),
        questions: byType('question'),
        important: byType('important'),
        screenAnswerCount: screenAnswers.length,
        screenAnswers: screenAnswers.slice(-5).map(answer => normalizeText(answer, 1200)),
        messageCount: Array.isArray(session?.conversationHistory) ? session.conversationHistory.length : 0,
        transcriptItems: Array.isArray(session?.liveTranscript) ? session.liveTranscript.filter(item => item?.final !== false).length : 0,
        practiceReady: informativeSentences(text).length >= 1,
        text,
    };
}

function sessionAsPracticeSource(session) {
    const review = buildSessionReview(session);
    return {
        id: `session-${review.sessionId}`,
        title: review.title,
        content: review.text,
    };
}

module.exports = {
    informativeSentences,
    generatePracticeQuestions,
    gradeAnswer,
    flattenSessionText,
    buildSessionReview,
    sessionAsPracticeSource,
};

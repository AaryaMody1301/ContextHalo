const {
    buildLiveReliabilityConfig,
    retainSafeResumptionHandle,
    goAwayDelayMs,
    reconnectDelayMs,
    failureStreakAfterStablePeriod,
} = require('./geminiLiveReliability');

const GO_AWAY_ROTATION_MARGIN_MS = 250;

function createLiveRecoveryState() {
    return {
        resumptionHandle: null,
        failureStreak: 0,
        connectedAt: 0,
        lastMessageAt: 0,
        plannedRotationAt: null,
    };
}

function liveConnectReliabilityConfig(state) {
    return buildLiveReliabilityConfig(state?.resumptionHandle || null);
}

function markLiveConnected(state, now = Date.now()) {
    return {
        ...state,
        connectedAt: now,
        lastMessageAt: now,
        plannedRotationAt: null,
    };
}

function observeLiveMessage(state, message, now = Date.now()) {
    const nextHandle = retainSafeResumptionHandle(state?.resumptionHandle, message?.sessionResumptionUpdate);
    const goAwayMs = goAwayDelayMs(message);
    const rotateInMs = goAwayMs === null ? null : Math.max(0, goAwayMs - GO_AWAY_ROTATION_MARGIN_MS);
    return {
        state: {
            ...state,
            resumptionHandle: nextHandle,
            lastMessageAt: now,
            plannedRotationAt: rotateInMs === null ? state?.plannedRotationAt ?? null : now + rotateInMs,
        },
        shouldRotate: rotateInMs !== null,
        rotateInMs,
    };
}

function normalizedStatusText(failure) {
    return [failure?.providerStatus, failure?.status, failure?.codeName, failure?.message]
        .filter(value => typeof value === 'string')
        .join(' ')
        .toLowerCase();
}

function isRecoverableLiveFailure(failure) {
    const category = String(failure?.category || '').toLowerCase();
    const httpStatus = Number(failure?.httpStatus ?? failure?.statusCode ?? failure?.status);
    if ([401, 402, 403, 404, 429].includes(httpStatus) && !(httpStatus === 429 && category === 'throttled')) return false;
    if (['authentication', 'payment-required', 'permission', 'invalid-configuration', 'state-conflict', 'unsupported-tool', 'quota-exhausted', 'rate-or-quota', 'cancelled'].includes(category)) return false;
    if (['transient', 'aborted-conflict', 'throttled'].includes(category)) return true;

    const socketCode = Number(failure?.socketCode ?? failure?.code);
    const text = normalizedStatusText(failure);

    if (httpStatus === 409) return /\baborted\b/.test(text) && !/already[_ -]?exists/.test(text);
    if ([408, 500, 502, 503, 504, 529].includes(httpStatus)) return true;
    if ([1000, 1001, 1006, 1011, 1012, 1013].includes(socketCode)) return true;
    return false;
}

function recordLiveFailure(state, failure, now = Date.now(), random = Math.random) {
    const previousStreak = failureStreakAfterStablePeriod(
        state?.failureStreak || 0,
        state?.connectedAt || 0,
        now
    );
    const failureStreak = previousStreak + 1;
    const recoverable = isRecoverableLiveFailure(failure);

    return {
        state: {
            ...state,
            failureStreak,
            connectedAt: 0,
            plannedRotationAt: null,
        },
        recoverable,
        retryDelayMs: recoverable ? Math.max(reconnectDelayMs(failureStreak, random),
            Number(failure?.retryAfterMs) || 0, failureStreak >= 8 ? 60000 : 0) : null,
        useResumption: recoverable && Boolean(state?.resumptionHandle),
    };
}

module.exports = {
    createLiveRecoveryState,
    liveConnectReliabilityConfig,
    markLiveConnected,
    observeLiveMessage,
    isRecoverableLiveFailure,
    recordLiveFailure,
    _constants: { GO_AWAY_ROTATION_MARGIN_MS },
};

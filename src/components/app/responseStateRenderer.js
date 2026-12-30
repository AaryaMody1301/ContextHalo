// Keep the selected model separate from any upstream identity the provider
// actually reported. Never treat a local filesystem path as a model name.
export function displayModelId(id) {
    return typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,149}$/.test(id)
        && !/^[a-z]:\/|\.\.|\/\/|fai_|^gsk_|^AIza/i.test(id) ? id : '';
}

function responseRoute(metadata) {
    const requestedModel = displayModelId(metadata?.requestedModel || metadata?.model);
    if (!requestedModel) return null;
    const reportedModel = displayModelId(metadata?.reportedModel);
    return metadata.requestedModel ? { requestedModel, reportedModel: reportedModel || null } : { requestedModel };
}

export function addResponseState(host, response, metadata) {
    if (metadata?.uiEpoch !== undefined && metadata.uiEpoch !== host._uiSessionEpoch) return;
    const id = metadata?.requestId;
    if (id && host._responseRequestIndex.has(id)) return updateResponseState(host, response, metadata);

    const wasOnLatest = host.currentResponseIndex === host.responses.length - 1;
    const owner = id && Object.values(host._requestOwners || {}).find(request => request?.requestId === id);
    const selected = owner?.retry?.answerId;
    const targetingVisibleAnswer = selected && selected === host._responseIds[host.currentResponseIndex];
    const canFollow = owner || host.shadowRoot?.querySelector('assistant-view')?.canFollowResponse?.() !== false;

    host.responses = [...host.responses, String(response || '')];
    (host._responseSources ||= []).push(metadata?.sources);
    (host._responseGrounding ||= []).push(metadata?.grounding);
    (host._responseRoutes ||= []).push(responseRoute(metadata));
    host._responseIds.push(id || null);
    // Typed and screen cards follow their IPC owner. Voice streams can also
    // mark a card unconfirmed until the provider validates its final chunk.
    if (owner ? owner.outcome !== 'success' : id && metadata.incomplete === true) host._incompleteResponses.add(id);
    if (id) host._responseRequestIndex.set(id, host.responses.length - 1);
    if ((selected ? targetingVisibleAnswer : wasOnLatest && canFollow) || host.currentResponseIndex === -1) {
        host.currentResponseIndex = host.responses.length - 1;
    }
    host.requestUpdate();
}

export function updateResponseState(host, response, metadata) {
    if (metadata?.uiEpoch !== undefined && metadata.uiEpoch !== host._uiSessionEpoch) return;
    const id = metadata?.requestId;
    if (id && !host._responseRequestIndex.has(id)) return addResponseState(host, response, metadata);

    const index = id ? host._responseRequestIndex.get(id) : host.responses.length - 1;
    if (index < 0) return addResponseState(host, response, metadata);
    const route = responseRoute(metadata);
    if (route) (host._responseRoutes ||= [])[index] = route;
    if (metadata?.sources) (host._responseSources ||= [])[index] = metadata.sources;
    if (metadata?.grounding) (host._responseGrounding ||= [])[index] = metadata.grounding;

    if (id && metadata.incomplete === false) host._incompleteResponses.delete(id);
    const next = [...host.responses];
    next[index] = String(response || '');
    host.responses = next;
    host.requestUpdate();
}
